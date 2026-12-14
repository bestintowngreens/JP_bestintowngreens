-- Combo packs: a fixed mix of products with set quantities for one price.
-- Run once in the Supabase SQL Editor. Safe to run again.

create table if not exists public.combos (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  price numeric(10,2) not null check (price > 0 and price <= 10000),
  is_active boolean not null default false,
  discount_pct integer not null default 0 check (discount_pct in (0, 2, 3, 5)),
  sort_order integer not null default 0 check (sort_order between 0 and 999),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.combo_items (
  id uuid primary key default gen_random_uuid(),
  combo_id uuid not null references public.combos(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  quantity numeric(6,2) not null check (quantity > 0 and quantity <= 50),
  created_at timestamptz not null default now(),
  unique (combo_id, product_id)
);

create index if not exists combo_items_combo_idx on public.combo_items(combo_id);

-- RLS on with no policies: only the backend (service role) reads and writes these.
alter table public.combos enable row level security;
alter table public.combo_items enable row level security;
