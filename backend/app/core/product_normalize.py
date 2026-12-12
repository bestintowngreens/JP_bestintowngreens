"""Canonical field mapping + normalization.

Every external input — a JSON body from either product form, a JSON body from
the direct API, or one row of a CSV (admin or seller) — is a ``Mapping`` of
loosely-typed values. This module turns it into the one ``CanonicalProduct``
representation:

    raw input ──map_fields──▶ canonical keys ──normalize──▶ CanonicalProduct

* ``map_fields`` renames legacy names to canonical ones (``category_slug`` →
  ``category``, ``returnable`` → ``is_returnable`` …), strips ownership keys
  no client may set, and detects conflicting duplicates.
* ``normalize`` parses each value with the ONE parser for its type (booleans,
  money, integers, datetimes, lists, images, text) and applies the
  canonical defaults and cross-field normalizations (return-policy handling,
  flash-deal handling, slug generation).

Parsing problems ("abc" is not a number) are reported here; business rules
(price ranges, weights, …) live in ``product_validation``.
"""
from __future__ import annotations

import math
import re
import unicodedata
import uuid
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any, Iterable, Mapping

from app.core.product_schema import (
    COLUMNS,
    JSON_ONLY_FIELDS,
    NAIVE_DATETIME_UTC_OFFSET_MINUTES,
    NO_RETURNS_POLICY_TEXT,
    OWNERSHIP_FIELDS,
    CanonicalProduct,
    DEFAULT_COD_AVAILABLE,
    DEFAULT_COUNTRY_OF_ORIGIN,
    DEFAULT_DISPATCH_HOURS,
    DEFAULT_IS_RETURNABLE,
    DEFAULT_SHIPPING_CHARGE,
    DEFAULT_WEIGHT_KG,
    FieldError,
)

# ---------------------------------------------------------------------------
# Header / key mapping
# ---------------------------------------------------------------------------

# alias -> canonical key. Built from the one column spec, plus the JSON-only spellings.
ALIASES: dict[str, str] = {alias: col.name for col in COLUMNS for alias in col.aliases}

KNOWN_KEYS: frozenset[str] = frozenset({c.name for c in COLUMNS} | set(JSON_ONLY_FIELDS))
CSV_KEYS: frozenset[str] = frozenset(c.name for c in COLUMNS)


def slugify(s: str) -> str:
    """The one slug rule for products and categories."""
    s = s.strip().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s)
    return s.strip("-")


def canonical_key(name: Any) -> str:
    """'  Sale Price ' / 'SALE-PRICE' -> 'sale_price', then legacy alias -> canonical name."""
    key = re.sub(r"[\s\-]+", "_", str(name).replace("\ufeff", "").strip().lower())
    return ALIASES.get(key, key)


def map_fields(raw: Mapping[str, Any]) -> tuple[dict[str, Any], list[FieldError]]:
    """Rename every recognised key to its canonical name.

    * Ownership keys (``seller_id`` / ``seller_name``) are dropped: ownership
      comes from the authenticated ``ActorContext``, never from the payload.
    * Unknown keys are ignored (the JSON forms have always sent extra keys).
      The CSV layer rejects unknown *headers* before rows ever reach here.
    * If a legacy alias and its canonical name are both present with
      different non-blank values the input is ambiguous -> error.
    """
    mapped: dict[str, Any] = {}
    errors: list[FieldError] = []
    for original_key, value in raw.items():
        key = canonical_key(original_key)
        if key in OWNERSHIP_FIELDS or key not in KNOWN_KEYS:
            continue
        if key in mapped and not is_blank(mapped[key]) and not is_blank(value) and mapped[key] != value:
            errors.append(FieldError(key, f"'{original_key}' conflicts with another column/field mapped to '{key}'"))
            continue
        if key not in mapped or is_blank(mapped[key]):
            mapped[key] = value
    return mapped, errors


# ---------------------------------------------------------------------------
# Scalar parsers (the only ones in the codebase for product data)
# ---------------------------------------------------------------------------

_DECIMAL_RE = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)$")
_INT_RE = re.compile(r"^[+-]?\d+(\.0+)?$")
_NON_FINITE = {"nan", "inf", "+inf", "-inf", "infinity", "+infinity", "-infinity"}
_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_TRUE = {"true", "yes", "1"}
_FALSE = {"false", "no", "0"}
BOOLEAN_HELP = "must be true or false (also accepted: yes, no, 1, 0 — any letter case)"


def is_blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and value.strip() == "")


def comparison_key(value: str | None) -> str:
    """Identity used to detect duplicates: NFKC, case-folded, whitespace-collapsed."""
    if not value:
        return ""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", value)).strip().casefold()


