import re
from fastapi import APIRouter, HTTPException, Query
from typing import Optional
from datetime import datetime, timezone
import logging
from app.core.supabase_client import get_supabase
from app.core.product_visibility import apply_public_visibility
from app.core.product_public_fields import (
    PUBLIC_PRODUCT_COLUMNS,
    PUBLIC_IMAGE_COLUMNS_LIST,
    PUBLIC_IMAGE_COLUMNS_DETAIL,
)

router = APIRouter()
logger = logging.getLogger("jp_best_in_town.products")


def _apply_shared_filters(
    q,
    category_slug: Optional[str],
    brand: Optional[str],
    min_price: Optional[float],
    max_price: Optional[float],
    min_rating: Optional[float],
    min_discount: Optional[float],
    in_stock_only: bool,
):
    """Filter logic shared between list_products and search_products so
    "search 'tomatoes' under ₹99, 4★+" behaves the same way as "browse
    Shirts under ₹999, 4★+" — search and browse should never be two
    separate, drifting filter implementations."""
    if category_slug:
        q = q.eq("categories.slug", category_slug)
    if brand:
        brands = [b.strip() for b in brand.split(",") if b.strip()]
        if brands:
            q = q.in_("brand", brands)
    if min_price is not None:
        q = q.gte("sale_price", min_price)
    if max_price is not None:
        q = q.lte("sale_price", max_price)
    if min_rating is not None:
        q = q.gte("rating", min_rating)
    if min_discount is not None:
        q = q.gte("discount_percent", min_discount)
    if in_stock_only:
        q = q.gt("stock_remaining", 0)
    return q


@router.get("/suggest")
def suggest_products(q: str = Query(..., min_length=1, max_length=100), limit: int = Query(6, ge=1, le=20)):
    """Lightweight autocomplete for the search box's live dropdown —
    distinct from /search, which does a full ranked query against the
    whole catalog. This is meant to feel instant as someone types, so it
    stays cheap: title/brand prefix matches only, no joins, no ranking
    function, capped to a handful of suggestion strings rather than full
    product rows. The frontend still calls /search (or list_products with
    the returned suggestion as `q`/`brand`) once the person actually
    submits or picks one.
    """
    sb = get_supabase()
    # q goes into a PostgREST or=() filter string, where , ( ) * and quotes are
    # syntax. Strip them (and the LIKE wildcards) so input can't add conditions.
    needle = re.sub(r'[,()*"\\%_]', " ", q).strip()
    if not needle:
        return {"suggestions": []}
    pattern = f"{needle}%"
    res = (
        apply_public_visibility(sb.table("products").select("title, brand"))
        .or_(f"title.ilike.{pattern},brand.ilike.{pattern}")
        .limit(20)
        .execute()
    )
    suggestions: list[str] = []
    seen = set()
    for row in res.data or []:
        for candidate in (row.get("brand"), row.get("title")):
            if candidate and candidate.lower().startswith(needle.lower()) and candidate not in seen:
                seen.add(candidate)
                suggestions.append(candidate)
    return {"suggestions": suggestions[:limit]}


