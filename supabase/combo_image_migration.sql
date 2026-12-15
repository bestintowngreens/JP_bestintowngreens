-- Run once in the Supabase SQL Editor. Adds the picture for each combo.
alter table public.combos add column if not exists image_url text;
