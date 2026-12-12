-- JP's Best in Town — CLEAN, FRESH SUPABASE INSTALL
-- Run ONCE in a brand-new, empty Supabase project's SQL Editor.
-- This is a standalone bootstrap. Do NOT run the old JP's Best in Town migration chain.
-- It creates a new food-commerce database; it does not migrate or delete old data.

create extension if not exists "uuid-ossp";

-- ============ ADMIN USERS ============
create table admin_users (
  id uuid primary key,
  role text not null default 'admin',
  created_at timestamptz default now()
);

-- ============ CATEGORIES ============
create table categories (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  slug text unique not null,
  parent_id uuid references categories(id) on delete set null,
  image_url text,
  sort_order int default 0,
  created_at timestamptz default now()
);

-- ============ PROFILES (extends Supabase auth.users) ============
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  phone text,
  created_at timestamptz default now(),
  role text not null default 'customer'
);

-- ============ SELLERS ============
create table sellers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references profiles(id) on delete set null,
  business_name text not null,
  display_name text,
  email text not null,
  phone text,
  address text,
  city text,
  state text,
  pincode text,
  pan_number text,
  gst_number text,
  bank_account_number text,
  bank_ifsc text,
  bank_account_holder text,
  commission_rate numeric default 0.00,
  status text not null default 'pending',
  admin_notes text,
  invited_by uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  temp_password text,
  unique(user_id)
);

create index idx_sellers_user_id on sellers(user_id);
create index idx_sellers_status on sellers(status);

-- ============ PRODUCTS ============
create table products (
  id uuid primary key default uuid_generate_v4(),
  title text not null,
  slug text unique not null,
  description text,
  category_id uuid references categories(id) on delete set null,
  brand text,
  unit_label text not null default 'pack',
  pack_size text,
  mrp numeric(10,2) not null,
  sale_price numeric(10,2) not null,
  stock_total int not null default 0,
  stock_remaining int not null default 0,
  rating numeric(2,1) default 0,
  rating_count int default 0,
  is_active boolean default true,
  is_flash_deal boolean default false,
  flash_deal_ends_at timestamptz,
  dispatch_hours int default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  sku text unique,
  country_of_origin text default 'India',
  weight_kg numeric default 0.30,
  return_policy text default 'Contact support for quality or incorrect-item concerns',
  seller_name text default 'JP''s Best in Town',
  cod_available boolean default true,
  is_returnable boolean default false,
  seller_id uuid references sellers(id) on delete no action,
  approval_status text default 'approved',
  admin_notes text,
  submitted_by_seller boolean default false,
  submitted_at timestamptz
);

create index idx_products_category on products(category_id);
create index idx_products_flash on products(is_flash_deal) where is_flash_deal = true;
create index idx_products_seller_id on products(seller_id);
create index idx_products_approval_status on products(approval_status);

-- ============ PRODUCT IMAGES ============
create table product_images (
  id uuid primary key default uuid_generate_v4(),
  product_id uuid references products(id) on delete cascade,
  url text not null,
  sort_order int default 0,
  is_primary boolean default false
);

-- ============ PRODUCT TAGS ============
create table product_tags (
  product_id uuid references products(id) on delete cascade,
  tag text not null,
  primary key (product_id, tag)
);

-- ============ DEAL COLLECTIONS ============
create table collections (
  id uuid primary key default uuid_generate_v4(),
  name text not null,
  slug text unique not null,
  description text,
  banner_url text,
  sort_order int default 0,
  is_active boolean default true
);

-- ============ COLLECTION PRODUCTS ============
create table collection_products (
  collection_id uuid references collections(id) on delete cascade,
  product_id uuid references products(id) on delete cascade,
  sort_order int default 0,
  primary key (collection_id, product_id)
);

-- ============ ADDRESSES ============
create table addresses (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references profiles(id) on delete cascade,
  full_name text not null,
  phone text not null,
  line1 text not null,
  line2 text,
  city text not null,
  state text not null,
  pincode text not null,
  is_default boolean default false
);

-- ============ CART ============
create table cart_items (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references profiles(id) on delete cascade,
  product_id uuid references products(id) on delete cascade,
  quantity int not null default 1,
  created_at timestamptz default now(),
  unique(user_id, product_id)
);

-- ============ COUPONS ============
create table coupons (
  id uuid primary key default uuid_generate_v4(),
  code text unique not null,
  discount_type text check (discount_type in ('flat','percent')) not null,
  discount_value numeric(10,2) not null,
  min_order_value numeric(10,2) default 0,
  max_discount numeric(10,2),
  valid_from timestamptz default now(),
  valid_until timestamptz,
  usage_limit int,
  times_used int default 0,
  is_active boolean default true
);

-- ============ ORDERS ============
create table orders (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references profiles(id) on delete set null,
  address_id uuid references addresses(id) on delete no action,
  status text check (status in ('pending','paid','processing','shipped','delivered','cancelled','refunded')) default 'pending',
  subtotal numeric(10,2) not null,
  discount numeric(10,2) default 0,
  shipping_fee numeric(10,2) default 0,
  total numeric(10,2) not null,
  coupon_id uuid references coupons(id) on delete no action,
  razorpay_order_id text,
  razorpay_payment_id text,
  payment_status text check (payment_status in ('pending','paid','failed')) default 'pending',
  created_at timestamptz default now(),
  tracking_number text,
  carrier text,
  shipped_at timestamptz,
  delivered_at timestamptz,
  refund_status text default 'none',
  refund_amount numeric,
  delivery_mode text not null default 'scheduled' check (delivery_mode in ('express','same_day','scheduled')),
  delivery_date date,
  delivery_slot text,
  is_preorder boolean not null default false,
  razorpay_refund_id text
);

