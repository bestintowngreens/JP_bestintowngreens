"""The canonical product-creation service — the ONLY code that inserts rows
into ``products`` and ``product_images`` for a *new* product.

    create_product(canonical_product, actor_context)

What differs by actor is confined to a few explicit, documented lines (see
``_workflow_columns``): admins publish immediately and own the product as the
platform; sellers create a *pending, inactive* product owned by the
authenticated seller and a ``product_change_requests`` row for admin review.
Everything else — slug handling, defaults, stock initialisation and
images — is identical for every actor.

Failure behaviour: the original code inserted the product and then its
images with no cleanup, so a failure half-way left a live orphan
product whose slug then blocked every retry. Now any failure after the
product row exists deletes it again (child rows cascade), so a retry starts
clean and a duplicate is impossible.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from app.core.product_fields import apply_image_urls
from app.core.product_schema import (
    PLATFORM_SELLER_NAME,
    ActorContext,
    CanonicalProduct,
    FieldError,
    ProductInputError,
)
from app.core.product_validation import validate_product
from app.core.supabase_client import get_supabase

logger = logging.getLogger("jp_best_in_town.products")


@dataclass
class CreatedProduct:
    id: str
    slug: str
    approval_status: str
    product: CanonicalProduct


def _is_unique_violation(exc: Exception) -> bool:
    text = str(exc).lower()
    return "23505" in text or "duplicate key" in text or "unique constraint" in text


def _workflow_columns(actor: ActorContext) -> dict[str, Any]:
    """The only actor-dependent product columns: ownership + publication workflow."""
    if actor.is_admin:
        return {
            "seller_id": None,
            "seller_name": PLATFORM_SELLER_NAME,
            "approval_status": "approved",
            "is_active": True,
            "submitted_by_seller": False,
        }
    if not actor.seller_id:
        raise ProductInputError([FieldError("seller", "seller ownership could not be determined")], status_code=403)
    return {
        "seller_id": actor.seller_id,  # from the authenticated seller — never from the payload
        "seller_name": actor.seller_name or PLATFORM_SELLER_NAME,
        "approval_status": "pending",
        "is_active": False,
        "submitted_by_seller": True,
        "submitted_at": datetime.now(timezone.utc).isoformat(),
    }


def _product_row(p: CanonicalProduct, actor: ActorContext) -> dict[str, Any]:
    stock = p.stock_total or 0
    return {
        "title": p.title,
        "slug": p.slug,
        "sku": p.sku,
        "description": p.description,
        "category_id": p.category_id,
        "brand": p.brand,
        "unit_label": p.unit_label,
        "pack_size": p.pack_size,
        "country_of_origin": p.country_of_origin,
        "weight_kg": float(p.weight_kg),
        "shipping_charge": float(p.shipping_charge),
        "cod_available": p.cod_available,
        "mrp": float(p.mrp),
        "sale_price": float(p.sale_price),
        "stock_total": stock,
        "stock_remaining": stock,  # stock initialisation: everything is available on creation
        "dispatch_hours": p.dispatch_hours,
        "is_returnable": p.is_returnable,
        "return_policy": p.return_policy,
        **_workflow_columns(actor),
    }


def restore_order_stock(sb: Any, order_items: list[dict]) -> None:
    """Gives an order's reserved packs back to stock (restore_stock_batch).

    The single restore path for every cancellation — customer, seller and
    admin. It is NOT idempotent by itself (the RPC is additive), so callers
    must only call it right after a compare-and-swap on orders.status has
    moved the order into 'cancelled'. That guard is what makes sure an order's
    stock is restored at most once.
    """
    items = [{"product_id": i["product_id"], "qty": i["quantity"]} for i in order_items or [] if i.get("product_id")]
    if items:
        sb.rpc("restore_stock_batch", {"p_items": items}).execute()


def _rollback(sb: Any, product_id: str) -> None:
    try:
        sb.table("products").delete().eq("id", product_id).execute()  # children cascade
    except Exception:  # pragma: no cover - best effort; the original error is what matters
        logger.exception("Could not roll back partially created product %s", product_id)


def create_product(product: CanonicalProduct, actor: ActorContext, *, sb: Any | None = None) -> CreatedProduct:
    """Persist one validated canonical product for the given (authenticated) actor."""
    # Defence in depth: the pipeline has already validated, but this function is
    # the last stop before the database, so it re-checks the pure rules itself.
    errors = validate_product(product, actor)
    if errors:
        raise ProductInputError(errors)

    sb = sb or get_supabase()
    row = _product_row(product, actor)

    # Friendly duplicate-slug message; the UNIQUE(slug) constraint remains the real guard.
    if (sb.table("products").select("id").eq("slug", product.slug).execute().data or []):
        raise ProductInputError([FieldError("slug", f"slug '{product.slug}' is already in use", product.slug)])
    if product.sku and (sb.table("products").select("id").eq("sku", product.sku).execute().data or []):
        raise ProductInputError([FieldError("sku", f"sku '{product.sku}' is already used by another product", product.sku)])

    try:
        inserted = sb.table("products").insert(row).execute()
    except Exception as exc:
        if _is_unique_violation(exc):
            raise ProductInputError([FieldError("slug", f"slug '{product.slug}' is already in use", product.slug)])
        raise
    product_id = inserted.data[0]["id"]

    try:
        apply_image_urls(product_id, product.image_urls)

        if actor.is_seller:
            sb.table("product_change_requests").insert(
                {
                    "product_id": product_id,
                    "seller_id": actor.seller_id,
                    "change_type": "new",
                    "proposed_data": product.comparable(),
                    "status": "pending",
                }
            ).execute()
    except Exception:
        _rollback(sb, product_id)
        raise

    return CreatedProduct(id=product_id, slug=product.slug, approval_status=row["approval_status"], product=product)