@router.get("/search")
def search_products(
    q: str = Query(..., min_length=1, max_length=200),
    category_slug: Optional[str] = None,
    brand: Optional[str] = None,
    min_price: Optional[float] = None,
    max_price: Optional[float] = None,
    min_rating: Optional[float] = None,
    min_discount: Optional[float] = None,
    in_stock_only: bool = False,
    limit: int = Query(60, ge=1, le=100),
):
    """Real server-side product search — see supabase/006_product_search.sql
    for the ranked full-text + trigram-similarity search_products() function
    this calls. Previously the storefront's search box only filtered
    whatever page of products was already loaded client-side, which missed
    almost the entire catalog past the first page.

    Combines with the same filters list_products supports (category,
    brand, price, rating, discount, stock) — search text
    alone isn't enough once someone wants "search 'tomatoes' AND under ₹99".

    Honest limitation: the RPC's internal candidate pool is capped at
    `search_pool_size` below. `total` reflects real matches against that
    pool, not a true full-catalog count — at genuinely large catalog
    scale (tens of thousands+ of products) this could undercount for a
    very generic query. For this catalog's current size that pool is far
    larger than any real result set, so this is a reasonable practical
    tradeoff rather than standing up a second COUNT-only SQL function for
    no real-world benefit yet.
    """
    sb = get_supabase()
    search_pool_size = max(limit, 300)
    ranked = sb.rpc("search_products", {"search_query": q, "result_limit": search_pool_size}).execute()
    ids = [row["id"] for row in (ranked.data or [])]
    if not ids:
        return {"items": [], "total": 0, "query": q}

    fq = apply_public_visibility(
        sb.table("products")
        .select(
            f"{PUBLIC_PRODUCT_COLUMNS}, product_images({PUBLIC_IMAGE_COLUMNS_LIST}), categories(slug, name)",
            count="exact",
        )
        .in_("id", ids)
    )
    fq = _apply_shared_filters(fq, category_slug, brand, min_price, max_price, min_rating, min_discount, in_stock_only)
    result = fq.execute()

    # Postgres/PostgREST doesn't preserve the .in_() id order in the
    # response — re-sort to match search_products()'s rank order so the
    # best match actually shows up first.
    by_id = {p["id"]: p for p in (result.data or [])}
    ordered = [by_id[i] for i in ids if i in by_id][:limit]
    return {"items": ordered, "total": result.count if result.count is not None else len(ordered), "query": q}


@router.get("")
def list_products(
    category_slug: Optional[str] = None,
    brand: Optional[str] = None,
    is_flash_deal: Optional[bool] = None,
    min_price: Optional[float] = None,
    max_price: Optional[float] = None,
    min_rating: Optional[float] = None,
    min_discount: Optional[float] = None,
    in_stock_only: bool = False,
    sort: str = Query("newest", enum=["newest", "price_asc", "price_desc", "discount", "rating"]),
    page: int = Query(1, ge=1),
    # Bounded the same way admin.py/seller.py already bound their own
    # page_size params (ge=1, le=100) — this one just never had a ceiling,
    # so page_size=100000 previously returned the entire catalog, images
    # included, in one request.
    page_size: int = Query(24, ge=1, le=100),
):
    sb = get_supabase()
    category_embed = "categories!inner(slug, name)" if category_slug else "categories(slug, name)"
    q = apply_public_visibility(sb.table("products").select(
        f"{PUBLIC_PRODUCT_COLUMNS}, product_images({PUBLIC_IMAGE_COLUMNS_LIST}), {category_embed}",
        count="exact",
    ))

    q = _apply_shared_filters(q, category_slug, brand, min_price, max_price, min_rating, min_discount, in_stock_only)

    if is_flash_deal is not None:
        q = q.eq("is_flash_deal", is_flash_deal)

    if sort == "price_asc":
        q = q.order("sale_price")
    elif sort == "price_desc":
        q = q.order("sale_price", desc=True)
    elif sort == "rating":
        q = q.order("rating", desc=True)
    elif sort == "discount":
        # BUGFIX: previously a TODO — "computed client-side since it's a
        # derived field" — which can't actually sort correctly across
        # pages. discount_percent is now a real generated DB column (see
        # supabase/009_discount_and_filter_indexes.sql), so this sorts
        # properly across the whole catalog like every other sort option.
        q = q.order("discount_percent", desc=True)
    elif sort == "newest":
        q = q.order("created_at", desc=True)

    start = (page - 1) * page_size
    end = start + page_size - 1
    q = q.range(start, end)

    res = q.execute()
    return {"items": res.data, "total": res.count, "page": page, "page_size": page_size}


@router.get("/brands")
def list_brands(category_slug: Optional[str] = None):
    """Powers the Brand filter facet — distinct active brands, optionally
    scoped to a category."""
    sb = get_supabase()
    embed = "categories!inner(slug)" if category_slug else "categories(slug)"
    q = apply_public_visibility(sb.table("products").select(f"brand, {embed}")).not_.is_("brand", "null")
    if category_slug:
        q = q.eq("categories.slug", category_slug)
    res = q.execute()
    brands = sorted({row["brand"] for row in (res.data or []) if row.get("brand")})
    return brands


