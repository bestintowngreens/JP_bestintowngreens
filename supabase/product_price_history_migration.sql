-- Run once in the Supabase SQL Editor (after the fresh setup).
-- Records every change to a product's MRP or selling price: old and new values,
-- when it changed, and who changed it when the backend provides the actor.
create table if not exists public.product_price_history (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products(id) on delete cascade,
  old_mrp numeric(10,2),
  new_mrp numeric(10,2) not null,
  old_sale_price numeric(10,2),
  new_sale_price numeric(10,2) not null,
  changed_by text,
  changed_at timestamptz not null default now()
);

create index if not exists product_price_history_product_idx
  on public.product_price_history (product_id, changed_at desc);

-- Like the other admin tables: no policies, so only the service role (the backend) can read it.
alter table public.product_price_history enable row level security;

create or replace function public.log_product_price_change()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if (new.mrp, new.sale_price) is distinct from (old.mrp, old.sale_price) then
    insert into public.product_price_history
      (product_id, old_mrp, new_mrp, old_sale_price, new_sale_price, changed_by)
    values
      (new.id, old.mrp, new.mrp, old.sale_price, new.sale_price,
       nullif(current_setting('app.actor', true), ''));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_products_price_history on public.products;
create trigger trg_products_price_history
  after update on public.products
  for each row execute function public.log_product_price_change();
