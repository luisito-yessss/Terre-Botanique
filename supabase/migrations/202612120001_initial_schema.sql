create extension if not exists pgcrypto;

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public, auth
as $$
  select exists(select 1 from public.admin_users where user_id = auth.uid());
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

create table if not exists public.products (
  id text primary key default gen_random_uuid()::text,
  name jsonb not null default '{}'::jsonb,
  subtitle jsonb not null default '{}'::jsonb,
  description jsonb not null default '{}'::jsonb,
  image_url text not null default 'assets/logo.png',
  price numeric(10,2),
  category text check (category is null or category in ('floral','fresh','intense')),
  available boolean not null default false,
  stock integer check (stock is null or stock >= 0),
  sort_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_price_nonnegative check (price is null or price >= 0)
);

create table if not exists public.site_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create sequence if not exists public.order_number_seq start 1001;
create or replace function public.set_order_number()
returns trigger language plpgsql set search_path=public as $$
begin
  if new.order_number is null then
    new.order_number := 'TB-' || lpad(nextval('public.order_number_seq')::text, 6, '0');
  end if;
  return new;
end;
$$;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text unique,
  amount_subtotal integer not null check (amount_subtotal >= 0),
  amount_total integer not null check (amount_total >= 0),
  currency text not null default 'eur',
  payment_status text not null default 'pending' check (payment_status in ('pending','paid','failed','expired','refunded')),
  fulfillment_status text not null default 'unfulfilled' check (fulfillment_status in ('unfulfilled','processing','shipped','cancelled')),
  customer_email text,
  customer_name text,
  customer_phone text,
  shipping_address jsonb,
  checkout_session_id text unique,
  email_status text not null default 'pending',
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
drop trigger if exists orders_assign_number on public.orders;
create trigger orders_assign_number before insert on public.orders
for each row execute function public.set_order_number();

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  product_name text not null,
  image_url text,
  quantity integer not null check (quantity between 1 and 10),
  unit_amount integer not null check (unit_amount >= 0),
  line_total integer not null check (line_total >= 0)
);

