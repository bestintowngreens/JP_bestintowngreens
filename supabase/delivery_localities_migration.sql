-- Locality-first delivery areas. Each locality is its own record. Its PIN is
-- what Ola returns for it, kept for information only. Coverage comes from the
-- localities, not from PIN codes.
create table if not exists public.delivery_localities (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text not null,
  pincode text check (pincode is null or pincode ~ '^[0-9]{6}$'),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists delivery_localities_name_city_unique
  on public.delivery_localities (lower(name), lower(city));

-- Only the backend (service key) reads or writes this table.
alter table public.delivery_localities enable row level security;
