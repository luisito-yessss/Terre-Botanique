-- Terre Botanique backend launch additions
-- Adds the structured editorial fields used by the redesigned product pages,
-- stores the checkout language for later receipts, and hardens paid-order finalisation.

alter table public.products
  add column if not exists story jsonb not null default '{}'::jsonb,
  add column if not exists notes jsonb not null default '{}'::jsonb,
  add column if not exists ingredients jsonb not null default '{}'::jsonb,
  add column if not exists usage jsonb not null default '{}'::jsonb,
  add column if not exists size_ml numeric(8,2),
  add column if not exists concentration text,
  add column if not exists mood text,
  add column if not exists occasion text,
  add column if not exists tags text[] not null default '{}'::text[];

alter table public.orders
  add column if not exists locale text not null default 'fr';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_locale_supported'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_locale_supported check (locale in ('fr','es','en'));
  end if;
end $$;

alter table public.products drop constraint if exists products_size_ml_positive;
alter table public.products add constraint products_size_ml_positive check (size_ml is null or size_ml > 0);

create index if not exists products_mood_idx on public.products(mood);
create index if not exists products_occasion_idx on public.products(occasion);
create index if not exists products_tags_gin_idx on public.products using gin(tags);

-- A signed Stripe webhook is the only caller (service_role). Match the
-- session stored before redirecting the customer, and never commit an expired
-- or released inventory reservation.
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
  if p_stripe_session_id is null or length(p_stripe_session_id) < 10 then
    raise exception 'Missing or invalid Stripe Checkout session ID';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_order_id::text, 0));

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_order.payment_status = 'paid' then
    if v_order.checkout_session_id <> p_stripe_session_id then
      raise exception 'Stripe session does not match the paid order';
    end if;
    return jsonb_build_object('already_paid', true, 'order_number', v_order.order_number);
  end if;

  if v_order.payment_status <> 'pending' then
    raise exception 'Order is not pending';
  end if;

  if v_order.checkout_session_id is null
     or v_order.checkout_session_id <> p_stripe_session_id then
    raise exception 'Stripe session does not match the order';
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
      customer_email = coalesce(p_customer_email, customer_email),
      customer_name = coalesce(p_customer_name, customer_name),
      customer_phone = coalesce(p_customer_phone, customer_phone),
      shipping_address = coalesce(p_shipping_address, shipping_address),
      paid_at = now()
  where id = p_order_id;

  return jsonb_build_object('already_paid', false, 'order_number', v_order.order_number);
end;
$$;

revoke all on function public.finalize_paid_order(uuid,integer,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.finalize_paid_order(uuid,integer,text,text,text,jsonb) to service_role;
