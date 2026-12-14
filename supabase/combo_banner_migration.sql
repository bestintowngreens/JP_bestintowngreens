-- Lets a homepage banner link to a combo. Run after combos_migration.sql.
alter table public.promotions
  add column if not exists combo_id uuid references public.combos(id) on delete set null;
