# Fresh Supabase setup — JP's Best in Town

## Use a completely new project

1. Create a new Supabase project.
2. Open **SQL Editor → New query**.
3. Run `supabase/000_FRESH_SUPABASE_SETUP_JP_BEST_IN_TOWN.sql` once against the empty project.
4. In **Authentication → Users**, create the first admin account. Copy its Auth user UUID.
5. Run the two admin bootstrap statements at the bottom of the SQL file after replacing the placeholders.
6. Add the initial PIN codes to `public.serviceable_pincodes`. Only add places you can reliably deliver to.
7. Add actual delivery dates and slot capacities to `public.delivery_slot_capacity`. Do not add slots until operations can fulfil them.
8. Configure the new Supabase URL and keys in the new backend deployment. The service-role key belongs only on the server.

## Do not run

- Do not run any other SQL file; the fresh setup file is the complete base schema.
- Do not connect any previous Supabase project or copy its products, users or orders.

## Important integration note

The SQL creates `serviceable_pincodes`, `delivery_slot_capacity`, and `delivery_slot_reservations`. The backend must use `is_serviceable_pincode()` during checkout, `reserve_delivery_slot()` when it creates a pending order, and `release_delivery_slot()` on cancellation/expiry. The service-role key is required for the reservation functions. Test these calls end-to-end before enabling checkout in production.

No demo products, PIN codes, sellers, customers, orders, or slot capacities are seeded.
