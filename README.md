# JP's Best in Town

**Every Mom's Choice**

A local-first food and grocery marketplace built on React + TypeScript, FastAPI and Supabase.

## Launch categories

- Vegetables
- Fruits
- Groceries
- Snacks
- Mom's Best — homemade foods and snacks

## Main workflows

- Customer accounts, product discovery, cart, checkout and order history
- Integer pack quantities with product selling units and pack labels
- PIN-code allow-list for the initial service area
- Express delivery request, same-day slots and scheduled/preorder slots
- Seller preparation: sellers mark items packed and ready for pickup
- Platform dispatch: admin marks items handed to delivery
- 0% seller commission for the initial pilot

## Setup

1. Install frontend dependencies in `frontend`: `npm ci`.
2. Install backend dependencies using `backend/requirements.txt`.
3. Copy the `.env.example` files to `.env` in `frontend` and `backend`.
4. Configure Supabase, Razorpay, email, API and CORS settings.
5. Put the same approved comma-separated PIN-code allow-list in:
   - `frontend/.env`: `VITE_SERVICEABLE_PINCODES`
   - `backend/.env`: `SERVICEABLE_PINCODES`
6. Apply the existing Supabase migrations in order, then run migrations `038_jps_best_in_town_food_marketplace.sql` and `039_reset_catalog_for_jp_food_marketplace.sql` once, in that order. Migration 039 permanently deletes the legacy product catalogue while retaining historical order snapshots.
7. Run the frontend with `npm run dev` and the backend using the existing FastAPI entry point.
8. Before deployment, run `npm run build` and the backend pytest suite.

## Important launch notes

Read `JP_BEST_IN_TOWN_SETUP.md` and `JP_BEST_IN_TOWN_WORKFLOW.md` before applying migrations or taking live orders. It explains the one-time catalogue reset, PIN-code setup, delivery workflow and outstanding operational decisions.

Do not deploy until the food quality/refund policy, service area, delivery pricing, slot capacity and applicable food-business compliance requirements have been confirmed.