@router.get("/flash-deals")
def list_flash_deals(limit: int = Query(20, ge=1, le=50)):
    """Bounded, minimal-column query powering the storefront's flash-deals
    ribbon/countdown. Replaces a previous approach where the whole frontend
    (storefront AND admin) prefetched 500 full product rows on every page
    load just to answer "is there an active flash deal right now" — this
    returns only the handful of rows and columns that question actually
    needs.
    """
    sb = get_supabase()
    now = datetime.now(timezone.utc).isoformat()
    res = (
        apply_public_visibility(sb.table("products").select("id, slug, title, mrp, sale_price, flash_deal_ends_at"))
        .eq("is_flash_deal", True)
        .gt("flash_deal_ends_at", now)
        .order("flash_deal_ends_at")
        .limit(limit)
        .execute()
    )
    return res.data or []


@router.get("/{slug}")
def get_product(slug: str):
    sb = get_supabase()
    # Same public-visibility rule as the list/search endpoints (active AND
    # approved): a hidden product must not be reachable just because
    # someone knows or guesses its slug. A hidden product and a missing one
    # are indistinguishable (both 404).
    res = (
        apply_public_visibility(
            sb.table("products")
            .select(
                f"{PUBLIC_PRODUCT_COLUMNS}, "
                f"product_images({PUBLIC_IMAGE_COLUMNS_DETAIL}), "
                f"categories(slug, name)"
            )
        )
        .eq("slug", slug)
        .maybe_single()
        .execute()
    )
    if not res or not res.data:
        raise HTTPException(404, "Product not found")

    product = res.data
    # loot-meter ratio for the scarcity gauge on the frontend
    total = product.get("stock_total") or 1
    remaining = product.get("stock_remaining") or 0
    product["stock_ratio"] = round(remaining / total, 2) if total else 0

    # "Prior price" — the lowest price this product was actually sold at in
    # the preceding 30 days (see supabase/031_price_history.sql). This is
    # the figure the Consumer Protection (E-Commerce) (Amendment) Rules,
    # 2026 are reported to require showing next to an announced price
    # reduction, effective 1 Jan 2027 — see
    # JP's Best in Town_CATALOG_ARCHITECTURE_2026.md §2/§9 for why that reading is
    # flagged UNVERIFIED against the primary Gazette text (now narrowed to
    # high confidence on the separate GST-threshold question, per
    # Notification No. 9/2025-Central Tax (Rate) — the E-Commerce Rules
    # date/scope specifically still wants primary-text confirmation) and
    # should be confirmed before this is relied on as the final compliance
    # shape.
    #
    # DELIBERATELY ALWAYS SET (once there's any history), never suppressed
    # for being "unremarkable". An earlier version of this code only
    # surfaced the figure when it was strictly higher than today's price,
    # on the theory that showing prior_price == sale_price would look like
    # a fake "was X, now X" claim. That reasoning was backwards, caught by
    # actually exercising the trigger end-to-end against a real Postgres
    # (see the session notes on 031_price_history.sql): the regulatory
    # point of a 30-day-low disclosure is to be a CHECK the customer can
    # compare against whatever "was" price the storefront is separately
    # advertising via mrp — precisely so a seller can't get away with an
    # inflated strike-through MRP if the real 30-day floor is already at
    # today's price. Hiding the figure whenever it's unremarkable defeats
    # that purpose; the frontend, not this endpoint, decides how (or
    # whether) to visually pair it with the mrp/sale_price strike-through.
    #
    # try/except, not a hard dependency: this RPC only exists once
    # 031_price_history.sql has actually been applied. Older/partially
    # migrated deployments should still serve the PDP — they just don't
    # get this field yet, rather than a 500 on every product page.
    product["prior_price_30d"] = None
    try:
        prior = sb.rpc("prior_price_30d", {"p_product_id": product["id"]}).execute()
        if prior and prior.data is not None:
            product["prior_price_30d"] = prior.data
    except Exception:
        logger.warning("prior_price_30d RPC unavailable (has 031_price_history.sql been applied?)", exc_info=True)

    return product