create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  locale text not null default 'fr' check (locale in ('fr','es','en')),
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.stripe_events (
  event_id text primary key,
  event_type text not null,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;
alter table public.products enable row level security;
alter table public.site_settings enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.newsletter_subscribers enable row level security;
alter table public.stripe_events enable row level security;

drop policy if exists "Public can read published products" on public.products;
create policy "Public can read published products" on public.products
for select to anon, authenticated using (available = true or public.is_admin());
drop policy if exists "Admins manage products" on public.products;
create policy "Admins manage products" on public.products
for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Public can read homepage settings" on public.site_settings;
create policy "Public can read homepage settings" on public.site_settings
for select to anon, authenticated using (true);
drop policy if exists "Admins manage homepage settings" on public.site_settings;
create policy "Admins manage homepage settings" on public.site_settings
for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins read orders" on public.orders;
create policy "Admins read orders" on public.orders
for select to authenticated using (public.is_admin());
drop policy if exists "Admins update fulfilment" on public.orders;
create policy "Admins update fulfilment" on public.orders
for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins read order items" on public.order_items;
create policy "Admins read order items" on public.order_items
for select to authenticated using (public.is_admin());

drop policy if exists "Admins read newsletter subscribers" on public.newsletter_subscribers;
create policy "Admins read newsletter subscribers" on public.newsletter_subscribers
for select to authenticated using (public.is_admin());

drop function if exists public.finalize_paid_order(uuid,text,text,text,text,jsonb);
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
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_item record;
  v_stock integer;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if v_order.payment_status = 'paid' then
    return jsonb_build_object('already_paid', true, 'order_number', v_order.order_number);
  end if;

  for v_item in select product_id, quantity from public.order_items where order_id = p_order_id loop
    if v_item.product_id is not null then
      select stock into v_stock from public.products where id = v_item.product_id for update;
      if found and v_stock is not null then
        if v_stock < v_item.quantity then
          raise exception 'Insufficient inventory for product %', v_item.product_id;
        end if;
        update public.products
        set stock = stock - v_item.quantity,
            available = case when stock - v_item.quantity <= 0 then false else available end,
            updated_at = now()
        where id = v_item.product_id;
      end if;
    end if;
  end loop;

  update public.orders
  set payment_status = 'paid',
      amount_total = greatest(coalesce(p_amount_total, amount_subtotal), amount_subtotal),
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
revoke all on function public.finalize_paid_order(uuid,integer,text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.finalize_paid_order(uuid,integer,text,text,text,text,jsonb) to service_role;

insert into public.products(id,name,subtitle,description,image_url,price,category,available,sort_order)
values
('tb-01','{"fr":"À découvrir","es":"Por descubrir","en":"To be discovered"}','{"fr":"Eau de parfum","es":"Eau de parfum","en":"Eau de parfum"}','{}','assets/01.webp',null,null,true,1),
('tb-02','{"fr":"Plage d’Or","es":"Plage d’Or","en":"Plage d’Or"}','{"fr":"Eau de parfum","es":"Eau de parfum","en":"Eau de parfum"}','{}','assets/02.webp',null,null,true,2),
('tb-03','{"fr":"À découvrir","es":"Por descubrir","en":"To be discovered"}','{"fr":"Eau de parfum","es":"Eau de parfum","en":"Eau de parfum"}','{}','assets/03.webp',null,null,true,3),
('tb-04','{"fr":"Ocean Breeze","es":"Ocean Breeze","en":"Ocean Breeze"}','{"fr":"Eau de parfum","es":"Eau de parfum","en":"Eau de parfum"}','{}','assets/04.webp',null,null,true,4),
('tb-05','{"fr":"Rose Souterraine","es":"Rose Souterraine","en":"Rose Souterraine"}','{"fr":"Eau de parfum","es":"Eau de parfum","en":"Eau de parfum"}','{}','assets/05.webp',null,null,true,5),
('tb-06','{"fr":"À découvrir","es":"Por descubrir","en":"To be discovered"}','{"fr":"Parfumerie botanique","es":"Perfumería botánica","en":"Botanical perfumery"}','{}','assets/06.webp',null,null,true,6),
('tb-07','{"fr":"À découvrir","es":"Por descubrir","en":"To be discovered"}','{"fr":"Parfumerie botanique","es":"Perfumería botánica","en":"Botanical perfumery"}','{}','assets/07.webp',null,null,true,7),
('tb-08','{"fr":"Moorish Oudh","es":"Moorish Oudh","en":"Moorish Oudh"}','{"fr":"Parfumerie botanique","es":"Perfumería botánica","en":"Botanical perfumery"}','{}','assets/08.webp',null,null,true,8),
('tb-09','{"fr":"À découvrir","es":"Por descubrir","en":"To be discovered"}','{"fr":"Parfumerie botanique","es":"Perfumería botánica","en":"Botanical perfumery"}','{}','assets/09.webp',null,null,true,9),
('tb-10','{"fr":"À découvrir","es":"Por descubrir","en":"To be discovered"}','{"fr":"Parfumerie botanique","es":"Perfumería botánica","en":"Botanical perfumery"}','{}','assets/10.webp',null,null,true,10),
('tb-11','{"fr":"Purple Mist","es":"Purple Mist","en":"Purple Mist"}','{"fr":"Parfumerie botanique","es":"Perfumería botánica","en":"Botanical perfumery"}','{}','assets/11.webp',null,null,true,11),
('tb-12','{"fr":"À découvrir","es":"Por descubrir","en":"To be discovered"}','{"fr":"Parfumerie botanique","es":"Perfumería botánica","en":"Botanical perfumery"}','{}','assets/12.webp',null,null,true,12),
('tb-13','{"fr":"À découvrir","es":"Por descubrir","en":"To be discovered"}','{"fr":"Parfumerie botanique","es":"Perfumería botánica","en":"Botanical perfumery"}','{}','assets/13.webp',null,null,true,13),
('tb-14','{"fr":"À découvrir","es":"Por descubrir","en":"To be discovered"}','{"fr":"Parfumerie botanique","es":"Perfumería botánica","en":"Botanical perfumery"}','{}','assets/14.webp',null,null,true,14),
('tb-15','{"fr":"À découvrir","es":"Por descubrir","en":"To be discovered"}','{"fr":"Parfumerie botanique","es":"Perfumería botánica","en":"Botanical perfumery"}','{}','assets/15.webp',null,null,true,15)
on conflict (id) do nothing;

insert into public.site_settings(key,value)
values ('home_content','{
  "heroTitle":{"fr":"Des parfums comme des paysages.","es":"Perfumes como paisajes.","en":"Scents like landscapes."},
  "heroCopy":{"fr":"Une maison de parfumerie indépendante où la nature devient émotion, et chaque fragrance raconte un lieu, une lumière, un souvenir.","es":"Una casa de perfumería independiente donde la naturaleza se convierte en emoción y cada fragancia cuenta un lugar, una luz y un recuerdo.","en":"An independent perfume house where nature becomes emotion, and every fragrance tells a story of place, light and memory."},
  "storyTitle":{"fr":"La nature n’est jamais ordinaire.","es":"La naturaleza nunca es ordinaria.","en":"Nature is never ordinary."},
  "storyCopy":{"fr":"Il suffit parfois d’un souffle d’air, d’une promenade au crépuscule ou d’une fleur après la pluie pour retrouver une émotion oubliée.","es":"A veces basta una brisa, un paseo al atardecer o una flor después de la lluvia para recuperar una emoción olvidada.","en":"Sometimes a breeze, a walk at dusk or a flower after the rain is enough to bring back a forgotten feeling."}
}'::jsonb)
on conflict (key) do nothing;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('product-images','product-images',true,8388608,array['image/jpeg','image/png','image/webp','image/avif'])
on conflict (id) do update set public=true,file_size_limit=8388608,allowed_mime_types=array['image/jpeg','image/png','image/webp','image/avif'];

drop policy if exists "Public can view product imagery" on storage.objects;
create policy "Public can view product imagery" on storage.objects
for select to anon, authenticated using (bucket_id='product-images');
drop policy if exists "Admins upload product imagery" on storage.objects;
create policy "Admins upload product imagery" on storage.objects
for insert to authenticated with check (bucket_id='product-images' and public.is_admin());
drop policy if exists "Admins update product imagery" on storage.objects;
create policy "Admins update product imagery" on storage.objects
for update to authenticated using (bucket_id='product-images' and public.is_admin()) with check (bucket_id='product-images' and public.is_admin());
drop policy if exists "Admins delete product imagery" on storage.objects;
create policy "Admins delete product imagery" on storage.objects
for delete to authenticated using (bucket_id='product-images' and public.is_admin());


grant usage on schema public to anon, authenticated, service_role;
grant select on public.products, public.site_settings to anon, authenticated;
grant insert, update, delete on public.products, public.site_settings to authenticated;
grant select on public.orders, public.order_items, public.newsletter_subscribers to authenticated;
revoke update on public.orders from authenticated;
grant update(fulfillment_status) on public.orders to authenticated;
grant all on public.products, public.site_settings, public.orders, public.order_items, public.newsletter_subscribers, public.stripe_events, public.admin_users to service_role;
grant usage, select on sequence public.order_number_seq to service_role;


insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('campaign-media','campaign-media',true,52428800,array['video/mp4','video/webm'])
on conflict (id) do update set public=true,file_size_limit=52428800,allowed_mime_types=array['video/mp4','video/webm'];
drop policy if exists "Public can view campaign media" on storage.objects;
create policy "Public can view campaign media" on storage.objects
for select to anon, authenticated using (bucket_id='campaign-media');
drop policy if exists "Admins upload campaign media" on storage.objects;
create policy "Admins upload campaign media" on storage.objects
for insert to authenticated with check (bucket_id='campaign-media' and public.is_admin());
drop policy if exists "Admins update campaign media" on storage.objects;
create policy "Admins update campaign media" on storage.objects
for update to authenticated using (bucket_id='campaign-media' and public.is_admin()) with check (bucket_id='campaign-media' and public.is_admin());
drop policy if exists "Admins delete campaign media" on storage.objects;
create policy "Admins delete campaign media" on storage.objects
for delete to authenticated using (bucket_id='campaign-media' and public.is_admin());

create index if not exists products_public_sort_idx on public.products(available,sort_order);
create index if not exists orders_created_idx on public.orders(created_at desc);
create index if not exists orders_payment_status_idx on public.orders(payment_status,fulfillment_status);
create index if not exists order_items_order_idx on public.order_items(order_id);