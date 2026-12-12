"""Canonical product schema — the single definition of what a JP's Best in Town product
is at creation time, shared by all five creation paths:

    Admin form · Seller form · Admin CSV · Seller CSV · Direct JSON API

Everything that describes the product's shape lives here and nowhere else:

* ``CanonicalProduct`` — the internal representation every input is converted
  into before validation and DB writes. One row of ``products`` is one
  sellable pack size (price and stock are per product).
* ``COLUMNS`` — the ONE column specification. The CSV template, CSV
  documentation, CSV parser, header aliases and the "is this admin only?"
  rules are all derived from it, so Admin CSV and Seller CSV cannot drift.
* Limits and defaults.
* ``ActorContext`` — who is creating the product (authentication result),
  the only legitimate source of seller ownership.
* ``FieldError`` / ``ProductInputError`` — the shared error vocabulary.

Nothing in this module talks to the database.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Literal

from fastapi import HTTPException

from app.core.config import settings

# ---------------------------------------------------------------------------
# Limits and defaults (single source of truth)
# ---------------------------------------------------------------------------

MONEY_MAX = Decimal("99999999.99")  # products.mrp / sale_price are numeric(10,2)

MAX_STOCK_UNITS = 1_000_000          # per product; sanity bound, well under int4
MAX_DISPATCH_HOURS = 8760            # one year; sanity bound
MAX_WEIGHT_KG = Decimal("500")
MAX_SHIPPING_CHARGE = Decimal(str(settings.PRODUCT_MAX_SHIPPING_CHARGE))  # INR, per product
MAX_IMAGES_PER_PRODUCT = 12
MAX_IMAGE_URL_LENGTH = 2048

MAX_TITLE_LENGTH = 200
MAX_SLUG_LENGTH = 120
MAX_DESCRIPTION_LENGTH = 5000
MAX_SHORT_TEXT_LENGTH = 100          # brand, country_of_origin, unit_label, pack_size
MAX_LONG_TEXT_LENGTH = 1000          # return_policy

CSV_MAX_BYTES = settings.PRODUCT_CSV_MAX_BYTES
CSV_MAX_ROWS = settings.PRODUCT_CSV_MAX_ROWS

# Defaults applied identically by every path when a field is omitted.
DEFAULT_DISPATCH_HOURS = 0
DEFAULT_IS_RETURNABLE = False
DEFAULT_COD_AVAILABLE = True
DEFAULT_COUNTRY_OF_ORIGIN = "India"  # mirrors the products.country_of_origin column default
DEFAULT_WEIGHT_KG = Decimal("0.30")  # mirrors the products.weight_kg column default
DEFAULT_SHIPPING_CHARGE = Decimal("0")  # mirrors the products.shipping_charge column default
NO_RETURNS_POLICY_TEXT = "Contact support for food quality or incorrect-item concerns"  # stored for non-returnable products
PLATFORM_SELLER_NAME = "JP's Best in Town"  # mirrors the products.seller_name column default (admin-owned products)

# Naive datetimes (no UTC offset) in flash_deal_ends_at are read as this zone.
NAIVE_DATETIME_UTC_OFFSET_MINUTES = 5 * 60 + 30  # India Standard Time

# ---------------------------------------------------------------------------
# CSV column specification (the ONE official template)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class ColumnSpec:
    name: str                      # canonical CSV header AND canonical field key
    dtype: str                     # text | long text | decimal | integer | boolean | datetime
    required: bool
    description: str
    example: str
    default: str = "—"
    allowed: str = "—"
    admin_only: bool = False       # sellers must leave it blank
    aliases: tuple[str, ...] = ()  # legacy header/JSON names accepted on input; never emitted


COLUMNS: tuple[ColumnSpec, ...] = (
    ColumnSpec("title", "text", True, f"Product name, including the pack size if it differs (max {MAX_TITLE_LENGTH} characters).", "Tomatoes 500 g"),
    ColumnSpec("description", "long text", False, f"Product description (max {MAX_DESCRIPTION_LENGTH} characters).",
               "Fresh locally sourced tomatoes"),
    ColumnSpec("category", "text", True,
               "Existing category, by name or slug (case-insensitive). Ambiguous names are rejected — use the slug.",
               "Vegetables", aliases=("category_slug",)),
    ColumnSpec("brand", "text", False, f"Brand name (max {MAX_SHORT_TEXT_LENGTH} characters).", "Local farm"),
    ColumnSpec("unit_label", "text", False, "Selling unit for grocery pricing (kg, g, litre, ml, piece, pack, dozen, plate).", "kg", default="pack"),
    ColumnSpec("pack_size", "text", False, "Customer-facing pack quantity, e.g. 500 g, 1 kg, 6 pieces. Each pack size is its own product.", "500 g"),
    ColumnSpec("country_of_origin", "text", False, f"Country of origin (max {MAX_SHORT_TEXT_LENGTH} characters).",
               "India", default=DEFAULT_COUNTRY_OF_ORIGIN),
    ColumnSpec("slug", "text", False,
               "URL slug. Lower-cased and reduced to a-z, 0-9 and single hyphens. Must be unique across all products.",
               "tomatoes-500g", default="generated from title"),
    ColumnSpec("mrp", "decimal", True, f"Maximum retail price in INR. > 0, ≤ {MONEY_MAX}, at most 2 decimals.", "60"),
    ColumnSpec("sale_price", "decimal", True, "Selling price in INR for this pack. > 0 and ≤ mrp.", "45"),
    ColumnSpec("is_returnable", "boolean", False, "Whether this product accepts standard returns. Food is normally not returnable.", "false",
               default=str(DEFAULT_IS_RETURNABLE).lower(), allowed="true, false, yes, no, 1, 0 (any case)",
               aliases=("returnable",)),
    ColumnSpec("return_policy", "long text", False,
               "Optional note shown with the return policy. Replaced by a fixed 'no returns' message when "
               "is_returnable is false.", "Contact support for quality concerns"),
    ColumnSpec("cod_available", "boolean", False, "Whether cash on delivery is offered.", "true",
               default=str(DEFAULT_COD_AVAILABLE).lower(), allowed="true, false, yes, no, 1, 0 (any case)"),
    ColumnSpec("weight_kg", "decimal", False, f"Shipping weight in kg. > 0 and ≤ {MAX_WEIGHT_KG}.", "0.5",
               default=str(DEFAULT_WEIGHT_KG)),
    ColumnSpec("shipping_charge", "decimal", False,
               f"Delivery charge in INR for this product. An order pays the highest charge among its products, once. "
               f"0 ≤ value ≤ {MAX_SHIPPING_CHARGE}, at most 2 decimals.", "25",
               default=str(DEFAULT_SHIPPING_CHARGE)),
    ColumnSpec("dispatch_hours", "integer", False, f"Hours to dispatch. 0 ≤ value ≤ {MAX_DISPATCH_HOURS}.", "24",
               default=str(DEFAULT_DISPATCH_HOURS)),
    ColumnSpec("stock_total", "integer", True, f"Packs in stock for this product. 0 ≤ value ≤ {MAX_STOCK_UNITS}.", "50"),
    ColumnSpec("image_urls", "list", False,
               f"Public http(s) image URLs separated by |. The first is the primary image (max "
               f"{MAX_IMAGES_PER_PRODUCT}). Local file paths are rejected.",
               "https://example.com/img1.jpg|https://example.com/img2.jpg", aliases=("image_url",)),
    ColumnSpec("is_flash_deal", "boolean", False, "Show in flash deals. ADMIN ONLY — sellers must leave blank/false.",
               "false", default="false", allowed="true, false, yes, no, 1, 0 (any case)", admin_only=True),
    ColumnSpec("flash_deal_ends_at", "datetime", False,
               "ISO 8601 end time of the flash deal (e.g. 2026-12-31T23:59:00+05:30). A value with no UTC offset "
               "is read as India Standard Time. Ignored unless is_flash_deal is true. ADMIN ONLY.",
               "", admin_only=True),
)

CSV_HEADERS: tuple[str, ...] = tuple(c.name for c in COLUMNS)
COLUMN_BY_NAME: dict[str, ColumnSpec] = {c.name: c for c in COLUMNS}
REQUIRED_CSV_HEADERS: tuple[str, ...] = tuple(c.name for c in COLUMNS if c.required)

# Extra JSON-only keys the canonical mapping understands (never CSV columns).
JSON_ONLY_FIELDS = ("category_id", "collection_ids")
# Ownership keys: never accepted from any client. Stripped from JSON, rejected in CSV headers.
OWNERSHIP_FIELDS = ("seller_id", "seller_name")

# ---------------------------------------------------------------------------
# Canonical model
# ---------------------------------------------------------------------------


@dataclass
class CanonicalProduct:
    # identity
    title: str = ""
    slug: str = ""
    description: str | None = None
    category_id: str | None = None
    brand: str | None = None
    unit_label: str = "pack"
    pack_size: str | None = None
    country_of_origin: str = DEFAULT_COUNTRY_OF_ORIGIN
    # pricing (per pack)
    mrp: Decimal | None = None
    sale_price: Decimal | None = None
    # logistics
    weight_kg: Decimal = DEFAULT_WEIGHT_KG
    shipping_charge: Decimal = DEFAULT_SHIPPING_CHARGE
    dispatch_hours: int = DEFAULT_DISPATCH_HOURS
    cod_available: bool = DEFAULT_COD_AVAILABLE
    # returns
    is_returnable: bool = DEFAULT_IS_RETURNABLE
    return_policy: str | None = None
    # stock + images
    stock_total: int | None = None
    image_urls: list[str] = field(default_factory=list)
    # flash deal (ADMIN ONLY)
    is_flash_deal: bool = False
    flash_deal_ends_at: str | None = None  # UTC ISO 8601
    # admin-only placement on homepage rails
    collection_ids: list[str] = field(default_factory=list)

    def comparable(self) -> dict[str, Any]:
        """Stable, JSON-friendly view used by tests and by the change-request record."""
        return {
            "title": self.title,
            "slug": self.slug,
            "description": self.description,
            "category_id": self.category_id,
            "brand": self.brand,
            "unit_label": self.unit_label,
            "pack_size": self.pack_size,
            "country_of_origin": self.country_of_origin,
            "mrp": float(self.mrp) if self.mrp is not None else None,
            "sale_price": float(self.sale_price) if self.sale_price is not None else None,
            "weight_kg": float(self.weight_kg),
            "shipping_charge": float(self.shipping_charge),
            "dispatch_hours": self.dispatch_hours,
            "cod_available": self.cod_available,
            "is_returnable": self.is_returnable,
            "return_policy": self.return_policy,
            "stock_total": self.stock_total,
            "image_urls": list(self.image_urls),
            "is_flash_deal": self.is_flash_deal,
            "flash_deal_ends_at": self.flash_deal_ends_at,
            "collection_ids": list(self.collection_ids),
        }


# ---------------------------------------------------------------------------
# Actor context (authentication/authorization result — the only ownership source)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class ActorContext:
    role: Literal["admin", "seller"]
    user_id: str | None = None
    seller_id: str | None = None
    seller_name: str | None = None

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"

    @property
    def is_seller(self) -> bool:
        return self.role == "seller"

    @classmethod
    def admin(cls, user_id: str | None = None) -> "ActorContext":
        return cls(role="admin", user_id=user_id)

    @classmethod
    def seller(cls, seller_row: dict) -> "ActorContext":
        """Built from the row `require_seller` already loaded for the authenticated user."""
        if not seller_row or not seller_row.get("id"):
            raise ValueError("A seller actor needs the authenticated seller row")
        name = (seller_row.get("display_name") or seller_row.get("business_name") or "").strip() or None
        return cls(role="seller", user_id=seller_row.get("user_id"), seller_id=seller_row["id"], seller_name=name)


# ---------------------------------------------------------------------------
# Errors
# ---------------------------------------------------------------------------


@dataclass
class FieldError:
    field: str
    message: str
    value: Any = None

    def as_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {"field": self.field, "message": self.message}
        if self.value is not None:
            # NaN/Infinity are valid Python floats but not valid JSON under
            # the strict encoder Starlette's JSONResponse uses (allow_nan=
            # False). Stringify those (and anything else that isn't a plain
            # JSON-safe scalar) so the response stays a clean 400.
            is_non_finite_float = isinstance(self.value, float) and not math.isfinite(self.value)
            if isinstance(self.value, (int, float, bool)) and not is_non_finite_float:
                d["value"] = self.value
            else:
                d["value"] = str(self.value)[:200]
        return d


class ProductInputError(HTTPException):
    """Raised when product input fails canonical validation. Behaves like the
    400s the routers already raised (``detail`` is one human-readable string,
    which is what every frontend already displays) and additionally carries
    the structured per-field errors, which main.py's handler returns too."""

    def __init__(self, errors: list[FieldError], status_code: int = 400):
        self.errors = errors
        super().__init__(status_code=status_code, detail="; ".join(e.message for e in errors) or "Invalid product")
