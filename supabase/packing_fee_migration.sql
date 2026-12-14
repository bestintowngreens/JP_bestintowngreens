-- Packing and handling fee, charged on every order (₹10).
-- Run this before deploying the backend, since orders now write this column.
alter table public.orders add column if not exists packing_fee numeric(10,2) not null default 0;
