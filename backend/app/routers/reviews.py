from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from app.core.supabase_client import get_supabase
from app.core.auth import get_current_user_id

router = APIRouter()


@router.get("/product/{product_id}")
def list_reviews_for_product(
    product_id: str,
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
):
    """Public — anyone can read a product's reviews, most recent first."""
    sb = get_supabase()
    start = (page - 1) * page_size
    end = start + page_size - 1
    res = (
        sb.table("reviews")
        # SECURITY FIX: previously selected `user_id` directly into the
        # public response. The reviewer_name/_display_name() logic right
        # below this already exists specifically to avoid over-exposing a
        # reviewer's identity (full legal name -> first name only) — but
        # the raw Supabase auth user_id (a stable, unique identifier) was
        # being shipped alongside it regardless, for EVERY review, to
        # EVERY visitor, unauthenticated. Nothing in frontend/src reads
        # it (confirmed: components/ProductReviews.tsx's `Review`
        # interface has no user_id field), so this was pure unused
        # exposure of a permanent per-user identifier — the raw material
        # for cross-referencing a person's reviews against anything else
        # that also happens to leak their user_id. Dropped from the
        # select entirely.
        .select("id, rating, title, body, is_verified_purchase, created_at, profiles(full_name)", count="exact")
        .eq("product_id", product_id)
        .order("created_at", desc=True)
        .range(start, end)
        .execute()
    )
    reviews = [
        {
            **{k: v for k, v in r.items() if k != "profiles"},
            # Only ever expose a first name / initial, never the full
            # profile — reviews are public, a full legal name next to a
            # review is more identity exposure than the feature needs.
            "reviewer_name": _display_name(r.get("profiles")),
        }
        for r in (res.data or [])
    ]
    return {"items": reviews, "total": res.count, "page": page, "page_size": page_size}


def _display_name(profile: dict | None) -> str:
    full_name = (profile or {}).get("full_name") or ""
    first = full_name.strip().split(" ")[0] if full_name.strip() else ""
    return first or "Local customer"


@router.get("/product/{product_id}/can-review")
def can_review(product_id: str, user_id: str = Depends(get_current_user_id)):
    """Tells the frontend whether this logged-in user is eligible to
    review this product, and whether they already have (so the UI can
    show 'edit your review' instead of a blank form). A user can review
    any product — verified-purchase status is separate (see submit_review)
    — but this also surfaces whether they've bought it, so the frontend
    can show the 'Verified Purchase' badge preview before submitting."""
    sb = get_supabase()
    existing = (
        sb.table("reviews")
        .select("id, rating, title, body")
        .eq("product_id", product_id)
        .eq("user_id", user_id)
        .maybe_single()
        .execute()
    )
    has_purchased = _has_paid_purchase(sb, user_id, product_id)
    return {
        "existing_review": existing.data,
        "has_purchased": has_purchased,
    }


def _has_paid_purchase(sb, user_id: str, product_id: str) -> str | None:
    """Returns the most recent order_item_id for a PAID order containing
    this product by this user, or None. Used both to gate the
    'Verified Purchase' badge and to link the review back to the order it
    came from."""
    res = (
        sb.table("order_items")
        .select("id, orders!inner(user_id, payment_status, status)")
        .eq("product_id", product_id)
        .eq("orders.user_id", user_id)
        .eq("orders.payment_status", "paid")
        .limit(20)
        .execute()
    )
    # A cancelled or refunded order keeps payment_status 'paid' (the money was
    # captured) but is not a purchase, so decide on the order's status here.
    for row in res.data or []:
        if (row.get("orders") or {}).get("status") in ("paid", "processing", "shipped", "delivered"):
            return row["id"]
    return None


class ReviewIn(BaseModel):
    product_id: str
    rating: int = Field(ge=1, le=5)
    title: str | None = Field(default=None, max_length=150)
    body: str | None = Field(default=None, max_length=3000)


@router.post("")
def submit_review(payload: ReviewIn, user_id: str = Depends(get_current_user_id)):
    """Creates or updates (upsert on the product_id+user_id unique
    constraint — see migrations/007) the caller's own review for a
    product. is_verified_purchase is decided server-side from actual paid
    order history — never trust a client-supplied flag for this, or
    anyone could badge their own review as a verified purchase.
    """
    sb = get_supabase()

    product = sb.table("products").select("id").eq("id", payload.product_id).maybe_single().execute()
    if not product.data:
        raise HTTPException(404, "Product not found")

    order_item_id = _has_paid_purchase(sb, user_id, payload.product_id)
    if order_item_id is None:
        raise HTTPException(403, "Only customers who have bought this product can review it.")

    row = {
        "product_id": payload.product_id,
        "user_id": user_id,
        "rating": payload.rating,
        "title": (payload.title or "").strip() or None,
        "body": (payload.body or "").strip() or None,
        "is_verified_purchase": order_item_id is not None,
        "order_item_id": order_item_id,
        "updated_at": "now()",
    }

    res = sb.table("reviews").upsert(row, on_conflict="product_id,user_id").execute()
    return {"review": res.data[0] if res.data else None}


@router.delete("/{review_id}")
def delete_review(review_id: str, user_id: str = Depends(get_current_user_id)):
    sb = get_supabase()
    review = sb.table("reviews").select("id").eq("id", review_id).eq("user_id", user_id).maybe_single().execute()
    if not review.data:
        raise HTTPException(404, "Review not found")
    sb.table("reviews").delete().eq("id", review_id).execute()
    return {"deleted": True}
