-- Combo lines are either weight portions (grams, 50 g steps) or counts (units, 1 to 3).
-- Run once in the Supabase SQL Editor, after combos_units_migration.sql.
alter table public.combo_items add column if not exists grams integer;
alter table public.combo_items alter column units drop not null;
alter table public.combo_items drop constraint if exists combo_items_units_check;
alter table public.combo_items add constraint combo_items_units_check check (units is null or units between 1 and 3);
alter table public.combo_items drop constraint if exists combo_items_grams_check;
alter table public.combo_items add constraint combo_items_grams_check
  check (grams is null or (grams >= 50 and grams <= 50000 and grams % 50 = 0));
alter table public.combo_items drop constraint if exists combo_items_qty_check;
alter table public.combo_items add constraint combo_items_qty_check check ((units is null) <> (grams is null));