def parse_decimal(value: Any, field: str, *, places: int = 2) -> tuple[Decimal | None, FieldError | None]:
    if is_blank(value):
        return None, None
    if isinstance(value, bool):
        return None, FieldError(field, f"{field} must be a number", value)
    try:
        if isinstance(value, Decimal):
            number = value
        elif isinstance(value, float):
            if not math.isfinite(value):
                return None, FieldError(field, f"{field} must be a finite number (NaN and Infinity are not allowed)", value)
            number = Decimal(repr(value))
        elif isinstance(value, int):
            number = Decimal(value)
        elif isinstance(value, str):
            text = value.strip()
            if text.lower() in _NON_FINITE:
                return None, FieldError(field, f"{field} must be a finite number (NaN and Infinity are not allowed)", value)
            if len(text) > 32 or not _DECIMAL_RE.match(text):
                return None, FieldError(
                    field, f"{field} must be a plain number like 1499 or 1499.50 (no currency symbols, commas or exponents)", value
                )
            number = Decimal(text)
        else:
            return None, FieldError(field, f"{field} must be a number", value)
    except (InvalidOperation, ValueError):
        return None, FieldError(field, f"{field} is not a valid number", value)
    if not number.is_finite():
        return None, FieldError(field, f"{field} must be a finite number (NaN and Infinity are not allowed)", value)
    try:
        return number.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP), None
    except InvalidOperation:
        # A finite float like 1e308 sails past the math.isfinite() check above
        # (it genuinely isn't infinite) but is far too large for quantize()'s
        # default 28-digit context precision, which raises InvalidOperation
        # instead of returning a value — this used to crash the request with
        # an unhandled 500 instead of a clean validation error.
        return None, FieldError(field, f"{field} is too large", value)


def parse_int(value: Any, field: str) -> tuple[int | None, FieldError | None]:
    if is_blank(value):
        return None, None
    if isinstance(value, bool):
        return None, FieldError(field, f"{field} must be a whole number", value)
    if isinstance(value, int):
        return value, None
    if isinstance(value, float):
        if math.isfinite(value) and value.is_integer():
            return int(value), None
        return None, FieldError(field, f"{field} must be a whole number", value)
    if isinstance(value, str):
        text = value.strip()
        if len(text) <= 12 and _INT_RE.match(text):
            return int(Decimal(text)), None
        return None, FieldError(field, f"{field} must be a whole number", value)
    return None, FieldError(field, f"{field} must be a whole number", value)


def parse_bool(value: Any, field: str) -> tuple[bool | None, FieldError | None]:
    if is_blank(value):
        return None, None
    if isinstance(value, bool):
        return value, None
    if isinstance(value, int) and value in (0, 1):
        return bool(value), None
    if isinstance(value, str):
        text = value.strip().lower()
        if text in _TRUE:
            return True, None
        if text in _FALSE:
            return False, None
    return None, FieldError(field, f"{field} {BOOLEAN_HELP}", value)


def parse_datetime(value: Any, field: str) -> tuple[str | None, FieldError | None]:
    """-> UTC ISO-8601 string. Values without an offset are read as India Standard Time."""
    if is_blank(value):
        return None, None
    try:
        if isinstance(value, datetime):
            dt = value
        elif isinstance(value, str):
            text = value.strip()
            if text.endswith(("Z", "z")):
                text = text[:-1] + "+00:00"
            dt = datetime.fromisoformat(text)
        else:
            raise ValueError
    except ValueError:
        return None, FieldError(field, f"{field} must be an ISO 8601 date-time like 2026-12-31T23:59:00+05:30", value)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone(timedelta(minutes=NAIVE_DATETIME_UTC_OFFSET_MINUTES)))
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), None


def _as_text(value: Any, field: str) -> tuple[str | None, FieldError | None]:
    if is_blank(value):
        return None, None
    if isinstance(value, bool) or not isinstance(value, (str, int, float, Decimal)):
        return None, FieldError(field, f"{field} must be text", value)
    text = unicodedata.normalize("NFC", str(value))
    if _CONTROL_CHARS.search(text):
        return None, FieldError(field, f"{field} contains control characters", value)
    return text, None


def parse_line(value: Any, field: str) -> tuple[str | None, FieldError | None]:
    """Single-line text: trimmed, inner whitespace (incl. newlines/tabs) collapsed."""
    text, err = _as_text(value, field)
    if err or text is None:
        return None, err
    text = re.sub(r"\s+", " ", text).strip()
    return (text or None), None


def parse_multiline(value: Any, field: str) -> tuple[str | None, FieldError | None]:
    text, err = _as_text(value, field)
    if err or text is None:
        return None, err
    text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    return (text or None), None


def parse_list(value: Any, field: str, sep: str) -> tuple[list[str], FieldError | None]:
    if is_blank(value):
        return [], None
    if isinstance(value, str):
        parts: Iterable[Any] = value.split(sep)
    elif isinstance(value, (list, tuple)):
        parts = value
    else:
        return [], FieldError(field, f"{field} must be a list", value)
    out: list[str] = []
    for part in parts:
        if isinstance(part, str):
            part = part.strip()
        if is_blank(part):
            continue
        if not isinstance(part, str):
            return [], FieldError(field, f"{field} must contain only text values", value)
        out.append(part)
    return out, None


