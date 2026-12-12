"""The one product-creation pipeline.

    raw input ─▶ map_fields ─▶ normalize ─▶ CanonicalProduct ─▶ validate ─▶ create_product

``prepare_product`` runs everything up to and including validation and never
touches the products tables; ``create_from_raw`` = prepare + the canonical
service. All five entry points (admin form, seller form, admin CSV, seller CSV,
direct JSON API) call one of these two functions — none of them contains
product business logic of its own.
"""
from __future__ import annotations

import re
from typing import Any, Mapping

from app.core.product_normalize import comparison_key, map_fields, normalize, slugify
from app.core.product_schema import ActorContext, CanonicalProduct, FieldError, ProductInputError
from app.core.product_validation import validate_product
from app.core.supabase_client import get_supabase


class ReferenceData:
    """Lazily loaded categories / collections, cached for the lifetime of one
    request or one CSV import (so a 200-row file does not re-query them 200 times)."""

    def __init__(self, sb: Any | None = None):
        self._sb = sb
        self._categories: list[dict] | None = None
        self._collection_ids: set[str] | None = None

    @property
    def sb(self):
        if self._sb is None:
            self._sb = get_supabase()
        return self._sb

    # ---- categories -----------------------------------------------------
    @property
    def categories(self) -> list[dict]:
        if self._categories is None:
            self._categories = self.sb.table("categories").select("id, name, slug, parent_id").execute().data or []
        return self._categories

    def resolve_category(self, text: str) -> tuple[dict | None, str | None]:
        """Category by slug or name, case-insensitive. Ambiguity is an error, never a guess."""
        needle = text.strip()
        lowered = needle.lower()
        by_slug = [c for c in self.categories if (c.get("slug") or "").lower() == lowered]
        if len(by_slug) == 1:
            return by_slug[0], None
        key = comparison_key(needle)
        by_name = [c for c in self.categories if comparison_key(c.get("name")) == key]
        if len(by_name) == 1:
            return by_name[0], None
        if len(by_name) > 1:
            return None, f"category '{needle}' matches more than one category — use the category slug instead"
        fuzzy = [c for c in self.categories if c.get("slug") == slugify(needle)]
        if len(fuzzy) == 1:
            return fuzzy[0], None
        return None, f"unknown category '{needle}' — use the name or slug of an existing category"

    # ---- collections ----------------------------------------------------
    def _existing_collection_ids(self, ids: list[str]) -> set[str]:
        rows = self.sb.table("collections").select("id").in_("id", ids).execute().data or []
        return {r["id"] for r in rows}

    # ---- database-backed validation ---------------------------------------
    def check_references(self, product: CanonicalProduct) -> list[FieldError]:
        errors: list[FieldError] = []
        if product.category_id and not any(c["id"] == product.category_id for c in self.categories):
            errors.append(FieldError("category", "category does not exist", product.category_id))
        if product.collection_ids:
            found = self._existing_collection_ids(product.collection_ids)
            for cid in product.collection_ids:
                if cid not in found:
                    errors.append(FieldError("collection_ids", f"collection {cid} does not exist", cid))
        return errors


_REQUIRED_MESSAGE = re.compile(r"is required")


def prepare_product(
    raw: Mapping[str, Any], actor: ActorContext, refs: ReferenceData | None = None
) -> tuple[CanonicalProduct, list[FieldError]]:
    """map → normalize → validate. Returns the canonical product and every error found."""
    refs = refs or ReferenceData()
    mapped, map_errors = map_fields(raw)
    product, norm_errors = normalize(mapped, refs)
    early = map_errors + norm_errors
    bad_fields = {e.field for e in early}
    if "category_id" in bad_fields:
        bad_fields.add("category")

    late = [
        e
        for e in validate_product(product, actor, refs)
        if not (_REQUIRED_MESSAGE.search(e.message) and e.field in bad_fields)
    ]
    seen: set[tuple[str, str]] = set()
    errors: list[FieldError] = []
    for e in early + late:
        if (e.field, e.message) not in seen:
            seen.add((e.field, e.message))
            errors.append(e)
    return product, errors


def create_from_raw(raw: Mapping[str, Any], actor: ActorContext, refs: ReferenceData | None = None):
    """The whole pipeline for one product. Raises ``ProductInputError`` (HTTP 400) on invalid input."""
    from app.core.product_service import create_product

    product, errors = prepare_product(raw, actor, refs)
    if errors:
        raise ProductInputError(errors)
    return create_product(product, actor)
