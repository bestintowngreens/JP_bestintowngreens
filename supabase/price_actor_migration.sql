-- Run once in the Supabase SQL Editor (after product_price_history_migration.sql).
-- The backend sets products.price_changed_by in the same UPDATE as a price change.
-- The trigger records it in product_price_history, then clears it, so a later
-- update can never inherit an old actor.
alter table public.products add column if not exists price_changed_by text;

create or replace function public.log_product_price_change()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if (new.mrp, new.sale_price) is distinct from (old.mrp, old.sale_price) then
    insert into public.product_price_history
      (product_id, old_mrp, new_mrp, old_sale_price, new_sale_price, changed_by)
    values
      (new.id, old.mrp, new.mrp, old.sale_price, new.sale_price, nullif(new.price_changed_by, ''));
  end if;
  new.price_changed_by := null;
  return new;
end;
$$;

drop trigger if exists trg_products_price_history on public.products;
create trigger trg_products_price_history
  before update on public.products
  for each row execute function public.log_product_price_change();
