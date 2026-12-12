# JP's Best in Town — Product & Operations Workflow

**Brand:** JP's Best in Town  
**Tagline:** Every Mom's Choice  
**Launch model:** Small, PIN-code-restricted local food marketplace. The platform coordinates delivery; third-party courier integration is a later phase.


## Fresh infrastructure setup (important)

This project is being deployed as a completely new application. Create a new Supabase project. Do not connect the old JP's Best in Town Supabase project, import its data, or run the legacy numbered JP's Best in Town migrations (including 038/039). Run only `supabase/000_FRESH_SUPABASE_SETUP_JP_BEST_IN_TOWN.sql` against the empty database. It creates the food-commerce base schema, the five food categories, a PIN-code allow-list table, delivery-slot capacity/reservation tables, and 0% commission defaults. It does not seed demo products, PIN codes, sellers, customers, or orders.

Create a new Supabase Auth user for the first administrator, then follow the SQL comments at the bottom of the setup file to add that user's UUID to `admin_users` and `profiles`. Store the new project's URL and service-role key only in backend environment variables; never expose the service-role key in frontend code.

The slot reservation SQL functions are database foundations. The backend must call `reserve_delivery_slot` after creating a pending order and `release_delivery_slot` when an unpaid order is cancelled/expired. Do not advertise guaranteed slot capacity until those calls are wired and tested.

## 1. Operating principles

- Launch in only the PIN codes that operations has approved. Do not accept orders outside the allow-list.
- Start with a small, reliable catalogue and dependable delivery windows. Expand only after stock and delivery operations are stable.
- Do not promise instant delivery. Offer an express request (target: within 4 hours), same-day slots, and future scheduled/preorder slots.
- Keep seller commission at 0% for the initial phase.
- Show the actual pack size and total price clearly. A cart quantity means number of packs, not kilograms or loose weight.
- Homemade food and snacks require admin review before listing or selling.

## 2. Catalogue and pricing workflow

### Launch categories
1. Vegetables
2. Fruits
3. Groceries
4. Snacks
5. Mom's Best — homemade foods and snacks

### Product setup
Every sellable pack size is a separate product listing/SKU. Examples:
- Tomato — 500 g — ₹ price per pack
- Tomato — 1 kg — ₹ price per pack
- Banana — 6 pieces — ₹ price per pack
- Homemade murukku — 250 g — ₹ price per pack

Required product information:
- Product name, category, image and short description.
- `pack_size` (for example, `500 g`, `1 kg`, `6 pieces`, `250 ml`).
- `unit_label` (for example, `pack`, `bottle`, `piece` or `box`).
- MRP, selling price, available pack count and active/inactive status.
- Preparation/dispatch lead time where the seller needs time to prepare the item.
- Seller and food-safety/ingredient details where relevant.

Do not use fractional cart quantities. If customers need 250 g and 500 g choices, create separate pack listings. Stock is counted in sellable packs.

## 3. Customer journey

1. **Choose location:** Customer enters a six-digit PIN code. The storefront checks the configured serviceable PIN-code list. The backend repeats the check at checkout; frontend validation alone is not trusted.
2. **Browse:** Customer sees only active, approved products in the five food categories.
3. **Select packs:** Customer chooses a pack size/listing and an integer quantity. Product page and cart show pack size and price per pack.
4. **Cart:** Customer reviews items, quantities, stock and item subtotal.
5. **Address:** Customer signs in and selects or adds a delivery address. The PIN code on that saved address must be serviceable.
6. **Choose delivery:** Customer selects one of the supported modes below.
7. **Pay:** Backend recalculates prices, discounts, delivery charges and stock availability. Stock is reserved before payment; Razorpay payment must be verified by the backend.
8. **Confirmation:** After verified payment, the order appears in My Orders with its selected delivery date, slot and status.

## 4. Delivery modes and preorder rules

### Express request — target within 4 hours
- Available for a same-day request only.
- Uses the `within-4-hours` slot identifier.
- Treat this as a request/target, not a guaranteed SLA. Operations must confirm stock, preparation readiness and local delivery capacity.
- Do not offer for products whose preparation lead time cannot be met.

### Same-day delivery
- Customer selects an available slot on the current day.
- Supported slot identifiers in the current build: `09:00-12:00`, `12:00-15:00`, `15:00-18:00`, `18:00-21:00`.
- Slots that have already started are rejected by the backend.
- A product's preparation lead time must finish before the selected slot starts.

### Scheduled delivery / preorder
- Customer selects a future date and one of the supported delivery slots.
- The order is marked as a preorder when the selected date is later than today.
- Use this for planned grocery orders and homemade foods/snacks that need advance preparation.
- Do not treat a future date as a promise until stock, seller preparation and slot capacity are confirmed.

