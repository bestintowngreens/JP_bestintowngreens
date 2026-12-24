import math
import re
from fastapi import APIRouter, HTTPException, Query, Request
from app.core.rate_limit import limiter
from typing import Optional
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
@limiter.limit("60/minute")
def suggest_products(request: Request, q: str = Query(..., min_length=1, max_length=100), limit: int = Query(6, ge=1, le=20)):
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
@limiter.limit("30/minute")
def search_products(request: Request, 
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


PRODUCT_SORTS = ("relevance", "price_asc", "price_desc", "discount_desc", "newest")
DIETARY_TAGS = ("veg", "non_veg", "vegan", "jain")
LIST_DEFAULT_LIMIT = 24
LIST_MAX_LIMIT = 100
_CATEGORY_SLUG = re.compile(r"^[a-z0-9-]{1,100}$")


def _parse_dietary(raw: Optional[str]) -> list[str]:
    """Comma-separated subset of DIETARY_TAGS. Blank input means no filter."""
    if raw is None or not raw.strip():
        return []
    tags: list[str] = []
    for part in raw.split(","):
        tag = part.strip().lower()
        if not tag:
            continue
        if tag not in DIETARY_TAGS:
            raise HTTPException(400, f"dietary must be a comma-separated list of: {', '.join(DIETARY_TAGS)}")
        if tag not in tags:
            tags.append(tag)
    return tags


def _apply_list_sort(q, sort: str):
    """relevance = bestsellers first, then newest (the storefront default)."""
    if sort == "price_asc":
        return q.order("sale_price").order("created_at", desc=True)
    if sort == "price_desc":
        return q.order("sale_price", desc=True).order("created_at", desc=True)
    if sort == "discount_desc":
        return q.order("discount_percent", desc=True).order("created_at", desc=True)
    if sort == "newest":
        return q.order("created_at", desc=True)
    return q.order("is_bestseller", desc=True).order("created_at", desc=True)


@router.get("")
@limiter.limit("60/minute")
def list_products(request: Request, 
    category: Optional[str] = None,
    sort: str = "relevance",
    in_stock: bool = False,
    dietary: Optional[str] = None,
    min_price: Optional[float] = None,
    max_price: Optional[float] = None,
    min_discount: Optional[float] = None,
    limit: int = LIST_DEFAULT_LIMIT,
    offset: int = 0,
):
    """Storefront product listing. Only publicly visible products are returned.

    Query parameters (all optional; an unknown value is a 400):

    * ``category``     — category slug, e.g. ``vegetables``
    * ``sort``         — ``relevance`` (default: bestsellers first, then newest),
                         ``price_asc``, ``price_desc``, ``discount_desc``, ``newest``
    * ``in_stock``     — ``true`` to hide products with no stock left
    * ``dietary``      — comma-separated subset of ``veg,non_veg,vegan,jain``;
                         a product matches if it has any of the listed tags
    * ``min_price`` / ``max_price`` — sale price bounds in INR, each >= 0,
                         ``min_price`` must not exceed ``max_price``
    * ``min_discount`` — 0 to 100, percent off MRP
    * ``limit``        — 1 to 100 (default 24)
    * ``offset``       — 0 or more (default 0)

    Response: ``{"items": [...], "total": <matching count>, "limit": n, "offset": n}``.
    """
    if sort not in PRODUCT_SORTS:
        raise HTTPException(400, f"sort must be one of: {', '.join(PRODUCT_SORTS)}")
    if category is not None:
        category = category.strip() or None
    if category is not None and not _CATEGORY_SLUG.match(category):
        raise HTTPException(400, "category must be a category slug (lower-case letters, digits and hyphens)")
    dietary_tags = _parse_dietary(dietary)

    for name, value in (("min_price", min_price), ("max_price", max_price)):
        if value is not None and (not math.isfinite(value) or value < 0):
            raise HTTPException(400, f"{name} must be a number of 0 or more")
    if min_price is not None and max_price is not None and min_price > max_price:
        raise HTTPException(400, "min_price cannot be greater than max_price")
    if min_discount is not None and (not math.isfinite(min_discount) or not 0 <= min_discount <= 100):
        raise HTTPException(400, "min_discount must be between 0 and 100")
    if not 1 <= limit <= LIST_MAX_LIMIT:
        raise HTTPException(400, f"limit must be between 1 and {LIST_MAX_LIMIT}")
    if offset < 0:
        raise HTTPException(400, "offset must be 0 or more")

    sb = get_supabase()
    category_embed = "categories!inner(slug, name)" if category else "categories(slug, name)"
    q = apply_public_visibility(sb.table("products").select(
        f"{PUBLIC_PRODUCT_COLUMNS}, product_images({PUBLIC_IMAGE_COLUMNS_LIST}), {category_embed}",
        count="exact",
    ))
    if category:
        q = q.eq("categories.slug", category)
    if in_stock:
        q = q.gt("stock_remaining", 0)
    if dietary_tags:
        q = q.overlaps("dietary_tags", dietary_tags)
    if min_price is not None:
        q = q.gte("sale_price", min_price)
    if max_price is not None:
        q = q.lte("sale_price", max_price)
    if min_discount is not None:
        q = q.gte("discount_percent", min_discount)

    q = _apply_list_sort(q, sort).range(offset, offset + limit - 1)
    res = q.execute()
    return {"items": res.data or [], "total": res.count or 0, "limit": limit, "offset": offset}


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


@router.get("/{slug}")
@limiter.limit("120/minute")
def get_product(request: Request, slug: str):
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
    # DailyGrabs_CATALOG_ARCHITECTURE_2026.md §2/§9 for why that reading is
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
