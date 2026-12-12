# JP's Best in Town — implementation notes

Brand
- JP's Best in Town
- Every Mom's Choice

## What changed

- Replaced the fashion storefront with a mobile-first local food storefront.
- Launch categories: Vegetables, Fruits, Groceries, Snacks, and Mom's Best.
- Product pricing uses whole-pack quantities. Each sellable pack size is a separate product listing/SKU (for example, Tomatoes 500 g and Tomatoes 1 kg), with its own price and stock. Cart quantity is always an integer; no fractional quantity or per-variant price is assumed.
- Added checkout delivery choices: Express request (target within 4 hours), same-day slot, and scheduled/preorder date + slot.
- Same-day slots that have already started are rejected by the backend. Product preparation lead time is also checked against the selected slot.
- Sellers can mark an item packed/ready for pickup. Only platform admins can mark it handed to delivery; customer/courier confirmation remains the delivery-completion step.
- Seller commission defaults and existing seller rates are set to 0%.
- Replaced the old brand mark and PWA identity.

## Database migration

Run `supabase/038_jps_best_in_town_food_marketplace.sql` once after migrations through `037_auth_identity_exists.sql`, then run `supabase/039_reset_catalog_for_jp_food_marketplace.sql` once.

Migration 038 establishes the food-commerce fields and initial food categories. Migration 039 then performs the requested one-time hard reset of the old catalogue: it deletes all legacy products and dependent catalogue data, clears carts and wishlists, and recreates the five food categories. Historical order lines remain readable through their saved product-title and price snapshots; their product/variant references are set to NULL.

Run both migrations once, in order. Do not rerun either migration after launch: migration 039 permanently deletes the current product catalogue.

## Required environment configuration

Set the same allow-list in both places:

Frontend `.env`:
```env
VITE_SERVICEABLE_PINCODES=YOUR_PIN_1,YOUR_PIN_2
```

Backend `.env`:
```env
SERVICEABLE_PINCODES=YOUR_PIN_1,YOUR_PIN_2
```

Use only the six-digit PIN codes that operations has approved for launch. If the list is empty, the location picker does not accept a PIN code and checkout is disabled by the backend.

Also configure the existing Supabase, Razorpay, API URL, email and CORS settings as appropriate for the new deployment. `VITE_SITE_URL` is optional; if omitted, the current host is used for canonical SEO URLs.

## Operational decisions still required before taking live orders

1. Confirm the exact launch PIN codes and local delivery boundaries.
2. Set slot capacity and order cut-off rules. This build stores the selected slot but does not yet cap orders per slot.
3. Decide the actual delivery fee and minimum order value. Do not assume free delivery from the current zero product-level delivery charge.
4. Confirm food-safety onboarding requirements (including FSSAI registration/licence where applicable) before approving homemade-food sellers.
5. Finalize the food quality, damaged-item, wrong-item and refund policy; the old fashion return policy is not suitable.
6. Configure the manual dispatch process. Rapido/Porter integration is intentionally not included in this phase.

The Express option is a customer request, not a guaranteed SLA. It is labelled as subject to stock and local delivery capacity.

## Verification

- Backend Python files compile successfully.
- Full backend tests could not be collected in this environment because the uploaded project dependencies (`supabase`, `slowapi`, and related packages) are not installed.
- Frontend production build could not run because `npm ci` could not download packages from the npm registry in this environment. Run `npm ci` and `npm run build` locally before deployment.
