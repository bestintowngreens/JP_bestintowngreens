"""The single allow-list of `products` columns a public (unauthenticated)
response may return, plus the allow-list for its product_images embed.

Why this exists: every public product read (list, search, PDP, and the
collection-rail endpoint in collections.py) used `select("*", ...)`. That
returns every column on the row, including ones that were never meant to
leave the backend:

    seller_id            -- kept (see note below) — NOT dropped
    approval_status       -- always 'approved' for a publicly-visible row
                             (see product_visibility.py) — no informational
                             value, but names an internal workflow state
    admin_notes            -- an admin's private notes on a listing
    submitted_by_seller     -- moderation-workflow bookkeeping
    submitted_at             -- moderation-workflow bookkeeping
    version                   -- optimistic-concurrency counter
    deleted_at                 -- soft-delete bookkeeping
    search_vector                -- internal tsvector, not meaningful JSON
    category_id                    -- redundant: the categories(...) embed
                                       already carries slug/name
    created_at / updated_at          -- not used by anything customer-facing
                                        and not needed for .order() (Postgres
                                        can ORDER BY a column that isn't in
                                        the SELECT list)

`seller_id` looks like it belongs on that list too — it's how ownership is
tracked — but it is NOT excluded: the cart and checkout group items by seller.
This is exactly why this is a maintained allow-list instead of a "looks
internal, strip it" heuristic — see PRODUCT_TABLE_FIELDS in product_fields.py
for the equivalent write-side list this was cross-checked against, and keep
the two in sync by hand when either changes.

Whenever a new column is added to `products`, it is invisible to the
public API by default until someone deliberately adds it below — the
inverse of the previous "*" behaviour, on purpose.
"""

# Plain scalar columns on `products` that are safe to return to anyone.
PUBLIC_PRODUCT_COLUMNS = (
    "id, title, slug, description, brand, unit_label, pack_size, mrp, sale_price, "
    "stock_total, stock_remaining, rating, rating_count, "
    "is_flash_deal, flash_deal_ends_at, dispatch_hours, sku, "
    "country_of_origin, weight_kg, "
    "return_policy, seller_name, cod_available, is_returnable, "
    "seller_id, discount_percent, shipping_charge"
)

# product_images: url + is_primary cover every card/grid; sort_order is
# only needed once we're rendering a full gallery (the PDP).
PUBLIC_IMAGE_COLUMNS_LIST = "url, is_primary"
PUBLIC_IMAGE_COLUMNS_DETAIL = "url, sort_order, is_primary"



def public_product_select(category_embed: str) -> str:
    """Builds the full select() string for list/search: the public product
    columns plus the product_images and category embeds."""
    return f"{PUBLIC_PRODUCT_COLUMNS}, product_images({PUBLIC_IMAGE_COLUMNS_LIST}), {category_embed}"