-- ============ ORDER ITEMS ============
create table order_items (
  id uuid primary key default uuid_generate_v4(),
  order_id uuid references orders(id) on delete cascade,
  product_id uuid references products(id) on delete no action,
  title_snapshot text not null,
  price_snapshot numeric(10,2) not null,
  quantity int not null,
  seller_fulfillment_status text default 'pending',
  tracking_number text,
  courier_name text,
  shipped_at timestamptz,
  delivered_at timestamptz
);

-- ============ COUPON REDEMPTIONS ============
create table coupon_redemptions (
  id uuid primary key default uuid_generate_v4(),
  coupon_id uuid references coupons(id) on delete cascade,
  order_id uuid references orders(id) on delete cascade,
  user_id uuid references profiles(id) on delete set null,
  created_at timestamptz default now()
);

-- ============ WISHLIST ============
create table wishlist_items (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid references profiles(id) on delete cascade,
  product_id uuid references products(id) on delete cascade,
  created_at timestamptz default now(),
  unique(user_id, product_id)
);

-- ============ PRODUCT CHANGE REQUESTS ============
create table product_change_requests (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products(id) on delete cascade,
  seller_id uuid references sellers(id) on delete cascade not null,
  change_type text not null,
  proposed_data jsonb not null,
  status text not null default 'pending',
  admin_notes text,
  created_at timestamptz default now(),
  reviewed_at timestamptz
);

create index idx_pcr_seller_id on product_change_requests(seller_id);
create index idx_pcr_status on product_change_requests(status);

-- ============ SELLER PAYOUTS ============
create table seller_payouts (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid references sellers(id) on delete cascade not null,
  order_id uuid references orders(id) on delete no action,
  order_item_id uuid references order_items(id) on delete no action,
  amount numeric not null,
  commission_amount numeric not null,
  net_amount numeric not null,
  status text not null default 'pending',
  payment_reference text,
  paid_at timestamptz,
  created_at timestamptz default now()
);

create index idx_payouts_seller_id on seller_payouts(seller_id);
create index idx_payouts_status on seller_payouts(status);

-- ============ COMMISSION CONFIG ============
create table commission_config (
  id uuid primary key default gen_random_uuid(),
  category_id uuid references categories(id) on delete no action,
  default_rate numeric not null default 0.00,
  min_rate numeric default 0.00,
  max_rate numeric default 15.00,
  effective_from timestamptz default now(),
  created_at timestamptz default now()
);

-- ============ COLUMNS AND TABLES USED BY THE BACKEND ============
-- Every statement here is idempotent (if not exists / on conflict).

create sequence if not exists public.order_number_seq;

alter table public.products
  add column if not exists shipping_charge numeric(10,2) not null default 0 check (shipping_charge >= 0),
  add column if not exists version integer not null default 1,
  add column if not exists deleted_at timestamptz;

alter table public.orders
  add column if not exists order_number text unique
    default ('JP' || lpad(nextval('public.order_number_seq')::text, 8, '0')),
  add column if not exists reserved_until timestamptz,
  add column if not exists recovery_claimed_at timestamptz,
  add column if not exists coupon_claimed boolean not null default false;

create index if not exists idx_orders_reserved_until on public.orders (reserved_until) where status = 'pending';

-- Pack label and unit as they were sold, so past orders keep their label.
alter table public.order_items
  add column if not exists pack_size_snapshot text,
  add column if not exists unit_label_snapshot text;

alter table public.profiles
  add column if not exists email text,
  add column if not exists customer_code text unique,
  add column if not exists gender text,
  add column if not exists date_of_birth date,
  add column if not exists requested_profile_fields text[] not null default '{}',
  add column if not exists delivery_location jsonb;

alter table public.coupons
  add column if not exists per_customer_limit integer
    check (per_customer_limit is null or per_customer_limit >= 0);

-- One redemption per order, one payout per order item (the backend relies on
-- the duplicate-key error for these).
create unique index if not exists coupon_redemptions_order_id_key on public.coupon_redemptions (order_id);
create unique index if not exists seller_payouts_order_item_id_key on public.seller_payouts (order_item_id);

alter table public.product_change_requests
  add column if not exists base_version integer,
  add column if not exists diff jsonb,
  add column if not exists previous_request_id uuid references public.product_change_requests(id) on delete set null,
  add column if not exists reviewed_by uuid;

