-- Weight amounts in combos can be any whole gram from 1 g (was 50 g steps).
-- Run once in the Supabase SQL Editor, after combo_category.sql and combos_portions_migration.sql.
begin;
alter table public.combo_items drop constraint if exists combo_items_grams_check;
alter table public.combo_items add constraint combo_items_grams_check
  check (grams is null or (grams >= 1 and grams <= 50000));
commit;
