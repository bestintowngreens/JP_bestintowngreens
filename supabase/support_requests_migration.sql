-- Customer support requests (cancellations, refunds, delivery issues, other).
-- Customers reach this table only through the backend, so RLS is on with no public policies.
create table if not exists public.support_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  order_id uuid references public.orders(id) on delete set null,
  kind text not null check (kind in ('cancel', 'refund', 'delivery', 'other')),
  message text not null check (char_length(message) between 5 and 1000),
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved')),
  created_at timestamptz not null default now()
);

create index if not exists support_requests_user_idx on public.support_requests (user_id, created_at desc);
create index if not exists support_requests_status_idx on public.support_requests (status, created_at desc);

alter table public.support_requests enable row level security;
