-- Combo packs: a mix of products for one price, split into grams.
-- Run once in the Supabase SQL Editor.
-- If you already ran an earlier version of this file, run these two lines first:
--   drop table if exists public.combo_items;
--   drop table if exists public.combos;

create table if not exists public.combos (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  price numeric(10,2) not null check (price > 0 and price <= 10000),
  is_active boolean not null default false,
  discount_pct integer not null default 0 check (discount_pct in (0, 2, 3, 5)),
  free_herbs boolean not null default false,
  sort_order integer not null default 0 check (sort_order between 0 and 999),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not (free_herbs and discount_pct > 0))
);

create table if not exists public.combo_items (
  id uuid primary key default gen_random_uuid(),
  combo_id uuid not null references public.combos(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  grams integer not null check (grams > 0 and grams <= 50000 and grams % 25 = 0),
  weight smallint not null default 2 check (weight between 1 and 5),
  min_grams integer not null default 100 check (min_grams >= 0 and min_grams % 25 = 0),
  max_grams integer not null default 2000 check (max_grams >= min_grams and max_grams % 25 = 0),
  is_locked boolean not null default false,
  is_free boolean not null default false,
  created_at timestamptz not null default now(),
  unique (combo_id, product_id)
);

create index if not exists combo_items_combo_idx on public.combo_items(combo_id);

-- RLS on with no policies: only the backend (service role) reads and writes these.
alter table public.combos enable row level security;
alter table public.combo_items enable row level security;
