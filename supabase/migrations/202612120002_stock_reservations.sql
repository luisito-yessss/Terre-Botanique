-- Reserve finite stock before creating a Stripe Checkout session.
-- This prevents two simultaneous checkouts from selling the same final item.
create table if not exists public.inventory_reservations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  quantity integer not null check (quantity between 1 and 10),
  status text not null default 'reserved' check (status in ('reserved','committed','released')),
  expires_at timestamptz not null default (now() + interval '40 minutes'),
  created_at timestamptz not null default now(),
  unique (order_id, product_id)
);

alter table public.inventory_reservations enable row level security;
drop policy if exists "Admins can view inventory reservations" on public.inventory_reservations;
create policy "Admins can view inventory reservations" on public.inventory_reservations
for select to authenticated using (public.is_admin());
revoke all on public.inventory_reservations from anon, authenticated;
grant select on public.inventory_reservations to authenticated;
grant all on public.inventory_reservations to service_role;

create index if not exists inventory_reservations_expiry_idx
  on public.inventory_reservations(status, expires_at);
create index if not exists inventory_reservations_order_idx
  on public.inventory_reservations(order_id, status);

create or replace function public.release_order_stock(
  p_order_id uuid,
  p_terminal_status text default 'expired'
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reservation record;
  v_stock integer;
begin
  if p_terminal_status not in ('expired','failed') then
    raise exception 'Invalid terminal order status';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_order_id::text, 0));

  for v_reservation in
    select * from public.inventory_reservations
    where order_id = p_order_id and status = 'reserved'
    order by product_id
    for update
  loop
    if v_reservation.product_id is not null then
      select stock into v_stock
      from public.products
      where id = v_reservation.product_id
      for update;
      if found and v_stock is not null then
        update public.products
        set stock = stock + v_reservation.quantity,
            updated_at = now()
        where id = v_reservation.product_id;
      end if;
    end if;

    update public.inventory_reservations
    set status = 'released'
    where id = v_reservation.id;
  end loop;

  update public.orders
  set payment_status = p_terminal_status
  where id = p_order_id and payment_status = 'pending';
end;
$$;

create or replace function public.reserve_order_stock(
  p_order_id uuid,
  p_items jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order_status text;
  v_item record;
  v_stock integer;
  v_available boolean;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Basket is empty';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_order_id::text, 0));

  -- Release abandoned 40-minute reservations whenever a new checkout is started.
  for v_item in
    select distinct order_id
    from public.inventory_reservations
    where status = 'reserved' and expires_at <= now()
    order by order_id
  loop
    perform public.release_order_stock(v_item.order_id, 'expired');
  end loop;

  select payment_status into v_order_status
  from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if v_order_status <> 'pending' then raise exception 'Order is not pending'; end if;
  if exists (
    select 1 from public.inventory_reservations
    where order_id = p_order_id and status = 'reserved'
  ) then
    return;
  end if;

  for v_item in
    select product_id, sum(quantity)::integer as quantity
    from jsonb_to_recordset(p_items) as basket(product_id text, quantity integer)
    group by product_id
    order by product_id
  loop
    if v_item.product_id is null or v_item.quantity is null or v_item.quantity < 1 or v_item.quantity > 10 then
      raise exception 'Invalid product quantity';
    end if;

    select available, stock into v_available, v_stock
    from public.products
    where id = v_item.product_id
    for update;
    if not found then raise exception 'A product is no longer available'; end if;
    if not v_available then raise exception 'A product is not published'; end if;
    if v_stock is not null then
      if v_stock < v_item.quantity then
        raise exception 'Insufficient stock for product %', v_item.product_id;
      end if;
      update public.products
      set stock = stock - v_item.quantity,
          updated_at = now()
      where id = v_item.product_id;
    end if;

    insert into public.inventory_reservations(order_id, product_id, quantity, status, expires_at)
    values (p_order_id, v_item.product_id, v_item.quantity, 'reserved', now() + interval '40 minutes');
  end loop;
end;
$$;

-- Inventory is decremented when it is reserved, not after payment. Mark it committed
-- when Stripe confirms payment; never decrement stock a second time.
create or replace function public.finalize_paid_order(
  p_order_id uuid,
  p_amount_total integer,
  p_stripe_session_id text,
  p_customer_email text,
  p_customer_name text,
  p_customer_phone text,
  p_shipping_address jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.orders%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_order_id::text, 0));

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then raise exception 'Order not found'; end if;
  if v_order.payment_status = 'paid' then
    return jsonb_build_object('already_paid', true, 'order_number', v_order.order_number);
  end if;
  if v_order.payment_status <> 'pending' then
    raise exception 'Order is not pending';
  end if;
  if p_amount_total is null or p_amount_total < v_order.amount_subtotal then
    raise exception 'Stripe total does not match the order subtotal';
  end if;
  if not exists (
    select 1 from public.inventory_reservations
    where order_id = p_order_id and status = 'reserved'
  ) then
    raise exception 'Order inventory reservation is missing or expired';
  end if;

  update public.inventory_reservations
  set status = 'committed'
  where order_id = p_order_id and status = 'reserved';

  update public.orders
  set payment_status = 'paid',
      amount_total = p_amount_total,
      checkout_session_id = p_stripe_session_id,
      customer_email = coalesce(p_customer_email, customer_email),
      customer_name = coalesce(p_customer_name, customer_name),
      customer_phone = coalesce(p_customer_phone, customer_phone),
      shipping_address = coalesce(p_shipping_address, shipping_address),
      paid_at = now()
  where id = p_order_id;

  return jsonb_build_object('already_paid', false, 'order_number', v_order.order_number);
end;
$$;

revoke all on function public.reserve_order_stock(uuid,jsonb) from public, anon, authenticated;
revoke all on function public.release_order_stock(uuid,text) from public, anon, authenticated;
revoke all on function public.finalize_paid_order(uuid,integer,text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.reserve_order_stock(uuid,jsonb) to service_role;
grant execute on function public.release_order_stock(uuid,text) to service_role;
grant execute on function public.finalize_paid_order(uuid,integer,text,text,text,text,jsonb) to service_role;
