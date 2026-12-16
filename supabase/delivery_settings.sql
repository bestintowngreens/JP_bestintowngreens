-- Global ordering switches set by admin. One row. Delivery coverage is still the
-- 5 km area around each locality (delivery_localities); PIN codes are not used here.
-- Run this in the Supabase SQL editor. It replaces delivery_switches_rpc.sql.

create table if not exists public.delivery_settings (
  id int primary key default 1 check (id = 1),
  accepting_orders boolean not null default true,
  express_enabled boolean not null default false,
  same_day_enabled boolean not null default false,
  scheduled_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.delivery_settings (id) values (1) on conflict (id) do nothing;

alter table public.delivery_settings enable row level security;
-- No direct policies: the backend (service_role) writes it, and customers read it
-- only through get_delivery_settings() below.

drop function if exists public.get_delivery_switches();

create or replace function public.get_delivery_settings()
returns table (
  accepting_orders boolean,
  express_enabled boolean,
  same_day_enabled boolean,
  scheduled_enabled boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.accepting_orders, s.express_enabled, s.same_day_enabled, s.scheduled_enabled
  from public.delivery_settings s
  where s.id = 1;
$$;

revoke all on function public.get_delivery_settings() from public;
grant execute on function public.get_delivery_settings() to anon, authenticated, service_role;

-- Slots run every day unless admin pauses ordering. Booking no longer depends on
-- per-PIN capacity rows or on the PIN being listed, so a slot is never "missing".
-- The reservation is still recorded per order so release and reporting keep working.
create or replace function public.reserve_delivery_slot(
  p_order_id uuid, p_pincode text, p_delivery_date date, p_slot_code text
) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_pincode text := regexp_replace(coalesce(p_pincode, ''), '\D', '', 'g');
begin
  if not exists (select 1 from public.delivery_settings s where s.id = 1 and s.accepting_orders) then
    raise exception 'ORDERS_PAUSED';
  end if;
  if p_delivery_date < current_date then
    raise exception 'DELIVERY_SLOT_UNAVAILABLE';
  end if;
  if exists (select 1 from public.delivery_slot_reservations r where r.order_id = p_order_id and r.status = 'reserved') then
    return true;
  end if;
  insert into public.delivery_slot_reservations(order_id, pincode, delivery_date, slot_code)
  values (p_order_id, v_pincode, p_delivery_date, p_slot_code);
  return true;
end;
$$;
