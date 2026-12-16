-- Default stock of 50 per item until admin changes it.
alter table public.products alter column stock_total set default 50;
alter table public.products alter column stock_remaining set default 50;

-- Published items that were never stocked (total still 0) start at 50.
-- Items that were stocked and sold out (total above 0) are left alone.
update public.products
   set stock_total = 50, stock_remaining = 50
 where is_active = true
   and deleted_at is null
   and stock_total = 0;
