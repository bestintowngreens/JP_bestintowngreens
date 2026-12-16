-- Run this ONLY if you already ran the first version of pack_cart_order_migration.sql.
-- It removes the link from order lines to combos, so deleting a pack that was ordered no longer fails.
alter table public.order_items drop constraint if exists order_items_combo_id_fkey;
notify pgrst, 'reload schema';
