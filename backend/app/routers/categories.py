from fastapi import APIRouter, HTTPException, Request
from app.core.rate_limit import limiter

from app.core.storefront import count_sellable_by_category, fetch_active_categories, public_category
from app.core.supabase_client import get_supabase

router = APIRouter()


@router.get("")
@limiter.limit("120/minute")
def list_categories(request: Request, ):
    """Active categories in display order (sort_order).

    Each item: ``id, name, slug, image_url, tagline, accent_color, sort_order,
    product_count``. ``product_count`` counts only products a customer can buy
    right now (active, approved, in stock). Hidden categories (is_active=false)
    are left out.
    """
    counts = count_sellable_by_category()
    return [public_category(c, counts) for c in fetch_active_categories()]


@router.get("/{slug}")
@limiter.limit("120/minute")
def get_category(request: Request, slug: str):
    """One active category by slug, in the same shape as the list. 404 for
    unknown or hidden categories."""
    sb = get_supabase()
    res = (
        sb.table("categories")
        .select("id, name, slug, image_url, tagline, accent_color, sort_order")
        .eq("slug", slug)
        .eq("is_active", True)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(404, "Category not found")
    return public_category(res.data[0], count_sellable_by_category())
