"""Canonical product validation — the authoritative business rules.

Frontend checks are a convenience; this module is what actually decides
whether a product may be created, and it is applied identically to the admin
form, seller form, admin CSV, seller CSV and the direct API.

The small ``check_*`` functions are also what the ``validate_product_pricing``
wrapper in ``product_fields`` calls, so edit flows enforce the very same
numbers as creation (there is exactly one implementation of each rule).
"""
from __future__ import annotations

from decimal import Decimal
from typing import Any
from urllib.parse import urlparse

from app.core.product_schema import (
    MAX_DESCRIPTION_LENGTH,
    MAX_DISPATCH_HOURS,
    MAX_IMAGE_URL_LENGTH,
    MAX_IMAGES_PER_PRODUCT,
    MAX_LONG_TEXT_LENGTH,
    MAX_SHIPPING_CHARGE,
    MAX_SHORT_TEXT_LENGTH,
    MAX_SLUG_LENGTH,
    MAX_STOCK_UNITS,
    MAX_TITLE_LENGTH,
    MAX_WEIGHT_KG,
    MONEY_MAX,
    ActorContext,
    CanonicalProduct,
    FieldError,
)

FORMULA_PREFIXES = ("=", "@")


# ---------------------------------------------------------------------------
# Reusable single rules
# ---------------------------------------------------------------------------


def check_pricing(mrp: Decimal | None, sale_price: Decimal | None) -> list[FieldError]:
    """mrp and sale_price must be positive, fit the column, and sale_price <= mrp."""
    errors: list[FieldError] = []
    for name, value in (("mrp", mrp), ("sale_price", sale_price)):
        if value is None:
            continue
        if value <= 0:
            errors.append(FieldError(name, f"{name} must be greater than 0", float(value)))
        elif value > MONEY_MAX:
            errors.append(FieldError(name, f"{name} cannot exceed {MONEY_MAX}", float(value)))
    if not errors and mrp is not None and sale_price is not None and sale_price > mrp:
        errors.append(FieldError("sale_price", f"sale_price (₹{sale_price}) cannot be higher than mrp (₹{mrp})", float(sale_price)))
    return errors


def _check_int_range(field: str, value: int | None, low: int, high: int, label: str | None = None) -> list[FieldError]:
    if value is None:
        return []
    label = label or field
    if value < low:
        return [FieldError(field, f"{label} cannot be negative" if low == 0 else f"{label} must be at least {low}", value)]
    if value > high:
        return [FieldError(field, f"{label} cannot exceed {high}", value)]
    return []


def check_shipping_charge(charge: Decimal | None) -> list[FieldError]:
    """Per-product delivery charge in INR: 0 ≤ charge ≤ MAX_SHIPPING_CHARGE."""
    if charge is None:
        return []
    if charge < 0:
        return [FieldError("shipping_charge", "shipping_charge cannot be negative", float(charge))]
    if charge > MAX_SHIPPING_CHARGE:
        return [FieldError("shipping_charge", f"shipping_charge cannot exceed {MAX_SHIPPING_CHARGE}", float(charge))]
    return []


def check_stock(field: str, value: int | None) -> list[FieldError]:
    return _check_int_range(field, value, 0, MAX_STOCK_UNITS)


def check_text(field: str, text: str | None, max_len: int) -> list[FieldError]:
    if not text:
        return []
    errors: list[FieldError] = []
    if len(text) > max_len:
        errors.append(FieldError(field, f"{field} is too long (max {max_len} characters)", f"{len(text)} characters"))
    if text.startswith(FORMULA_PREFIXES):
        errors.append(
            FieldError(field, f"{field} cannot start with '{text[0]}' (spreadsheet formula character)", text)
        )
    # SECURITY (defense-in-depth for the JSON-LD stored-XSS fix — see
    # frontend/src/components/StructuredData.tsx's toSafeJsonLd): none of
    # title/description/brand/country_of_origin/return_policy have any legitimate reason to contain angle brackets.
    # The real fix for that vulnerability is the safe serializer on the
    # rendering side (fixing the render site is what actually closes the
    # hole for data that already exists or reaches the DOM by any other
    # path), but rejecting raw markup at the one place all of these fields
    # funnel through — seller form, admin form, both CSV importers, and the
    # direct API — means a future rendering path that forgets to use the
    # safe serializer doesn't reopen the same class of bug from scratch.
    if "<" in text or ">" in text:
        errors.append(
            FieldError(field, f"{field} cannot contain '<' or '>' characters", text)
        )
    return errors


