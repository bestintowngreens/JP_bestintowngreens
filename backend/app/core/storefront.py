"""Shared read helpers for the storefront's category and home endpoints.

Every endpoint that lists "what can a customer buy right now" goes through
``fetch_sellable_products`` so the rule is defined once:

* public visibility (active, approved, not deleted — product_visibility.py)
* in stock (``stock_remaining > 0``)

Ordering is the storefront's default: bestsellers first, then newest. Rows
come back ordered, so callers can slice per category without re-sorting.

Internal columns (``category_id``, ``created_at``) are fetched for grouping
and stripped by ``product_card`` before anything is returned.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from app.core.product_public_fields import PUBLIC_IMAGE_COLUMNS_LIST, PUBLIC_PRODUCT_COLUMNS
from app.core.product_visibility import apply_public_visibility
from app.core.supabase_client import get_supabase

CATEGORY_COLUMNS = "id, name, slug, image_url, tagline, accent_color, sort_order"
RAIL_SIZE = 12
BESTSELLER_SIZE = 12

_INTERNAL_PRODUCT_KEYS = ("category_id", "created_at")


def fetch_active_categories(sb: Any | None = None) -> list[dict]:
    """Active categories in display order. Includes ``show_on_home`` so the
    caller can decide which ones get a rail; callers project it away."""
    sb = sb or get_supabase()
    res = (
        sb.table("categories")
        .select(f"{CATEGORY_COLUMNS}, show_on_home")
        .eq("is_active", True)
        .order("sort_order")
        .execute()
    )
    return res.data or []


def fetch_sellable_products(columns: str, sb: Any | None = None) -> list[dict]:
    """Every product a customer can buy right now, bestsellers first, then newest."""
    sb = sb or get_supabase()
    q = apply_public_visibility(sb.table("products").select(columns)).gt("stock_remaining", 0)
    res = q.order("is_bestseller", desc=True).order("created_at", desc=True).execute()
    return res.data or []


def count_sellable_by_category(sb: Any | None = None) -> dict[str, int]:
    """category_id -> number of active, approved, in-stock products in it."""
    counts: dict[str, int] = defaultdict(int)
    for row in fetch_sellable_products("category_id", sb):
        if row.get("category_id"):
            counts[row["category_id"]] += 1
    return dict(counts)


def public_category(row: dict, counts: dict[str, int]) -> dict:
    """The category shape every storefront response uses."""
    return {
        "id": row["id"],
        "name": row["name"],
        "slug": row["slug"],
        "image_url": row.get("image_url"),
        "tagline": row.get("tagline"),
        "accent_color": row.get("accent_color"),
        "sort_order": row.get("sort_order"),
        "product_count": counts.get(row["id"], 0),
    }


def product_card(row: dict) -> dict:
    """A product as the storefront shows it: the public columns plus images."""
    return {k: v for k, v in row.items() if k not in _INTERNAL_PRODUCT_KEYS}


HOME_PRODUCT_SELECT = (
    f"{PUBLIC_PRODUCT_COLUMNS}, product_images({PUBLIC_IMAGE_COLUMNS_LIST}), category_id, created_at"
)
