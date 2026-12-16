-- Web push notifications: one row per customer device, and a log of order events sent.
-- Run once in the Supabase SQL Editor.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;

-- One row per order and event, so a retried payment or status change never sends twice.
create table if not exists public.order_notifications (
  order_id uuid not null,
  event text not null,
  created_at timestamptz not null default now(),
  primary key (order_id, event)
);
alter table public.order_notifications enable row level security;
