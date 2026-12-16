-- Lets customers delete an address even when past orders use it.
-- The address is hidden (deleted_at set) instead of removed, so order history keeps its delivery details.
alter table public.addresses add column if not exists deleted_at timestamptz;
notify pgrst, 'reload schema';
