-- Run once in the Supabase SQL Editor (after the fresh setup).
-- Every change to a product's stock is recorded: the quantity before and after,
-- the change, and the source. Changes made in the admin panel carry the admin's ID.
-- Orders reduce and restore stock inside the database, so those are recorded as "system".
alter table public.products add column if not exists stock_changed_by text;

create table if not exists public.stock_movements (
  id bigint generated always as identity primary key,
  product_id uuid not null references public.products(id) on delete cascade,
  field text not null check (field in ('stock_total', 'stock_remaining')),
  before_qty integer not null,
  after_qty integer not null,
  change integer generated always as (after_qty - before_qty) stored,
  source text not null check (source in ('admin', 'system')),
  changed_by text,
  changed_at timestamptz not null default now()
);

create index if not exists stock_movements_product_idx
  on public.stock_movements (product_id, changed_at desc);

-- Admin only, like the other admin tables: no policies.
alter table public.stock_movements enable row level security;

create or replace function public.log_product_stock_change()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_source text := case when new.stock_changed_by is not null then 'admin' else 'system' end;
begin
  if new.stock_total is distinct from old.stock_total then
    insert into public.stock_movements (product_id, field, before_qty, after_qty, source, changed_by)
    values (new.id, 'stock_total', old.stock_total, new.stock_total, v_source, nullif(new.stock_changed_by, ''));
  end if;
  if new.stock_remaining is distinct from old.stock_remaining then
    insert into public.stock_movements (product_id, field, before_qty, after_qty, source, changed_by)
    values (new.id, 'stock_remaining', old.stock_remaining, new.stock_remaining, v_source, nullif(new.stock_changed_by, ''));
  end if;
  new.stock_changed_by := null;
  return new;
end;
$$;

drop trigger if exists trg_products_stock_history on public.products;
create trigger trg_products_stock_history
  before update on public.products
  for each row execute function public.log_product_stock_change();