### Capacity rule
The current build validates dates, slot identifiers and product preparation lead time, but it does **not** yet enforce a maximum number of orders per slot. Until slot-capacity control is implemented, operations must monitor the order queue and stop offering a slot manually when it is full.

## 5. Seller workflow

1. Seller applies and provides business/contact details and required food-related documents.
2. Admin reviews the seller, product type and applicable food-safety compliance before approval.
3. Approved seller creates food products using pack-based listings and integer stock counts.
4. Seller maintains availability and preparation lead time accurately. Out-of-stock products must be deactivated or stock set to zero promptly.
5. Seller receives paid order items assigned to them.
6. Seller picks and packs the order, then marks the item **Packed / Ready for pickup**.
7. Seller must not mark an item shipped or delivered. Delivery handoff is controlled by platform operations.

## 6. Platform admin and delivery workflow

1. Admin reviews seller applications and approves only suitable food sellers.
2. Admin reviews and approves product listings before they become visible to customers.
3. Admin monitors paid orders by delivery date, slot, PIN code and seller.
4. Admin checks that each seller has marked the relevant items ready.
5. Platform operations assigns its delivery person/runner and records the handoff as **Shipped / Handed to delivery**.
6. Customer confirms receipt, or a verified courier integration can confirm it in a future phase.
7. Once delivered, the system creates the seller payout record. Admin reviews and processes the payout.

**Initial delivery model:** Manual dispatch managed by JP's Best in Town. Rapido/Porter API integration is intentionally out of scope for the first release.

## 7. Commission and seller settlement

- Initial seller commission: **0%**.
- Seller commission defaults and existing seller rates are reset to zero by the catalogue reset migration.
- The existing order settlement flow creates a payout record after delivery; payout remains pending admin review until processed.
- Payment-gateway charges, delivery expenses, refunds and other operating costs are separate from seller commission and must be accounted for by the business.

## 8. Exceptions and customer support

- **Out of stock before payment:** Reject checkout and ask the customer to update the cart.
- **Payment not completed:** The unpaid order's stock reservation expires or is released when checkout is cancelled.
- **Payment captured but confirmation unclear:** Check the Razorpay payment and order status before asking the customer to pay again.
- **Seller cannot prepare in time:** Contact the customer and move to a later slot only with customer agreement; otherwise cancel/refund according to the approved policy.
- **Wrong, damaged or poor-quality food:** Capture order/item photos and seller details; admin decides replacement or refund under the published food-quality policy.
- **Delivery delay:** Notify the customer proactively and provide a revised ETA or slot.
- **Outside service area:** Do not accept the order. Explain that service is not yet available at that PIN code.

The business must publish clear cancellation, substitution, quality complaint and refund rules before launch. The old fashion return policy must not be reused for food items.

## 9. Launch controls and go-live checklist

- [ ] Confirm the exact initial serviceable PIN codes and map each to the actual delivery boundary.
- [ ] Add only approved PIN codes to `serviceable_pincodes`; configure the frontend/backend to call the backend serviceability check. Do not rely only on a frontend allow-list.
- [ ] Create a brand-new Supabase project and run only `supabase/000_FRESH_SUPABASE_SETUP_JP_BEST_IN_TOWN.sql` once. This creates a clean database; no legacy fashion catalogue or customer/order data is imported.
- [ ] Add only real, approved food products and pack sizes. Do not seed fake products or prices in production.
- [ ] Approve sellers and verify applicable FSSAI registration/licence and food-handling requirements before allowing homemade-food listings.
- [ ] Set delivery charges, minimum order value and order cut-off times.
- [ ] Insert delivery capacity rows into `delivery_slot_capacity` for each serviceable PIN/date/slot. The SQL provides atomic reserve/release functions; the backend must call them during checkout and cancellation before claiming slots are capacity-controlled.
- [ ] Test serviceable and unserviceable PIN codes, integer pack quantities, stock reservation, payment success/failure, express, same-day, preorder and preparation lead-time rejection.
- [ ] Train operations on seller-ready, admin handoff, delivery confirmation, delay communication and refunds.
- [ ] Test a complete low-value order in production before public launch.

## 10. Future phase — not part of the initial launch

- Rapido/Porter or another delivery-provider integration.
- Automated rider assignment and live tracking.
- Slot capacity and dynamic cutoff management.
- Inventory forecasting, substitutions and recurring grocery baskets.
- PIN-code-level delivery fees and minimum order values.

Build these only after the first service area has enough order volume and the manual workflow is proven.
