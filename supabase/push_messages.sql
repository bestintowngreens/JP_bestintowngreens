-- Saved and sent push messages.
-- is_favourite rows are saved messages you can send again.
-- sent_at rows are the history: one row each time a message was sent.
-- Run once in the Supabase SQL Editor.

create table if not exists public.push_messages (
  id uuid primary key default gen_random_uuid(),
  label text,
  title text not null,
  body text not null,
  url text not null default '/',
  is_favourite boolean not null default false,
  recipients integer not null default 0,
  sent integer not null default 0,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists push_messages_sent_idx on public.push_messages (sent_at desc);
create index if not exists push_messages_fav_idx on public.push_messages (is_favourite, created_at desc);
alter table public.push_messages enable row level security;
