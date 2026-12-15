# DailyGrabs Admin Blueprint: audit against the code

Each claim was checked against the project files and the database schema.
Status: EXISTS, PARTIAL, MISSING, or CONFLICT (needs your decision).

| # | Blueprint claim | Status | Evidence |
|---|---|---|---|
| 1 | One shared stock balance per product | EXISTS | `products.stock_remaining`, decremented by `reserve_stock_batch` (fresh setup SQL, `reserve_stock_batch`), called at order creation (`backend/app/routers/orders.py` ~L250-251). |
| 2 | Stock movement history, wastage, stock adjustments log | MISSING | No movement table in the schema. Only `stock_remaining` is changed, so there is no history. |
| 3 | Price history (old and new values, who, when) | MISSING, FIXED | No table existed. `backend/app/routers/products.py` ~L314-333 refers to `031_price_history.sql`, which is not in the project. Added `supabase/product_price_history_migration.sql`, tested below. |
| 4 | Order keeps the price it was sold at | EXISTS | `order_items.price_snapshot`, `title_snapshot`, `pack_size_snapshot`, `unit_label_snapshot` (fresh setup SQL, `order_items`). |
| 5 | Combo keeps its contents when ordered | NOT YET | Combos cannot be ordered yet. This must be added when the combo cart line is built. |
| 6 | Money stored as decimal | EXISTS in the database | `numeric(10,2)` on `mrp`, `sale_price`, `subtotal`. |
| 7 | Money calculated without floats | PARTIAL | Order totals use `float(...)` and then `round(..., 2)` (`orders.py` L146, L357-379). Low risk at these amounts. Not changed, because the blueprint itself says not to change payments. |
| 8 | Market price field and markup | FOUNDATION ADDED | Decided: market price plus one default markup, changeable per product. Default set to 42% (you named 35, 42 and 49). Added `supabase/pricing_markup_migration.sql`: `market_price`, `markup_pct`, `pricing_settings`, and `suggested_sale_price()` in whole rupees. Tested on Postgres 16. `sale_price` is not changed. Still to build: product form fields, approval step, backend price path. |
| 9 | Market price changes need approval | MISSING | Price changes apply immediately. No pending-price table exists. |
| 10 | Combo templates reused across combos | PARTIAL | "Start from a previous combo" copies a combo (`AdminCombos.tsx`, `applyTemplate`). Editing one combo does not change another, but there is no separate template record. |
| 11 | Combo price split exactly to the rupee | PARTIAL | The split is in grams (`splitToBudget`, `TOLERANCE_RS = 10`). No rupee allocation is stored, and the server does not check it. |
| 12 | Complimentary items are free to the customer | EXISTS | `combo_items.is_free`, shown as "Free" on the storefront (`combos.py` `_public_view`). |
| 13 | Unit rules: pieces and bunches cannot be used in gram combos | EXISTS | `_pack_kg` reads only g and kg. Other units show "(no weight)" in the picker. |
| 14 | Combos consume the stock of their products | DECIDED: NO | You chose pre-orders only. Combos do not reduce stock. Blueprint 8.1 is not followed. |
| 15 | Staff roles (procurement, catalogue, combo, operations, viewer) | DECIDED: LATER | `require_admin` (`backend/app/core/roles.py` L6) allows one admin role only. |
| 16 | Activity log of changes | MISSING | No audit or activity table. Price history (row 3) is the only audit now. |
| 17 | Procurement cost and combo profit | MISSING | No cost field on products. Your earlier decision was to show purchase cost; the later decision dropped profit from the combo view. Needs confirming. |
| 18 | Bulk price preview before applying | EXISTS | Price upload has a dry run (`AdminProducts.tsx`, `priceResult.dry_run`). |
| 19 | Quick Add for several products at once | MISSING | Not built. |

## Tested
`product_price_history_migration.sql` ran on a local Postgres 16 with a minimal `products` table:
- A stock-only update (`stock_total`) writes no history row. Correct.
- A selling-price update writes one row: old 22.00, new 24.00, MRP unchanged. Correct.
- An update to MRP and selling price together, with `app.actor` set, writes one row and records the actor. Correct.

The actor is recorded only when the backend sets `app.actor` before an update. The backend does not do this yet, so `changed_by` is empty for now.

## Recommended order of work
1. Price history: migration done and tested. Next, the backend sets `app.actor` on price updates.
2. Markup model: migration done and tested. Next, the product form (market price, markup, suggested price) and an approval step that applies the suggested price.
3. Stock movement history (row 2).
4. Activity log (row 16). Staff roles (row 15) when you hire.
5. Combo snapshot, once the combo cart line exists (row 5).
