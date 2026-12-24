-- Custom packs are stored as combos owned by one customer.
-- Run once in the Supabase SQL Editor, after combo_grams_1g.sql.
begin;
alter table public.combos add column if not exists owner_user_id uuid;
alter table public.combos add column if not exists is_custom boolean not null default false;
create index if not exists combos_custom_owner_idx on public.combos (owner_user_id) where is_custom;

-- A custom pack can take any number of pieces or bunches, so the 1 to 3 unit limit becomes 1 to 999.
alter table public.combo_items drop constraint if exists combo_items_units_check;
alter table public.combo_items add constraint combo_items_units_check
  check (units is null or units between 1 and 999);
commit;