def parse_uuid_list(value: Any, field: str) -> tuple[list[str], list[FieldError]]:
    items, err = parse_list(value, field, ",")
    if err:
        return [], [err]
    ids: list[str] = []
    errors: list[FieldError] = []
    for item in items:
        try:
            normalized = str(uuid.UUID(item))
        except ValueError:
            errors.append(FieldError(field, f"{field}: '{item}' is not a valid id", item))
            continue
        if normalized not in ids:
            ids.append(normalized)
    return ids, errors


def dedupe_keep_order(items: Iterable[str]) -> list[str]:
    return list(dict.fromkeys(items))


# ---------------------------------------------------------------------------
# normalize(): mapped keys -> CanonicalProduct
# ---------------------------------------------------------------------------


def normalize(mapped: Mapping[str, Any], refs: Any | None = None) -> tuple[CanonicalProduct, list[FieldError]]:
    """Convert canonical-keyed raw values into a ``CanonicalProduct``.

    ``refs`` (a ``product_pipeline.ReferenceData``) is only needed to turn a
    category *name/slug* into an id; without it those
    references must already be ids. Always returns a product (best effort)
    plus every parsing error found, so callers can report all problems at once.
    """
    errors: list[FieldError] = []
    p = CanonicalProduct()

    def take(parser, key, **kw):
        value, err = parser(mapped.get(key), key, **kw)
        if err:
            errors.append(err)
        return value

    p.title = take(parse_line, "title") or ""
    p.description = take(parse_multiline, "description")
    p.brand = take(parse_line, "brand")
    p.unit_label = take(parse_line, "unit_label") or "pack"
    p.pack_size = take(parse_line, "pack_size")
    p.country_of_origin = take(parse_line, "country_of_origin") or DEFAULT_COUNTRY_OF_ORIGIN

    # slug: explicit slug wins, otherwise derived from the title — same rule everywhere
    slug_source = take(parse_line, "slug") or p.title
    p.slug = slugify(slug_source) if slug_source else ""

    # money (per pack)
    p.mrp = take(parse_decimal, "mrp")
    p.sale_price = take(parse_decimal, "sale_price")

    weight = take(parse_decimal, "weight_kg", places=3)
    p.weight_kg = weight if weight is not None else DEFAULT_WEIGHT_KG

    shipping = take(parse_decimal, "shipping_charge")
    p.shipping_charge = shipping if shipping is not None else DEFAULT_SHIPPING_CHARGE

    dispatch = take(parse_int, "dispatch_hours")
    p.dispatch_hours = dispatch if dispatch is not None else DEFAULT_DISPATCH_HOURS
    cod = take(parse_bool, "cod_available")
    p.cod_available = cod if cod is not None else DEFAULT_COD_AVAILABLE

    # returns — one rule for every path
    returnable = take(parse_bool, "is_returnable")
    p.is_returnable = returnable if returnable is not None else DEFAULT_IS_RETURNABLE
    policy = take(parse_multiline, "return_policy")
    p.return_policy = policy if p.is_returnable else NO_RETURNS_POLICY_TEXT

    # flash deal
    flash = take(parse_bool, "is_flash_deal")
    p.is_flash_deal = bool(flash)
    ends_at = take(parse_datetime, "flash_deal_ends_at")
    # ignored unless it's a flash deal — exactly what the admin form already does
    p.flash_deal_ends_at = ends_at if p.is_flash_deal else None

    # images
    urls, err = parse_list(mapped.get("image_urls"), "image_urls", "|")
    if err:
        errors.append(err)
    p.image_urls = dedupe_keep_order(urls)

    # stock (packs of this product)
    p.stock_total = take(parse_int, "stock_total")

    # category
    category_id = None
    raw_category_id = mapped.get("category_id")
    if not is_blank(raw_category_id):
        try:
            category_id = str(uuid.UUID(str(raw_category_id).strip()))
        except ValueError:
            errors.append(FieldError("category_id", "category_id is not a valid id", raw_category_id))
    category_ref = take(parse_line, "category")
    if category_ref:
        if refs is None:
            errors.append(FieldError("category", "category names can only be resolved with reference data", category_ref))
        else:
            row, message = refs.resolve_category(category_ref)
            if message:
                errors.append(FieldError("category", message, category_ref))
            elif category_id and category_id != row["id"]:
                errors.append(FieldError("category", "category and category_id refer to different categories", category_ref))
            else:
                category_id = row["id"]
    p.category_id = category_id

    # admin-only placement
    collection_ids, cerrs = parse_uuid_list(mapped.get("collection_ids"), "collection_ids")
    errors.extend(cerrs)
    p.collection_ids = collection_ids

    return p, errors
