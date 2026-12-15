-- Run once in the Supabase SQL Editor. Lets a banner link to any page on the site.
alter table public.promotions add column if not exists link_path text;
