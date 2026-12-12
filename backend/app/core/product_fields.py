import re

from app.core.product_normalize import parse_decimal, parse_int, parse_list
from app.core.product_schema import FieldError, ProductInputError
from app.core.product_validation import (
    check_image_urls,
    check_pricing,
    check_shipping_charge,
    check_stock,
)
from app.core.supabase_client import get_supabase

# Related-table keys diffable alongside PRODUCT_TABLE_FIELDS by
# classify_and_diff below. Kept as a literal (rather than imported from
# app.core.product_changes) to avoid a circular import — product_changes
# already imports PRODUCT_TABLE_FIELDS from this module.
_DIFFABLE_RELATED_FIELDS = {"image_urls"}


def classify_and_diff(current: dict, proposed: dict) -> tuple[bool, dict]:
    """Server-side change classification: which fields in `proposed`
    actually differ from `current`, and whether that diff is narrow enough
    to auto-approve.

    Only real, editable product fields are considered — PRODUCT_TABLE_FIELDS
    (plain columns) and the related-table keys sellers may submit
    (image_urls). Anything else — approval_status,
    seller_id, stock_remaining, id, or any other key that isn't a genuine
    editable field — is silently ignored: it can never appear in the diff
    and never affects the auto-approve decision. (Blocking those keys from
    ever being *written* is a separate concern, enforced by the allowlists
    in admin_sellers.py / product_service.py — this function only decides
    what changed and whether that change is trivial.)

    The one auto-approvable shape is a diff of exactly {"sale_price"} where
    the new price is lower than the old one. Everything else — a price
    increase, a price decrease bundled with any other change, or any
    non-price change at all — requires review.

    Returns (auto_approvable, diff) where diff maps each changed field to
    {"old": ..., "new": ...}.
    """
    diff: dict = {}
    for key, new in proposed.items():
        if key not in PRODUCT_TABLE_FIELDS and key not in _DIFFABLE_RELATED_FIELDS:
            continue
        old = current.get(key)
        if old == new:
            continue
        diff[key] = {"old": old, "new": new}

    if set(diff.keys()) != {"sale_price"}:
        return False, diff

    old_price, new_price = diff["sale_price"]["old"], diff["sale_price"]["new"]
    try:
        auto = old_price is not None and new_price is not None and float(new_price) < float(old_price)
    except (TypeError, ValueError):
        auto = False
    return auto, diff


def validate_product_pricing(mrp, sale_price) -> None:
    """Shared across every place a product's price can be written: admin
    create/update, CSV import, and seller submission. None of those paths
    previously validated anything about mrp/sale_price at all — not
    positive, not sale_price <= mrp. A seller could submit a listing
    priced above its own MRP (or negative), and nothing caught it at
    submission OR at the admin approval step (which just flips a status
    flag with no re-validation) — the only real safety net was a human
    admin happening to notice a nonsensical price while reviewing.
    Raises HTTPException(400, ...) on anything invalid; callers should let
    it propagate so the caller (customer-facing or internal) gets a clear
    rejection instead of a product silently going live with garbage
    pricing that then renders as something like "-100% off" on the PDP,
    since discount_percent is a generated column derived from these two.
    """
    if mrp is None or sale_price is None:
        return  # nothing to check yet — e.g. a PATCH that touches neither field
    # Thin wrapper over the canonical rule in product_validation.check_pricing —
    # the same function the creation pipeline uses, so edits and creation can
    # never disagree. NaN / Infinity / non-numeric input is rejected as a 400
    # instead of crashing the comparison.
    parsed_mrp, e1 = parse_decimal(mrp, "mrp")
    parsed_sale, e2 = parse_decimal(sale_price, "sale_price")
    errors = [e for e in (e1, e2) if e] or check_pricing(parsed_mrp, parsed_sale)
    if errors:
        raise ProductInputError(errors)


def validate_product_shipping_charge(shipping_charge) -> None:
    """Edit-path delivery-charge rule (same limits as creation). None = not sent, nothing to check."""
    if shipping_charge is None:
        return
    value, err = parse_decimal(shipping_charge, "shipping_charge")
    errors = [err] if err else check_shipping_charge(value)
    if errors:
        raise ProductInputError(errors)