create table if not exists public.return_requests (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null unique references public.order_items(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null check (type in ('return', 'exchange')),
  reason text not null,
  details text,
  status text not null default 'requested'
    check (status in ('requested', 'approved', 'rejected', 'picked_up', 'completed')),
  admin_notes text,
  requested_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_return_requests_user on public.return_requests (user_id);
create index if not exists idx_return_requests_status on public.return_requests (status);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  rating integer not null check (rating between 1 and 5),
  title text,
  body text,
  is_verified_purchase boolean not null default false,
  order_item_id uuid references public.order_items(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, user_id)
);
create index if not exists idx_reviews_product on public.reviews (product_id);

-- KYC proof documents. The bucket is private (see the storage section below);
-- files are only reachable through short-lived signed URLs from the backend.
create table if not exists public.seller_documents (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers(id) on delete cascade,
  document_type text not null
    check (document_type in ('pan_card', 'gst_certificate', 'bank_proof', 'address_proof')),
  storage_path text not null unique,
  original_filename text,
  content_type text not null,
  uploaded_at timestamptz not null default now()
);
create index if not exists idx_seller_documents_seller on public.seller_documents (seller_id);

-- Login hand-off: session tokens are held encrypted until the OTP is verified.
create table if not exists public.pending_logins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  encrypted_access_token text not null,
  encrypted_refresh_token text not null,
  otp_code_hash text not null,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  login_type text not null default 'customer' check (login_type in ('customer', 'admin')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_pending_logins_expires on public.pending_logins (expires_at);

-- "Remember this device" cookies, stored as hashes only.
create table if not exists public.trusted_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_token_hash text not null unique,
  device_label text,
  expires_at timestamptz not null,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_trusted_devices_user on public.trusted_devices (user_id);

-- Backend-only tables: RLS on, no policies, so anon/authenticated see nothing.
alter table public.return_requests enable row level security;
alter table public.reviews enable row level security;
alter table public.seller_documents enable row level security;
alter table public.pending_logins enable row level security;
alter table public.trusted_devices enable row level security;

-- ============ ADMIN HELPER FUNCTION ============
-- SECURITY DEFINER hardening (see 024_secure_is_admin.sql for the full
-- explanation): fixed search_path, answers only for the caller's own id,
-- and no implicit PUBLIC execute grant.
create or replace function public.is_admin(user_uuid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    user_uuid = auth.uid()
    and exists (select 1 from public.admin_users a where a.id = user_uuid),
    false
  );
$$;

revoke all on function public.is_admin(uuid) from public;
grant execute on function public.is_admin(uuid) to anon, authenticated, service_role;

-- ============ ROW LEVEL SECURITY ============
alter table profiles enable row level security;
alter table addresses enable row level security;
alter table cart_items enable row level security;
alter table orders enable row level security;
alter table order_items enable row level security;
alter table sellers enable row level security;
alter table product_change_requests enable row level security;
alter table seller_payouts enable row level security;
-- Catalogue tables: without RLS the policies below are never applied and the
-- anon key could read every product (drafts included) and every coupon code.
alter table categories enable row level security;
alter table products enable row level security;
alter table product_images enable row level security;
alter table collections enable row level security;
alter table collection_products enable row level security;
alter table coupons enable row level security;

-- Customer policies
create policy "Users manage own profile" on profiles
  for all using (auth.uid() = id);

create policy "Users manage own addresses" on addresses
  for all using (auth.uid() = user_id);

create policy "Users manage own cart" on cart_items
  for all using (auth.uid() = user_id);

create policy "Users view own orders" on orders
  for select using (auth.uid() = user_id);

create policy "Users view own order items" on order_items
  for select using (
    order_id in (select id from orders where user_id = auth.uid())
  );

create policy "Users manage own wishlist" on wishlist_items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Public read policies
create policy "Public read categories" on categories for select using (true);
create policy "Public read products" on products for select using (true);
create policy "Public read product_images" on product_images for select using (true);
create policy "Public read collections" on collections for select using (true);
create policy "Public read collection_products" on collection_products for select using (true);
create policy "Public read coupons" on coupons for select using (true);

-- Admin write policies
create policy "Admins write categories" on categories
  for all using (is_admin(auth.uid())) with check (is_admin(auth.uid()));

create policy "Admins write products" on products
  for all using (is_admin(auth.uid())) with check (is_admin(auth.uid()));

create policy "Admins write product_images" on product_images
  for all using (is_admin(auth.uid())) with check (is_admin(auth.uid()));

create policy "Admins write collections" on collections
  for all using (is_admin(auth.uid())) with check (is_admin(auth.uid()));

create policy "Admins write collection_products" on collection_products
  for all using (is_admin(auth.uid())) with check (is_admin(auth.uid()));

create policy "Admins write coupons" on coupons
  for all using (is_admin(auth.uid())) with check (is_admin(auth.uid()));

create policy "Admins manage all orders" on orders
  for all using (is_admin(auth.uid())) with check (is_admin(auth.uid()));

create policy "Admins view all order_items" on order_items
  for select using (is_admin(auth.uid()));

create policy "Admins view redemptions" on coupon_redemptions
  for select using (is_admin(auth.uid()));

-- Seller policies
create policy "sellers_own_row" on sellers
  for all using (auth.uid() = user_id);

create policy "seller_change_requests" on product_change_requests
  for all using (
    auth.uid() in (
      select user_id from sellers where sellers.id = product_change_requests.seller_id
    )
  );

-- Admin seller policies
create policy "admin_all_sellers" on sellers
  for all using (auth.uid() in (select id from admin_users));

create policy "admin_all_change_requests" on product_change_requests
  for all using (auth.uid() in (select id from admin_users));

create policy "admin_all_payouts" on seller_payouts
  for all using (auth.uid() in (select id from admin_users));


-- ============================================================================
-- JP'S BEST IN TOWN — FRESH FOOD-MARKETPLACE BASELINE
-- ============================================================================

-- Food-only taxonomy. Categories are seeded below with food categories only.
insert into public.categories (name, slug, sort_order) values
  ('Vegetables', 'vegetables', 1),
  ('Fruits', 'fruits', 2),
  ('Groceries', 'groceries', 3),
  ('Snacks', 'snacks', 4),
  ('Mom''s Best', 'moms-best', 5);

-- Product fields used by a food catalogue. Pack size is descriptive; quantity
-- in cart/order is an INTEGER count of packs, never a fractional weight.
alter table public.products
  add column food_description text,
  add column ingredients text,
  add column allergen_info text,
  add column dietary_tags text[] not null default '{}',
  add column preparation_minutes integer not null default 0 check (preparation_minutes >= 0),
  add column is_preorder_enabled boolean not null default false,
  add column available_from timestamptz,
  add column available_until timestamptz,
  add column best_before_text text,
  -- Derived from the price, never written directly (the backend relies on this).
  add column discount_percent numeric(5,2) generated always as (
    case when mrp > 0 then round(greatest(0, least(100, (mrp - sale_price) * 100 / mrp)), 2) else 0 end
  ) stored;

-- Keep seller commission at zero for the launch phase.
alter table public.sellers alter column commission_rate set default 0;
update public.sellers set commission_rate = 0;
insert into public.commission_config (category_id, default_rate, min_rate, max_rate)
values (null, 0, 0, 0);

-- The first service area is an explicit allow-list, maintained by the admin.
-- Do not insert every PIN code: add only locations operations can serve.
create table public.serviceable_pincodes (
  pincode varchar(6) primary key check (pincode ~ '^[0-9]{6}$'),
  area_name text not null,
  city text not null,
  is_active boolean not null default true,
  delivery_fee numeric(10,2) not null default 0 check (delivery_fee >= 0),
  minimum_order_value numeric(10,2) not null default 0 check (minimum_order_value >= 0),
  express_enabled boolean not null default true,
  same_day_enabled boolean not null default true,
  scheduled_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.is_serviceable_pincode(p_pincode text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.serviceable_pincodes s
    where s.pincode = regexp_replace(coalesce(p_pincode, ''), '\D', '', 'g')
      and s.is_active = true
  );
$$;
revoke all on function public.is_serviceable_pincode(text) from public;
grant execute on function public.is_serviceable_pincode(text) to anon, authenticated, service_role;

-- Slot inventory is managed by the admin/backend for each service PIN code.
-- Add rows only for dates/slots that operations can actually fulfil.
create table public.delivery_slot_capacity (
  pincode varchar(6) not null references public.serviceable_pincodes(pincode) on update cascade on delete restrict,
  delivery_date date not null,
  slot_code text not null check (slot_code in ('within-4-hours','09:00-12:00','12:00-15:00','15:00-18:00','18:00-21:00')),
  capacity integer not null check (capacity >= 0),
  reserved_orders integer not null default 0 check (reserved_orders >= 0 and reserved_orders <= capacity),
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (pincode, delivery_date, slot_code)
);

create table public.delivery_slot_reservations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  pincode varchar(6) not null,
  delivery_date date not null,
  slot_code text not null,
  status text not null default 'reserved' check (status in ('reserved','released','fulfilled')),
  created_at timestamptz not null default now(),
  released_at timestamptz,
  foreign key (pincode, delivery_date, slot_code)
    references public.delivery_slot_capacity(pincode, delivery_date, slot_code)
    on update cascade on delete restrict
);
create index on public.delivery_slot_reservations (delivery_date, slot_code, status);

-- Atomic slot reservation. Backend calls this only after validating the cart
-- and creating a pending order. Concurrent checkouts cannot overbook a slot.
create or replace function public.reserve_delivery_slot(
  p_order_id uuid, p_pincode text, p_delivery_date date, p_slot_code text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_pincode text := regexp_replace(coalesce(p_pincode, ''), '\D', '', 'g');
  v_rows integer;
begin
  if not public.is_serviceable_pincode(v_pincode) then
    raise exception 'PINCODE_NOT_SERVICEABLE';
  end if;
  if exists (select 1 from public.delivery_slot_reservations r where r.order_id = p_order_id and r.status = 'reserved') then
    return true;
  end if;
  update public.delivery_slot_capacity c
     set reserved_orders = reserved_orders + 1, updated_at = now()
   where c.pincode = v_pincode
     and c.delivery_date = p_delivery_date
     and c.slot_code = p_slot_code
     and c.is_active = true
     and c.reserved_orders < c.capacity
     and p_delivery_date >= current_date;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'DELIVERY_SLOT_UNAVAILABLE';
  end if;
  insert into public.delivery_slot_reservations(order_id, pincode, delivery_date, slot_code)
  values (p_order_id, v_pincode, p_delivery_date, p_slot_code);
  return true;
end;
$$;

-- Idempotent release for cancelled/expired unpaid orders.
create or replace function public.release_delivery_slot(p_order_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_res public.delivery_slot_reservations%rowtype;
begin
  select * into v_res from public.delivery_slot_reservations
   where order_id = p_order_id and status = 'reserved' for update;
  if not found then return false; end if;
  update public.delivery_slot_reservations
     set status = 'released', released_at = now() where id = v_res.id;
  update public.delivery_slot_capacity
     set reserved_orders = greatest(0, reserved_orders - 1), updated_at = now()
   where pincode = v_res.pincode
     and delivery_date = v_res.delivery_date
     and slot_code = v_res.slot_code;
  return true;
end;
$$;

revoke all on function public.reserve_delivery_slot(uuid,text,date,text) from public, anon, authenticated;
revoke all on function public.release_delivery_slot(uuid) from public, anon, authenticated;
grant execute on function public.reserve_delivery_slot(uuid,text,date,text) to service_role;
grant execute on function public.release_delivery_slot(uuid) to service_role;

-- ============ BACKEND RPC FUNCTIONS ============
-- Every function below is called only by the FastAPI backend (service_role).
-- They are revoked from PUBLIC/anon/authenticated explicitly, because Supabase
-- grants new public-schema functions to those roles by default.

-- Phone numbers are compared in one normal form (mirrors _normalize_phone in
-- backend/app/routers/auth.py): 10 digits -> +91, 12 digits starting 91 -> +.
create or replace function public.normalize_phone_e164(p_phone text)
returns text
language sql immutable set search_path = ''
as $$
  select case
    when length(d) = 10 then '+91' || d
    when length(d) = 12 and left(d, 2) = '91' then '+' || d
    else '+' || d
  end
  from (select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') as d) s;
$$;

-- True when another customer profile already holds this phone number.
create or replace function public.profile_phone_exists(p_phone text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
     where p.phone is not null
       and public.normalize_phone_e164(p.phone) = public.normalize_phone_e164(p_phone)
  );
$$;
revoke all on function public.profile_phone_exists(text) from public, anon, authenticated;
grant execute on function public.profile_phone_exists(text) to service_role;

-- True when an auth account already owns this email or phone.
create or replace function public.auth_identity_exists(p_email text, p_phone text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
     where (p_email is not null and p_email <> '' and lower(u.email) = lower(p_email))
        or (p_phone is not null and p_phone <> ''
            and u.phone is not null
            and public.normalize_phone_e164(u.phone) = public.normalize_phone_e164(p_phone))
  );
$$;
revoke all on function public.auth_identity_exists(text, text) from public, anon, authenticated;
grant execute on function public.auth_identity_exists(text, text) to service_role;

-- Optimistic-concurrency counter: bumps products.version whenever an editable
-- field changes, so a pending change request built on an old version is stale.
-- stock_remaining is deliberately excluded (orders change it constantly).
create or replace function public.products_bump_version()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if (new.title, new.slug, new.description, new.category_id, new.brand, new.unit_label,
      new.pack_size, new.country_of_origin, new.mrp, new.sale_price, new.stock_total,
      new.dispatch_hours, new.is_flash_deal, new.flash_deal_ends_at, new.seller_name,
      new.weight_kg, new.return_policy, new.cod_available, new.is_returnable, new.deleted_at)
     is distinct from
     (old.title, old.slug, old.description, old.category_id, old.brand, old.unit_label,
      old.pack_size, old.country_of_origin, old.mrp, old.sale_price, old.stock_total,
      old.dispatch_hours, old.is_flash_deal, old.flash_deal_ends_at, old.seller_name,
      old.weight_kg, old.return_policy, old.cod_available, old.is_returnable, old.deleted_at)
  then
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_products_bump_version on public.products;
create trigger trg_products_bump_version
  before update on public.products
  for each row execute function public.products_bump_version();

-- Ranked product search for the storefront. Full-text match on title, brand and
-- description, plus a plain substring match on title/brand so partial words work.
-- Only publicly visible products are returned.
create or replace function public.search_products(search_query text, result_limit integer default 300)
returns table(id uuid, score real)
language sql stable security invoker set search_path = ''
as $$
  select p.id,
         (ts_rank(
            to_tsvector('simple', coalesce(p.title, '') || ' ' || coalesce(p.brand, '') || ' ' || coalesce(p.description, '')),
            websearch_to_tsquery('simple', search_query))
          + case when strpos(lower(coalesce(p.title, '')), lower(search_query)) > 0 then 1 else 0 end
         )::real as score
    from public.products p
   where length(btrim(coalesce(search_query, ''))) > 0
     and p.is_active = true
     and p.approval_status = 'approved'
     and p.deleted_at is null
     and (
          to_tsvector('simple', coalesce(p.title, '') || ' ' || coalesce(p.brand, '') || ' ' || coalesce(p.description, ''))
            @@ websearch_to_tsquery('simple', search_query)
       or strpos(lower(coalesce(p.title, '')), lower(search_query)) > 0
       or strpos(lower(coalesce(p.brand, '')), lower(search_query)) > 0
     )
   order by score desc, p.title
   limit greatest(coalesce(result_limit, 300), 1);
$$;
revoke all on function public.search_products(text, integer) from public, anon, authenticated;
grant execute on function public.search_products(text, integer) to service_role;

-- Lowest unit price this product was sold at in the last 30 days (paid, live orders).
create or replace function public.prior_price_30d(p_product_id uuid)
returns numeric
language sql stable security invoker set search_path = ''
as $$
  select min(oi.price_snapshot)
    from public.order_items oi
    join public.orders o on o.id = oi.order_id
   where oi.product_id = p_product_id
     and o.payment_status = 'paid'
     and o.status in ('paid', 'processing', 'shipped', 'delivered')
     and o.created_at >= now() - interval '30 days';
$$;
revoke all on function public.prior_price_30d(uuid) from public, anon, authenticated;
grant execute on function public.prior_price_30d(uuid) to service_role;

-- Order count and revenue for one seller (paid, live orders only).
create or replace function public.seller_order_totals(p_seller_id uuid)
returns table(total_orders bigint, total_revenue numeric)
language sql stable security invoker set search_path = ''
as $$
  select count(distinct oi.order_id)::bigint,
         coalesce(sum(oi.price_snapshot * oi.quantity), 0)::numeric
    from public.order_items oi
    join public.products p on p.id = oi.product_id
    join public.orders o on o.id = oi.order_id
   where p.seller_id = p_seller_id
     and o.payment_status = 'paid'
     and o.status in ('paid', 'processing', 'shipped', 'delivered');
$$;
revoke all on function public.seller_order_totals(uuid) from public, anon, authenticated;
grant execute on function public.seller_order_totals(uuid) to service_role;

-- Stock. p_items is a JSON array of {"product_id": uuid, "qty": int}. All-or-nothing:
-- an exception rolls back every line already applied in the same call.
create or replace function public.reserve_stock_batch(p_items jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_item jsonb;
  v_product uuid;
  v_qty integer;
  v_rows integer;
begin
  for v_item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_product := (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'qty')::integer;
    if v_qty is null or v_qty < 1 then
      raise exception 'INVALID_QUANTITY:%', v_product;
    end if;
    update public.products
       set stock_remaining = stock_remaining - v_qty
     where id = v_product
       and stock_remaining >= v_qty;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'OUT_OF_STOCK:%', v_product;
    end if;
  end loop;
end;
$$;
revoke all on function public.reserve_stock_batch(jsonb) from public, anon, authenticated;
grant execute on function public.reserve_stock_batch(jsonb) to service_role;

create or replace function public.restore_stock_batch(p_items jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_item jsonb;
  v_product uuid;
  v_qty integer;
begin
  for v_item in select value from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_product := (v_item->>'product_id')::uuid;
    v_qty := (v_item->>'qty')::integer;
    if v_qty is null or v_qty < 1 then
      raise exception 'INVALID_QUANTITY:%', v_product;
    end if;
    update public.products
       set stock_remaining = stock_remaining + v_qty
     where id = v_product;
  end loop;
end;
$$;
revoke all on function public.restore_stock_batch(jsonb) from public, anon, authenticated;
grant execute on function public.restore_stock_batch(jsonb) to service_role;

-- Coupon use is claimed once per order, atomically. The claim sets
-- orders.coupon_claimed and counts one use; release undoes it for an unpaid order.
create or replace function public.claim_order_coupon(p_order_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_coupon public.coupons%rowtype;
  v_prior integer;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.coupon_id is null or v_order.coupon_claimed then
    return;
  end if;

  select * into v_coupon from public.coupons where id = v_order.coupon_id for update;
  if not found
     or not v_coupon.is_active
     or (v_coupon.valid_until is not null and v_coupon.valid_until < now())
     or (coalesce(v_coupon.usage_limit, 0) > 0 and v_coupon.times_used >= v_coupon.usage_limit) then
    raise exception 'COUPON_UNAVAILABLE';
  end if;

  if coalesce(v_coupon.per_customer_limit, 0) > 0 then
    select count(*) into v_prior from (
      select o.id from public.orders o
       where o.coupon_id = v_coupon.id
         and o.user_id = v_order.user_id
         and o.coupon_claimed
         and o.id <> v_order.id
      union
      select r.order_id from public.coupon_redemptions r
       where r.coupon_id = v_coupon.id
         and r.user_id = v_order.user_id
         and r.order_id is not null
         and r.order_id <> v_order.id
    ) prior;
    if v_prior >= v_coupon.per_customer_limit then
      raise exception 'COUPON_CUSTOMER_LIMIT';
    end if;
  end if;

  update public.coupons set times_used = times_used + 1 where id = v_coupon.id;
  update public.orders set coupon_claimed = true where id = v_order.id;
end;
$$;
revoke all on function public.claim_order_coupon(uuid) from public, anon, authenticated;
grant execute on function public.claim_order_coupon(uuid) to service_role;

-- Paid orders always hold a coupon claim. Never refuses: the money is captured.
create or replace function public.confirm_order_coupon(p_order_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or v_order.coupon_id is null or v_order.coupon_claimed then
    return;
  end if;
  update public.coupons set times_used = times_used + 1 where id = v_order.coupon_id;
  update public.orders set coupon_claimed = true where id = v_order.id;
end;
$$;
revoke all on function public.confirm_order_coupon(uuid) from public, anon, authenticated;
grant execute on function public.confirm_order_coupon(uuid) to service_role;

create or replace function public.release_order_coupon(p_order_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found or not v_order.coupon_claimed then
    return;
  end if;
  update public.coupons set times_used = greatest(times_used - 1, 0) where id = v_order.coupon_id;
  update public.orders set coupon_claimed = false where id = v_order.id;
end;
$$;
revoke all on function public.release_order_coupon(uuid) from public, anon, authenticated;
grant execute on function public.release_order_coupon(uuid) to service_role;

-- OTP check-and-consume, in one locked transaction. Returns a jsonb status:
-- missing | expired | locked | wrong (with remaining) | ok (with the held tokens).
create or replace function public.consume_pending_login(p_login_id uuid, p_otp_hash text, p_max_attempts integer)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.pending_logins%rowtype;
begin
  select * into v_row from public.pending_logins where id = p_login_id for update;
  if not found then
    return jsonb_build_object('status', 'missing');
  end if;
  if v_row.expires_at < now() then
    delete from public.pending_logins where id = v_row.id;
    return jsonb_build_object('status', 'expired');
  end if;
  if v_row.attempt_count >= p_max_attempts then
    delete from public.pending_logins where id = v_row.id;
    return jsonb_build_object('status', 'locked');
  end if;
  if v_row.otp_code_hash <> p_otp_hash then
    update public.pending_logins set attempt_count = attempt_count + 1 where id = v_row.id;
    return jsonb_build_object('status', 'wrong',
      'remaining', greatest(p_max_attempts - (v_row.attempt_count + 1), 0));
  end if;
  delete from public.pending_logins where id = v_row.id;
  return jsonb_build_object(
    'status', 'ok',
    'user_id', v_row.user_id,
    'encrypted_access_token', v_row.encrypted_access_token,
    'encrypted_refresh_token', v_row.encrypted_refresh_token,
    'login_type', v_row.login_type
  );
end;
$$;
revoke all on function public.consume_pending_login(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.consume_pending_login(uuid, text, integer) to service_role;

-- Approve / reject / request revision for a product change request, atomically.
-- Returns jsonb: {"result": approved|rejected|needs_revision, "new_version"?}
-- or {"result": "stale", "reason": ..., ...} or {"result": "already_processed", "status": ...}.
-- Raises request_not_found / not_authorized / invalid_decision / invalid_actor_type.
create or replace function public.moderation_decide_change_request(
  p_request_id uuid,
  p_decision text,
  p_actor_type text,
  p_actor_id uuid,
  p_notes text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_req public.product_change_requests%rowtype;
  v_prod public.products%rowtype;
  v_p jsonb;
begin
  if p_decision not in ('approved', 'rejected', 'needs_revision') then
    raise exception 'invalid_decision: %', p_decision;
  end if;
  if p_actor_type = 'admin' then
    if p_actor_id is null or not exists (select 1 from public.admin_users a where a.id = p_actor_id) then
      raise exception 'not_authorized';
    end if;
  elsif p_actor_type <> 'system' then
    raise exception 'invalid_actor_type: %', p_actor_type;
  end if;

  select * into v_req from public.product_change_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found';
  end if;
  if v_req.status <> 'pending' then
    return jsonb_build_object('result', 'already_processed', 'status', v_req.status);
  end if;

  select * into v_prod from public.products where id = v_req.product_id for update;
  if not found then
    update public.product_change_requests
       set status = 'stale', reviewed_at = now(), reviewed_by = p_actor_id
     where id = v_req.id;
    return jsonb_build_object('result', 'stale', 'reason', 'product_not_found');
  end if;

  if p_decision = 'approved' then
    if v_prod.deleted_at is not null then
      update public.product_change_requests
         set status = 'stale', reviewed_at = now(), reviewed_by = p_actor_id
       where id = v_req.id;
      return jsonb_build_object('result', 'stale', 'reason', 'product_deleted');
    end if;
    if coalesce(v_req.base_version, 1) <> v_prod.version then
      update public.product_change_requests
         set status = 'stale', reviewed_at = now(), reviewed_by = p_actor_id
       where id = v_req.id;
      return jsonb_build_object('result', 'stale', 'reason', 'version_conflict',
        'expected_version', coalesce(v_req.base_version, 1), 'current_version', v_prod.version);
    end if;

    v_p := coalesce(v_req.proposed_data, '{}'::jsonb);
    update public.products set
      title = case when v_p ? 'title' then v_p->>'title' else title end,
      slug = case when v_p ? 'slug' then v_p->>'slug' else slug end,
      description = case when v_p ? 'description' then v_p->>'description' else description end,
      category_id = case when v_p ? 'category_id' then (v_p->>'category_id')::uuid else category_id end,
      brand = case when v_p ? 'brand' then v_p->>'brand' else brand end,
      unit_label = case when v_p ? 'unit_label' then v_p->>'unit_label' else unit_label end,
      pack_size = case when v_p ? 'pack_size' then v_p->>'pack_size' else pack_size end,
      country_of_origin = case when v_p ? 'country_of_origin' then v_p->>'country_of_origin' else country_of_origin end,
      mrp = case when v_p ? 'mrp' then (v_p->>'mrp')::numeric else mrp end,
      sale_price = case when v_p ? 'sale_price' then (v_p->>'sale_price')::numeric else sale_price end,
      stock_total = case when v_p ? 'stock_total' then (v_p->>'stock_total')::integer else stock_total end,
      dispatch_hours = case when v_p ? 'dispatch_hours' then (v_p->>'dispatch_hours')::integer else dispatch_hours end,
      is_flash_deal = case when v_p ? 'is_flash_deal' then (v_p->>'is_flash_deal')::boolean else is_flash_deal end,
      flash_deal_ends_at = case when v_p ? 'flash_deal_ends_at' then (v_p->>'flash_deal_ends_at')::timestamptz else flash_deal_ends_at end,
      seller_name = case when v_p ? 'seller_name' then v_p->>'seller_name' else seller_name end,
      weight_kg = case when v_p ? 'weight_kg' then (v_p->>'weight_kg')::numeric else weight_kg end,
      return_policy = case when v_p ? 'return_policy' then v_p->>'return_policy' else return_policy end,
      cod_available = case when v_p ? 'cod_available' then (v_p->>'cod_available')::boolean else cod_available end,
      is_returnable = case when v_p ? 'is_returnable' then (v_p->>'is_returnable')::boolean else is_returnable end,
      approval_status = 'approved',
      is_active = true
    where id = v_prod.id;

    update public.product_change_requests
       set status = 'approved', reviewed_at = now(), reviewed_by = p_actor_id,
           admin_notes = coalesce(p_notes, admin_notes)
     where id = v_req.id;

    return jsonb_build_object('result', 'approved',
      'new_version', (select version from public.products where id = v_prod.id));
  end if;

  -- rejected / needs_revision. A brand-new listing stays unpublished.
  if v_req.change_type = 'new' then
    update public.products set approval_status = p_decision, is_active = false where id = v_prod.id;
  end if;
  update public.product_change_requests
     set status = p_decision, reviewed_at = now(), reviewed_by = p_actor_id, admin_notes = p_notes
   where id = v_req.id;
  return jsonb_build_object('result', p_decision);
end;
$$;
revoke all on function public.moderation_decide_change_request(uuid, text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.moderation_decide_change_request(uuid, text, text, uuid, text) to service_role;

-- Product images bucket (public: the storefront shows these URLs) and the KYC
-- bucket (private). Created only when the Storage schema exists.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public)
    values ('product-images', 'product-images', true),
           ('seller-kyc-documents', 'seller-kyc-documents', false)
    on conflict (id) do nothing;
  end if;
end;
$$;

-- Safety net: every table in public has RLS on. Policies above decide what the
-- anon/authenticated keys can see; the backend's service_role bypasses RLS.
do $$
declare
  r record;
begin
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', r.tablename);
  end loop;
end;
$$;

-- Lock down catalogue visibility: only approved, active food products are public.
drop policy if exists "Public read products" on public.products;
drop policy if exists public_read_approved_products on public.products;
create policy public_read_approved_products on public.products
  for select to anon, authenticated
  using (is_active = true and approval_status = 'approved');

drop policy if exists "Public read product_images" on public.product_images;
create policy public_read_visible_product_images on public.product_images
  for select to anon, authenticated
  using (exists (
    select 1 from public.products p where p.id = product_id
      and p.is_active = true and p.approval_status = 'approved'
  ));

-- Do not expose all coupon rows publicly; validate coupons through the backend.
drop policy if exists "Public read coupons" on public.coupons;

alter table public.serviceable_pincodes enable row level security;
alter table public.delivery_slot_capacity enable row level security;
alter table public.delivery_slot_reservations enable row level security;
create policy serviceable_pincodes_public_active_read on public.serviceable_pincodes
  for select to anon, authenticated using (is_active = true);
create policy delivery_slot_capacity_public_active_read on public.delivery_slot_capacity
  for select to anon, authenticated using (is_active = true);
-- No client-side write policies: all mutations go through FastAPI service_role.

-- Prevent a customer from assigning themselves an elevated profile role.
create or replace function public.prevent_profile_role_escalation()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is not null and auth.uid() = new.id then
    if tg_op = 'INSERT' then
      new.role := 'customer';
    elsif new.role is distinct from old.role then
      raise exception 'PROFILE_ROLE_CHANGE_NOT_ALLOWED';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_prevent_profile_role_escalation on public.profiles;
create trigger trg_prevent_profile_role_escalation
  before insert or update of role on public.profiles
  for each row execute function public.prevent_profile_role_escalation();

alter table public.admin_users enable row level security;
drop policy if exists admin_users_read_own on public.admin_users;
create policy admin_users_read_own on public.admin_users
  for select to authenticated using (id = auth.uid());
-- Admin membership changes must be performed with the server service role
-- or by a trusted database administrator, never by a customer session.

-- A clean new database starts with NO products and NO old users/sellers/orders.
-- The first admin must be added after creating that person's Supabase Auth user:
-- INSERT INTO public.admin_users(id, role) VALUES ('<AUTH_USER_UUID>', 'admin');
-- INSERT INTO public.profiles(id, full_name, role)
--   VALUES ('<AUTH_USER_UUID>', 'Admin Name', 'admin')
--   ON CONFLICT (id) DO UPDATE SET role = 'admin';
-- Configure PIN codes and delivery slots only after operations confirms them.

-- Let the backend (service_role) use every table, sequence and function in public.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;

-- Apply the same to tables created later.
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant all on functions to service_role;