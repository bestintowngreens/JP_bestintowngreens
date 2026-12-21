-- Second banner image for phones. The existing image_url is the desktop image.
-- Run once in the Supabase SQL Editor.
alter table public.promotions add column if not exists mobile_image_url text;