def validate_product_stock(stock_total, stock_remaining, current: dict | None = None) -> None:
    """Edit-path stock rules (same limits as creation): whole numbers, 0..max, and
    remaining can never exceed total (``current`` supplies whichever one the
    request leaves out)."""
    total, e1 = parse_int(stock_total, "stock_total")
    remaining, e2 = parse_int(stock_remaining, "stock_remaining")
    errors = [e for e in (e1, e2) if e]
    if not errors:
        errors += check_stock("stock_total", total) + check_stock("stock_remaining", remaining)
    if not errors:
        t = total if total is not None else (current or {}).get("stock_total")
        r = remaining if remaining is not None else (current or {}).get("stock_remaining")
        if t is not None and r is not None and r > t:
            errors.append(FieldError("stock_remaining", f"stock_remaining ({r}) cannot exceed stock_total ({t}) — raise the total stock too", r))
    if errors:
        raise ProductInputError(errors)


def validate_product_images(urls) -> None:
    """Edit-path image rules: identical to creation (http(s) only, no local paths, max count)."""
    if urls is None:
        return
    items, err = parse_list(list(urls), "image_urls", "|")
    errors = [err] if err else check_image_urls(items)
    if errors:
        raise ProductInputError(errors)


# Fields that live directly as columns on the `products` table and can be
# safely spread into a `.insert()` / `.update()` call against it.
#
# Deliberately excludes anything that actually lives in a *related* table —
# image_urls (-> product_images), collection_ids (-> collection_products).
# Those always need their own dedicated write path. Spreading them into a raw products insert/update fails at
# the DB level (no such column) — which is exactly what used to happen
# in the seller product-submission path before this constant existed.
PRODUCT_TABLE_FIELDS = {
    "title",
    "slug",
    "description",
    "category_id",
    "mrp",
    "sale_price",
    "stock_total",
    # NOTE: stock_remaining is deliberately NOT in this set. It's a live,
    # order-driven counter (decremented by reservations/orders, restored on
    # cancellation) — never something a seller edit or an approval payload
    # should be able to set directly. Admin stock corrections go through
    # admin.py's PATCH /products/{id}, which reads it from its own
    # ProductUpdate model rather than this allowlist.
    "dispatch_hours",
    "is_flash_deal",
    "flash_deal_ends_at",
    "brand",
    "unit_label",
    "pack_size",
    "country_of_origin",
    "weight_kg",
    "shipping_charge",
    "return_policy",
    "seller_name",
    "cod_available",
    "is_returnable",
}

# Keys that may appear in a seller's or admin's submitted payload but must
# be written to a related table instead of spread onto `products` directly.
RELATED_TABLE_FIELDS = {"image_urls", "collection_ids"}


def apply_image_urls(product_id: str, image_urls: list[str]) -> None:
    """Replace a product's images wholesale.

    Safe to do as a clean delete-and-reinsert: product_images rows are
    never referenced by id from anywhere else (cart_items and order line
    items only ever embed images via product_id in a SELECT, they don't
    hold a foreign key to a specific image row).
    """
    sb = get_supabase()
    sb.table("product_images").delete().eq("product_id", product_id).execute()
    if image_urls:
        sb.table("product_images").insert(
            [
                {"product_id": product_id, "url": url, "is_primary": i == 0, "sort_order": i}
                for i, url in enumerate(image_urls)
            ]
        ).execute()


def apply_collections(product_id: str, collection_ids: list[str]) -> None:
    """Replace which homepage rails (collections) a product appears on.

    Wipe-and-reinsert is safe here: collection_products rows carry no
    identity anything else references, they
    only ever get read back as a join.
    """
    sb = get_supabase()
    sb.table("collection_products").delete().eq("product_id", product_id).execute()
    if collection_ids:
        unique_ids = list(dict.fromkeys(collection_ids))
        sb.table("collection_products").insert(
            [{"collection_id": cid, "product_id": product_id, "sort_order": 0} for cid in unique_ids]
        ).execute()
