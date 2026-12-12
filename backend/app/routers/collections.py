from fastapi import APIRouter, HTTPException, Query
from postgrest.exceptions import APIError
from app.core.supabase_client import get_supabase
from app.core.product_public_fields import PUBLIC_PRODUCT_COLUMNS, PUBLIC_IMAGE_COLUMNS_LIST

router = APIRouter()


@router.get("")
def list_collections():
    """All active collections, e.g. 'Buy More Save More', 'Flash Friday'."""
    sb = get_supabase()
    res = (
        sb.table("collections")
        .select("*")
        .eq("is_active", True)
        .order("sort_order")
        .execute()
    )
    return res.data


@router.get("/{slug}/products")
def get_collection_products(slug: str, limit: int = Query(20, ge=1, le=100)):
    sb = get_supabase()
    # BUGFIX #2: .maybe_single() is *supposed* to return data=None on zero
    # rows instead of raising, but supabase==2.3.4's bundled postgrest-py
    # only catches the older PGRST116 "Results contain 0 rows" error shape.
    # Against newer PostgREST, a zero-row match comes back as a bare 204
    # No Content, which postgrest-py does NOT recognize in that except
    # block — so it still raises APIError, uncaught, for any slug that
    # simply hasn't been created yet (e.g. "new-arrivals" before someone
    # makes that collection in the admin panel). Catch it explicitly so an
    # unseeded slug is a clean 404 instead of a 500.
    try:
        collection = sb.table("collections").select("id").eq("slug", slug).maybe_single().execute()
    except APIError:
        collection = None
    if not collection or not collection.data:
        raise HTTPException(404, "Collection not found")

    # SECURITY FIX: this previously embedded `products(*)` with NO filter
    # at all on the embedded row — a product added to a collection while
    # pending, or one that was later rejected/deleted, was still served
    # here regardless of moderation state, via a path that skipped every
    # visibility check the listing/search/PDP endpoints enforce. `!inner`
    # is required (not just `products(*)`) for the .eq()/.is_() filters
    # below to actually apply to the embedded row instead of being ignored
    # — a plain left-embed doesn't support filtering on the embedded
    # table's own columns.
    #
    # SECURITY FIX 2: the embed itself was still `products!inner(*, ...)`
    # — the visibility filter above stops a *hidden* product from being
    # returned, but every VISIBLE one still came back with its full row:
    # admin_notes, seller_id, approval_status, version, deleted_at and
    # every other internal column, on every product shown on every
    # homepage collection rail. Same class of bug as routers/products.py,
    # found independently here because that fix was scoped to
    # routers/products.py and this is a separate file with its own query.
    # Uses the same allow-list so the two can't drift apart again.
    res = (
        sb.table("collection_products")
        .select(f"sort_order, products!inner({PUBLIC_PRODUCT_COLUMNS}, product_images({PUBLIC_IMAGE_COLUMNS_LIST}))")
        .eq("collection_id", collection.data["id"])
        .eq("products.is_active", True)
        .eq("products.approval_status", "approved")
        .is_("products.deleted_at", "null")
        .order("sort_order")
        .limit(limit)
        .execute()
    )
    return [row["products"] for row in res.data]
