-- Packs (combos) as their own cart and order line type.
-- Run in the Supabase SQL Editor after the combos migrations.

-- Cart: a line is either a product or a pack, never both.
alter table public.cart_items alter column product_id drop not null;
alter table public.cart_items add column if not exists combo_id uuid references public.combos(id) on delete cascade;
alter table public.cart_items drop constraint if exists cart_items_one_kind_chk;
alter table public.cart_items add constraint cart_items_one_kind_chk
  check ((product_id is not null) <> (combo_id is not null));
create unique index if not exists cart_items_user_combo_uniq
  on public.cart_items (user_id, combo_id) where combo_id is not null;

-- Orders: pack lines keep the pack ID and a snapshot of its contents at order time.
alter table public.order_items alter column product_id drop not null;
-- No foreign key here: past orders keep the pack id and snapshot even if the pack is later deleted.
alter table public.order_items add column if not exists combo_id uuid;
alter table public.order_items drop constraint if exists order_items_combo_id_fkey;
alter table public.order_items add column if not exists pack_contents jsonb;
alter table public.order_items drop constraint if exists order_items_one_kind_chk;
alter table public.order_items add constraint order_items_one_kind_chk
  check (product_id is not null or combo_id is not null);

-- Make the new columns visible to the API straight away.
notify pgrst, 'reload schema';