def check_image_urls(urls: list[str]) -> list[FieldError]:
    errors: list[FieldError] = []
    if len(urls) > MAX_IMAGES_PER_PRODUCT:
        errors.append(FieldError("image_urls", f"image_urls allows at most {MAX_IMAGES_PER_PRODUCT} images", len(urls)))
    for url in urls:
        problem = None
        if len(url) > MAX_IMAGE_URL_LENGTH:
            problem = f"is longer than {MAX_IMAGE_URL_LENGTH} characters"
        elif any(ch.isspace() for ch in url):
            problem = "must not contain spaces"
        else:
            try:
                parsed = urlparse(url)
                host = parsed.hostname
            except ValueError:
                parsed, host = None, None
            if parsed is None or parsed.scheme.lower() not in ("http", "https") or not host:
                problem = "must be a full http(s) URL (local file paths are not allowed)"
            elif parsed.username or parsed.password:
                problem = "must not contain credentials"
        if problem:
            errors.append(FieldError("image_urls", f"image URL '{url[:80]}' {problem}", url))
    return errors


# ---------------------------------------------------------------------------
# The full canonical validation
# ---------------------------------------------------------------------------


def validate_product(product: CanonicalProduct, actor: ActorContext, refs: Any | None = None) -> list[FieldError]:
    """Every business rule for a new product. ``refs`` adds the database-backed
    checks (category / collections exist and belong together);
    without it only the pure rules run."""
    errors: list[FieldError] = []

    # required
    if not product.title:
        errors.append(FieldError("title", "title is required"))
    if product.title and not product.slug:
        errors.append(FieldError("slug", "could not build a slug from the title — add letters or digits, or provide a slug", product.title))
    if not product.category_id:
        if not any(e.field in ("category", "category_id") for e in errors):
            errors.append(FieldError("category", "category is required"))
    if product.mrp is None:
        errors.append(FieldError("mrp", "mrp is required"))
    if product.sale_price is None:
        errors.append(FieldError("sale_price", "sale_price is required"))
    if product.stock_total is None:
        errors.append(FieldError("stock_total", "stock_total is required"))

    # text
    errors += check_text("title", product.title, MAX_TITLE_LENGTH)
    if len(product.slug) > MAX_SLUG_LENGTH:
        errors.append(FieldError("slug", f"slug is too long (max {MAX_SLUG_LENGTH} characters)", product.slug))
    errors += check_text("description", product.description, MAX_DESCRIPTION_LENGTH)
    errors += check_text("brand", product.brand, MAX_SHORT_TEXT_LENGTH)
    errors += check_text("country_of_origin", product.country_of_origin, MAX_SHORT_TEXT_LENGTH)
    errors += check_text("return_policy", product.return_policy, MAX_LONG_TEXT_LENGTH)

    # pricing — the single implementation
    errors += check_pricing(product.mrp, product.sale_price)

    # logistics
    errors += check_shipping_charge(product.shipping_charge)
    errors += _check_int_range("dispatch_hours", product.dispatch_hours, 0, MAX_DISPATCH_HOURS)
    if product.weight_kg <= 0:
        errors.append(FieldError("weight_kg", "weight_kg must be greater than 0", float(product.weight_kg)))
    elif product.weight_kg > MAX_WEIGHT_KG:
        errors.append(FieldError("weight_kg", f"weight_kg cannot exceed {MAX_WEIGHT_KG}", float(product.weight_kg)))

    # stock, images
    errors += _check_int_range("stock_total", product.stock_total, 0, MAX_STOCK_UNITS)
    errors += check_image_urls(product.image_urls)

    # admin-only capabilities
    if not actor.is_admin:
        if product.is_flash_deal:
            errors.append(FieldError("is_flash_deal", "is_flash_deal can only be set by an admin", True))
        if product.collection_ids:
            errors.append(FieldError("collection_ids", "collection_ids can only be set by an admin"))

    # database-backed references
    if refs is not None:
        errors += refs.check_references(product)

    return errors
