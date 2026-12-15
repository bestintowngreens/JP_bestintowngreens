-- Run once in the Supabase SQL Editor (after the fresh setup).
-- Market price plus markup. The suggested selling price is shown for approval.
-- It does NOT change sale_price, so live prices only change when you approve them.

create table if not exists public.pricing_settings (
  key text primary key,
  value numeric(6,2) not null
);
insert into public.pricing_settings (key, value)
values ('default_markup_pct', 42)
on conflict (key) do nothing;
-- Admin-only, like the other admin tables: no policies.
alter table public.pricing_settings enable row level security;

alter table public.products
  add column if not exists market_price numeric(10,2) check (market_price is null or market_price >= 0),
  add column if not exists markup_pct numeric(5,2) check (markup_pct is null or markup_pct >= 0);

-- Suggested selling price in whole rupees: market price plus markup (product's own,
-- or the default from pricing_settings). Returns null when there is no market price.
create or replace function public.suggested_sale_price(p_market numeric, p_markup numeric)
returns numeric
language sql stable set search_path = ''
as $$
  select case when p_market is null then null
    else round(p_market * (1 + coalesce(p_markup,
           (select s.value from public.pricing_settings s where s.key = 'default_markup_pct')) / 100), 0)
  end;
$$;
revoke all on function public.suggested_sale_price(numeric, numeric) from public, anon, authenticated;
grant execute on function public.suggested_sale_price(numeric, numeric) to service_role;
