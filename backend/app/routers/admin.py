from fastapi import APIRouter, Body, Depends, HTTPException, UploadFile, File, Query
import httpx
from fastapi.responses import StreamingResponse
import math
import re
from pydantic import BaseModel
from datetime import datetime, timedelta, timezone
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import csv
from decimal import Decimal, ROUND_HALF_UP
import io
from app.core.service_area import invalidate_cache
from app.core.osm_geo import MapLookupError, reverse_geocode, search_places
from app.core.supabase_client import get_supabase
from app.core.roles import require_admin
from app.core.order_state import assert_valid_transition, ORDER_STATUSES
from app.core.delivery import (
    assert_order_paid_for_fulfillment,
    advance_order_rollup_status,
    mark_item_delivered,
    release_delivery_slot_for_unpaid_order,
)
from app.core.product_normalize import slugify
from app.core.product_images import upload_product_image
from app.core.product_pipeline import create_from_raw
from app.core.product_deletion import MAX_BULK_DELETE, bulk_delete_or_archive, clean_ids, delete_or_archive_product
from app.core.product_csv import csv_safe_cell
from app.core.product_service import restore_order_stock
from app.core.product_schema import ActorContext
from app.core.product_csv import (
    build_template_csv,
    export_products_csv as build_products_export,
    import_products_from_csv,
    read_csv_upload,
)
from app.core.product_fields import (
    validate_product_stock,
    validate_product_images,
    validate_product_pricing,
    validate_product_shipping_charge,
    apply_image_urls,
)

router = APIRouter(dependencies=[Depends(require_admin)])


@router.post("/products/upload-image")
async def upload_admin_product_image(file: UploadFile = File(...)):
    """Admin-side counterpart to the seller upload endpoint — same shared
    validation and storage bucket, filed under an "admin" folder instead
    of a seller_id folder since there's no seller to scope it to.
    """
    url = await upload_product_image(file, owner_folder="admin")
    return {"url": url}


CATEGORY_DEFAULT_ACCENT = "#F8CB46"
CATEGORY_NAME_MAX = 60
CATEGORY_TAGLINE_MAX = 80
CATEGORY_SORT_MAX = 9999
_HEX_COLOR = re.compile(r"^#[0-9A-Fa-f]{6}$")


class CategoryIn(BaseModel):
    """Create payload. Flat model: no parent, no subcategories."""
    name: str
    tagline: str | None = None          # one short line shown on the tile
    image_url: str | None = None        # public http(s) URL
    accent_color: str = CATEGORY_DEFAULT_ACCENT  # '#RRGGBB'
    sort_order: int = 0
    is_active: bool = True              # hidden from every public read when false
    show_on_home: bool = True           # gets a rail on the home page when true


class CategoryUpdate(BaseModel):
    """Partial update: a field left out (None) is not changed. An empty
    tagline or image_url clears it."""
    name: str | None = None
    tagline: str | None = None
    image_url: str | None = None
    accent_color: str | None = None
    sort_order: int | None = None
    is_active: bool | None = None
    show_on_home: bool | None = None


def _clean_category_fields(data: dict) -> dict:
    """Validates and normalizes the category fields that were supplied.
    Only keys present in ``data`` are checked, so the same rules serve create
    (all keys filled from defaults) and partial update. Raises a 400."""
    out: dict = {}
    if "name" in data:
        name = (data["name"] or "").strip()
        if not name:
            raise HTTPException(400, "Category name can't be empty")
        if len(name) > CATEGORY_NAME_MAX:
            raise HTTPException(400, f"Category name must be {CATEGORY_NAME_MAX} characters or fewer")
        if not slugify(name):
            raise HTTPException(400, "Category name must contain at least one letter or number")
        out["name"] = name
    if "tagline" in data:
        tagline = (data["tagline"] or "").strip()
        if len(tagline) > CATEGORY_TAGLINE_MAX:
            raise HTTPException(400, f"Tagline must be {CATEGORY_TAGLINE_MAX} characters or fewer")
        if "\n" in tagline or "\r" in tagline:
            raise HTTPException(400, "Tagline must be a single line")
        out["tagline"] = tagline or None
    if "image_url" in data:
        url = (data["image_url"] or "").strip()
        if url:
            if len(url) > 2048:
                raise HTTPException(400, "image_url is too long (max 2048 characters)")
            if not url.lower().startswith(("https://", "http://")):
                raise HTTPException(400, "image_url must be a public http(s) URL")
        out["image_url"] = url or None
    if "accent_color" in data:
        color = (data["accent_color"] or "").strip()
        if not _HEX_COLOR.match(color):
            raise HTTPException(400, "accent_color must be a hex colour like #F8CB46")
        out["accent_color"] = color.upper()
    if "sort_order" in data:
        order = data["sort_order"]
        if order is None or isinstance(order, bool) or not (0 <= order <= CATEGORY_SORT_MAX):
            raise HTTPException(400, f"sort_order must be a whole number from 0 to {CATEGORY_SORT_MAX}")
        out["sort_order"] = order
    for flag in ("is_active", "show_on_home"):
        if flag in data:
            if not isinstance(data[flag], bool):
                raise HTTPException(400, f"{flag} must be true or false")
            out[flag] = data[flag]
    return out


def find_or_create_category(payload: CategoryIn) -> dict:
    """Idempotent create: if a category with the same slug already exists,
    return it instead of erroring, so two admins (or an admin re-submitting
    after a network hiccup) typing "Leafy Greens" twice doesn't create a
    near-duplicate category."""
    sb = get_supabase()
    fields = _clean_category_fields(payload.model_dump())
    slug = slugify(fields["name"])

    existing = sb.table("categories").select("*").eq("slug", slug).execute()
    if existing.data:
        return existing.data[0]

    row = {"slug": slug, **fields}
    try:
        res = sb.table("categories").insert(row).execute()
        return res.data[0]
    except Exception:
        # Race-condition fallback: two admins creating the identically-named
        # category at once shouldn't 500 for whichever request loses the
        # unique-slug race.
        existing = sb.table("categories").select("*").eq("slug", slug).execute()
        if existing.data:
            return existing.data[0]
        raise HTTPException(500, "Could not create category — please try again")


@router.get("/categories")
def list_categories_for_admin():
    """Every category (active and hidden) with a live product count, so the
    admin "manage categories" screen can show exactly what a delete would
    affect before it happens.
    """
    sb = get_supabase()
    categories = (
        sb.table("categories")
        .select("id, name, slug, image_url, tagline, accent_color, sort_order, is_active, show_on_home")
        .order("sort_order")
        .order("name")
        .execute()
        .data
        or []
    )
    if not categories:
        return []

    products = (
        sb.table("products")
        .select("category_id")
        .in_("category_id", [c["id"] for c in categories])
        .execute()
        .data
        or []
    )
    counts: dict[str, int] = {}
    for p in products:
        if p["category_id"]:
            counts[p["category_id"]] = counts.get(p["category_id"], 0) + 1

    return [{**c, "usage_count": counts.get(c["id"], 0)} for c in categories]


@router.post("/categories", status_code=201)
def create_category_as_admin(payload: CategoryIn):
    """Creates a category, or returns the existing one with the same slug."""
    return find_or_create_category(payload)


@router.patch("/categories/{category_id}")
def update_category_as_admin(category_id: str, payload: CategoryUpdate):
    """Partial update of any category field. A name change also changes the
    slug, which must stay unique."""
    sb = get_supabase()
    existing = sb.table("categories").select("*").eq("id", category_id).execute()
    if not existing.data:
        raise HTTPException(404, "Category not found")

    supplied = payload.model_dump(exclude_none=True)
    if not supplied:
        raise HTTPException(400, "No fields to update")
    updates = _clean_category_fields(supplied)

    if "name" in updates:
        new_slug = slugify(updates["name"])
        conflict = sb.table("categories").select("id").eq("slug", new_slug).neq("id", category_id).execute()
        if conflict.data:
            raise HTTPException(409, f"A category named '{updates['name']}' already exists")
        updates["slug"] = new_slug

    sb.table("categories").update(updates).eq("id", category_id).execute()
    return {"updated": True}


@router.post("/categories/{category_id}/image")
async def upload_category_image(category_id: str, file: UploadFile = File(...)):
    """Upload a category photo. Same validation and bucket as product photos
    (JPG/PNG/WEBP, max 5MB, type checked from the file bytes), then save the
    public URL on the category.
    """
    sb = get_supabase()
    found = sb.table("categories").select("id").eq("id", category_id).limit(1).execute().data
    if not found:
        raise HTTPException(status_code=404, detail="Category not found")
    url = await upload_product_image(file, owner_folder="categories")
    sb.table("categories").update({"image_url": url}).eq("id", category_id).execute()
    return {"image_url": url}


@router.delete("/categories/{category_id}")
def delete_category_as_admin(category_id: str, force: bool = False):
    sb = get_supabase()
    existing = sb.table("categories").select("id").eq("id", category_id).execute()
    if not existing.data:
        raise HTTPException(404, "Category not found")

    count = (
        sb.table("products").select("id", count="exact").eq("category_id", category_id).execute()
    ).count or 0
    if count > 0 and not force:
        raise HTTPException(
            409,
            f"This category has {count} product(s) in it. Pass force=true to delete it anyway — "
            "those products will become uncategorized, not deleted — or move them to another "
            "category first.",
        )

    sb.table("categories").delete().eq("id", category_id).execute()
    return {"deleted": True, "uncategorized": count}


@router.post("/products")
def create_product(payload: dict = Body(...), admin_id: str = Depends(require_admin)):
    """Admin form / direct API. All rules live in the canonical pipeline
    (app/core/product_pipeline.py) shared with the seller form and both CSV imports."""
    created = create_from_raw(payload, ActorContext.admin(admin_id))
    return {"id": created.id, "slug": created.slug}


_PRODUCT_SORT_COLUMNS = {"title", "sale_price", "stock_remaining", "created_at"}


@router.get("/products")
def list_products_for_admin(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    search: str | None = None,
    status: str = Query("all"),
    sort_by: str = Query("created_at"),
    sort_dir: str = Query("desc"),
):
    sb = get_supabase()
    query = sb.table("products").select(
        "id, title, slug, sale_price, stock_remaining, is_active, created_at, pack_size, unit_label",
        count="exact",
    )

    if search:
        query = query.ilike("title", f"%{search}%")
    if status == "published":
        query = query.eq("is_active", True)
    elif status == "unpublished":
        query = query.eq("is_active", False)

    sort_col = sort_by if sort_by in _PRODUCT_SORT_COLUMNS else "created_at"
    query = query.order(sort_col, desc=(sort_dir == "desc"))

    start = (page - 1) * page_size
    end = start + page_size - 1
    res = query.range(start, end).execute()

    return {
        "items": res.data,
        "total": res.count or 0,
        "page": page,
        "page_size": page_size,
    }


@router.delete("/products/{product_id}")
def delete_product(product_id: str):
    """Erases the product — or archives it (unpublished) when it has order history."""
    sb = get_supabase()
    outcome = delete_or_archive_product(sb, product_id)
    if outcome == "not_found":
        raise HTTPException(404, "Product not found")
    return {"deleted": outcome == "deleted", "outcome": outcome}


class BulkDeleteIn(BaseModel):
    ids: list[str]


@router.post("/products/bulk-delete")
def bulk_delete_products(payload: BulkDeleteIn):
    ids = clean_ids(payload.ids)
    if not ids:
        raise HTTPException(400, "No products selected")
    if len(ids) > MAX_BULK_DELETE:
        raise HTTPException(400, f"Select at most {MAX_BULK_DELETE} products at a time")
    return bulk_delete_or_archive(get_supabase(), ids)


class ProductUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    category_id: str | None = None
    mrp: float | None = None
    sale_price: float | None = None
    shipping_charge: float | None = None  # per-product delivery charge (INR), validated below
    stock_total: int | None = None
    stock_remaining: int | None = None
    dispatch_hours: int | None = None
    is_active: bool | None = None  # publish/unpublish
    is_bestseller: bool | None = None  # feeds the home page "Bestsellers" rail
    image_urls: list[str] | None = None  # None = leave photos untouched; [] = clear all
    market_price: float | None = None  # what you pay the supplier per selling unit
    markup_pct: float | None = None  # this product's own markup; empty keeps the current one
    use_default_markup: bool | None = None  # True clears the product's own markup
    is_returnable: bool | None = None
    return_policy: str | None = None


# NOTE: static /products/* GET routes must be declared BEFORE /products/{product_id},
# otherwise FastAPI matches "export.csv" as a product id (the old export route was unreachable).
@router.get("/products/export.csv")
def export_products_csv():
    """Canonical CSV columns (same as the import template), formula-safe."""
    return StreamingResponse(
        iter([build_products_export()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=products.csv"},
    )


@router.get("/products/import-template.csv")
def download_product_import_template():
    """The one official CSV template — identical to the seller's."""
    return StreamingResponse(
        iter([build_template_csv()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=jp-best-in-town-product-template.csv"},
    )


@router.get("/products/{product_id}")
def get_product_for_edit(product_id: str):
    sb = get_supabase()
    res = (
        sb.table("products")
        .select(
            "*, product_images(url, is_primary)"
        )
        .eq("id", product_id)
        .single()
        .execute()
    )
    if not res.data:
        raise HTTPException(404, "Product not found")
    return res.data


@router.patch("/products/{product_id}")
def update_product(product_id: str, payload: ProductUpdate, admin_id: str = Depends(require_admin)):
    sb = get_supabase()
    data = payload.dict()
    # image_urls doesn't live on the `products` table — pull it out before the
    # raw column update (spreading it in would fail: no such column) and apply
    # it through its own related-table write instead. Distinguishing "not
    # provided" (None — leave existing data alone) from "explicitly empty" ([]
    # — clear it all) is exactly why ProductUpdate declares it as Optional
    # rather than defaulting to a list.
    image_urls = data.pop("image_urls", None)
    updates = {k: v for k, v in data.items() if v is not None}
    if updates.pop("use_default_markup", None):
        updates["markup_pct"] = None
    if updates.get("market_price") is not None and updates["market_price"] < 0:
        raise HTTPException(400, "Market price cannot be negative.")
    if updates.get("markup_pct") is not None and not (0 <= updates["markup_pct"] <= 200):
        raise HTTPException(400, "Markup must be between 0% and 200%.")

    if not updates and image_urls is None:
        raise HTTPException(400, "No fields to update")

    if "mrp" in updates or "sale_price" in updates:
        current = sb.table("products").select("mrp,sale_price").eq("id", product_id).single().execute().data or {}
        validate_product_pricing(
            updates.get("mrp", current.get("mrp")),
            updates.get("sale_price", current.get("sale_price")),
        )

    if "stock_total" in updates or "stock_remaining" in updates:
        current_stock = sb.table("products").select("stock_total,stock_remaining").eq("id", product_id).maybe_single().execute().data
        validate_product_stock(updates.get("stock_total"), updates.get("stock_remaining"), current_stock)
    validate_product_shipping_charge(updates.get("shipping_charge"))
    validate_product_images(image_urls)

    # Who changed the price is stored with the change, so the price history can record it.
    if "mrp" in updates or "sale_price" in updates:
        updates["price_changed_by"] = admin_id
    # Stock changes made here are recorded as admin changes in the stock history.
    if "stock_total" in updates or "stock_remaining" in updates:
        updates["stock_changed_by"] = admin_id
    if updates:
        sb.table("products").update(updates).eq("id", product_id).execute()
    if image_urls is not None:
        apply_image_urls(product_id, image_urls)
    return {"updated": True}


class PricingSettingsIn(BaseModel):
    default_markup_pct: float


@router.get("/pricing-settings")
def get_pricing_settings():
    sb = get_supabase()
    row = sb.table("pricing_settings").select("value").eq("key", "default_markup_pct").maybe_single().execute().data
    return {"default_markup_pct": float(row["value"]) if row else 42.0}


@router.patch("/pricing-settings")
def update_pricing_settings(payload: PricingSettingsIn):
    if not (0 <= payload.default_markup_pct <= 200):
        raise HTTPException(400, "Default markup must be between 0% and 200%.")
    sb = get_supabase()
    sb.table("pricing_settings").upsert({"key": "default_markup_pct", "value": payload.default_markup_pct}).execute()
    return {"default_markup_pct": payload.default_markup_pct}


DELIVERY_SETTING_FIELDS = ("accepting_orders", "express_enabled", "same_day_enabled", "scheduled_enabled")


class DeliverySettingsIn(BaseModel):
    accepting_orders: bool | None = None
    express_enabled: bool | None = None
    same_day_enabled: bool | None = None
    scheduled_enabled: bool | None = None


@router.get("/delivery-settings")
def get_delivery_settings():
    sb = get_supabase()
    row = (
        sb.table("delivery_settings")
        .select(",".join(DELIVERY_SETTING_FIELDS))
        .eq("id", 1)
        .maybe_single()
        .execute()
        .data
    )
    return row or {"accepting_orders": True, "express_enabled": False, "same_day_enabled": False, "scheduled_enabled": True}


@router.patch("/delivery-settings")
def update_delivery_settings(payload: DeliverySettingsIn):
    changes = {f: getattr(payload, f) for f in DELIVERY_SETTING_FIELDS if getattr(payload, f) is not None}
    if not changes:
        raise HTTPException(400, "Nothing to change")
    sb = get_supabase()
    changes["updated_at"] = datetime.now(timezone.utc).isoformat()
    sb.table("delivery_settings").update(changes).eq("id", 1).execute()
    return get_delivery_settings()


def suggested_price(market_price, markup_pct) -> int | None:
    """Same rule as the database function suggested_sale_price: market x (1 + markup), whole rupees, half up."""
    if market_price is None:
        return None
    value = Decimal(str(market_price)) * (Decimal(100) + Decimal(str(markup_pct))) / Decimal(100)
    return int(value.quantize(Decimal(1), rounding=ROUND_HALF_UP))


@router.get("/products/{product_id}/pricing")
def product_pricing(product_id: str):
    sb = get_supabase()
    product = sb.table("products").select("market_price,markup_pct,sale_price").eq("id", product_id).maybe_single().execute().data
    if not product:
        raise HTTPException(404, "Product not found")
    default = get_pricing_settings()["default_markup_pct"]
    markup = float(product["markup_pct"]) if product.get("markup_pct") is not None else default
    return {
        "market_price": float(product["market_price"]) if product.get("market_price") is not None else None,
        "markup_pct": markup,
        "uses_default_markup": product.get("markup_pct") is None,
        "default_markup_pct": default,
        "suggested_sale_price": suggested_price(product.get("market_price"), markup),
        "sale_price": float(product["sale_price"]),
    }


@router.get("/products/{product_id}/stock-history")
def product_stock_history(product_id: str):
    sb = get_supabase()
    rows = (
        sb.table("stock_movements")
        .select("field,before_qty,after_qty,change,source,changed_at")
        .eq("product_id", product_id)
        .order("changed_at", desc=True)
        .limit(30)
        .execute()
        .data
        or []
    )
    return {"items": rows}


class BestsellerIn(BaseModel):
    is_bestseller: bool


@router.patch("/products/{product_id}/bestseller")
def set_product_bestseller(product_id: str, payload: BestsellerIn):
    """Adds or removes a product from the home page "Bestsellers" rail."""
    sb = get_supabase()
    existing = sb.table("products").select("id").eq("id", product_id).maybe_single().execute()
    if not existing or not existing.data:
        raise HTTPException(404, "Product not found")
    sb.table("products").update({"is_bestseller": payload.is_bestseller}).eq("id", product_id).execute()
    return {"id": product_id, "is_bestseller": payload.is_bestseller}


@router.get("/customers")
def list_customers(page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100)):
    """Lists customers with their order count and total spend, paginated.
    Email and phone are captured directly into profiles at signup (and
    kept in sync if they change) — see
    supabase/017_customer_profile_fields.sql — so this no longer needs a
    live Supabase Auth lookup per request at all.
    """
    sb = get_supabase()
    profiles_query = (
        sb.table("profiles")
        .select("id, customer_code, full_name, email, phone, gender, role, created_at", count="exact")
        .neq("role", "admin")  # don't list admin accounts as customers
        .order("created_at", desc=True)
    )
    start = (page - 1) * page_size
    end = start + page_size - 1
    profiles_res = profiles_query.range(start, end).execute()
    profiles = profiles_res.data
    total = profiles_res.count or 0

    profile_ids = [p["id"] for p in profiles]
    orders = (
        sb.table("orders").select("user_id, total, payment_status").in_("user_id", profile_ids).execute().data
        if profile_ids
        else []
    )

    order_stats: dict[str, dict] = {}
    for o in orders:
        if o["payment_status"] != "paid" or not o["user_id"]:
            continue
        s = order_stats.setdefault(o["user_id"], {"order_count": 0, "total_spent": 0.0})
        s["order_count"] += 1
        s["total_spent"] += o["total"]

    items = [
        {
            **p,
            "email": p.get("email") or "",
            "order_count": order_stats.get(p["id"], {}).get("order_count", 0),
            "total_spent": round(order_stats.get(p["id"], {}).get("total_spent", 0), 2),
        }
        for p in profiles
    ]

    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/customers/{customer_id}")
def get_customer_detail(customer_id: str):
    """Full profile + order history for the admin 'review a customer'
    view — everything list_customers shows in the table, plus their
    actual order history so an admin can see what a specific customer
    has actually bought.
    """
    sb = get_supabase()
    profile_res = (
        sb.table("profiles")
        .select("id, customer_code, full_name, email, phone, gender, date_of_birth, requested_profile_fields, role, created_at")
        .eq("id", customer_id)
        .maybe_single()
        .execute()
    )
    if not profile_res.data:
        raise HTTPException(status_code=404, detail="Customer not found")

    orders_res = (
        sb.table("orders")
        .select("id, order_number, status, payment_status, total, created_at")
        .eq("user_id", customer_id)
        .order("created_at", desc=True)
        .execute()
    )
    orders = orders_res.data or []
    paid_orders = [o for o in orders if o["payment_status"] == "paid"]

    return {
        **profile_res.data,
        "order_count": len(paid_orders),
        "total_spent": round(sum(o["total"] for o in paid_orders), 2),
        "orders": orders,
    }


# Field keys an admin is allowed to request from a customer — matches the
# columns 017/019 added to `profiles`, and the labels
# frontend/src/lib/profileFields.ts shows on both the admin panel and the
# customer-facing popup. Kept as a plain set validated server-side rather
# than trusting whatever the admin UI happens to send, since the UI only
# offering already-blank fields is a UX nicety, not a security boundary.
REQUESTABLE_PROFILE_FIELDS = {"full_name", "email", "phone", "date_of_birth"}


class RequestFieldsIn(BaseModel):
    fields: list[str]


@router.patch("/customers/{customer_id}/request-fields")
def request_customer_fields(customer_id: str, payload: RequestFieldsIn):
    """Sets which profile fields this customer will be asked to fill in
    the next time they log in (see ProfileCompletionModal on the
    frontend). Passing an empty list cancels a pending request without
    waiting for the customer to respond.
    """
    invalid = sorted(set(payload.fields) - REQUESTABLE_PROFILE_FIELDS)
    if invalid:
        raise HTTPException(status_code=400, detail=f"Not a requestable field: {', '.join(invalid)}")

    sb = get_supabase()
    existing = sb.table("profiles").select("id").eq("id", customer_id).maybe_single().execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Customer not found")

    # dedupe, but keep it a plain list (not a set) since JSON/Postgres
    # array ordering is otherwise arbitrary and the admin UI's checkbox
    # order is a nicer, predictable thing for it to preserve.
    fields = list(dict.fromkeys(payload.fields))
    sb.table("profiles").update({"requested_profile_fields": fields}).eq("id", customer_id).execute()
    return {"requested_profile_fields": fields}


@router.get("/orders")
def list_all_orders(page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100)):
    sb = get_supabase()
    start = (page - 1) * page_size
    end = start + page_size - 1
    res = (
        sb.table("orders")
        .select("*, order_items(*, products(seller_id)), addresses!address_id(full_name, phone, city, state)", count="exact")
        .eq("payment_status", "paid")  # unpaid orders are hidden; none are accepted at launch
        .order("created_at", desc=True)
        .range(start, end)
        .execute()
    )
    return {"items": res.data, "total": res.count or 0, "page": page, "page_size": page_size}


class OrderStatusUpdate(BaseModel):
    status: str | None = None
    tracking_number: str | None = None
    carrier: str | None = None
    refund_status: str | None = None
    refund_amount: float | None = None
    # F-5 fix: lets an admin record the real Razorpay refund id at the
    # same time they mark an order refunded (see the refund_status
    # branch below, which now requires one to be on file before
    # accepting "refunded").
    razorpay_refund_id: str | None = None


@router.post("/order-items/{order_item_id}/mark-shipped")
def admin_mark_item_shipped(order_item_id: str, admin_id: str = Depends(require_admin)):
    """Platform operations records the handoff to its delivery team/courier.
    A partner-seller item must first be marked packed by that seller; a
    platform-owned item can be handed off directly by an admin."""
    sb = get_supabase()
    row = (
        sb.table("order_items")
        .select("id,order_id,seller_fulfillment_status,products(seller_id)")
        .eq("id", order_item_id)
        .maybe_single()
        .execute()
    )
    if not row or not row.data:
        raise HTTPException(404, "Order item not found")
    item = row.data
    stored_status = item.get("seller_fulfillment_status")
    current = stored_status or "pending"
    seller_id = (item.get("products") or {}).get("seller_id")
    if current == "shipped":
        return {"shipped": True, "already_shipped": True}
    if current not in ({"packed"} if seller_id else {"pending", "packed"}):
        raise HTTPException(409, "This item is not ready for platform pickup.")
    assert_order_paid_for_fulfillment(sb, item["order_id"])
    query = (
        sb.table("order_items")
        .update({"seller_fulfillment_status": "shipped", "shipped_at": datetime.now(timezone.utc).isoformat()})
        .eq("id", order_item_id)
    )
    query = query.is_("seller_fulfillment_status", "null") if stored_status is None else query.eq("seller_fulfillment_status", stored_status)
    result = query.execute()
    if not result.data:
        raise HTTPException(409, "This item changed while it was being handed to delivery. Refresh and try again.")
    advance_order_rollup_status(sb, item["order_id"])
    return {"shipped": True, "already_shipped": False}


@router.post("/order-items/{order_item_id}/mark-delivered")
def admin_mark_item_delivered(order_item_id: str, admin_id: str = Depends(require_admin)):
    """F-2 manual override for support cases: a courier reports delivered on
    a channel with no webhook, the customer can't or won't tap "Confirm
    received" (lost account access, unresponsive), or a delivery happened
    off-platform and support has separately confirmed it.

    Deliberately narrow: it is a person, verified as admin, taking
    responsibility for a specific item after looking into it — not a bulk
    "mark everything delivered" tool. It goes through the same
    mark_item_delivered() as the customer and courier paths, so it still
    requires the order to be paid and the item to have actually been
    shipped, and it still creates exactly one payout.
    """
    result = mark_item_delivered(get_supabase(), order_item_id)
    return {"delivered": True, "already_confirmed": result["already_delivered"]}


@router.patch("/orders/{order_id}")
def update_order_status(order_id: str, payload: OrderStatusUpdate):
    sb = get_supabase()
    updates: dict = {}

    # F-5 fix: refund_status and refund_amount both need the order's
    # current row (total, for the amount bound; razorpay_refund_id, for
    # the refunded-status paper-trail check below) whether or not
    # `status` itself is also changing this call, so fetch it once up
    # front rather than duplicating the "order not found" lookup that
    # used to live only inside the `status` branch.
    order_row: dict | None = None
    if payload.refund_status is not None or payload.refund_amount is not None:
        existing = sb.table("orders").select("total, razorpay_refund_id").eq("id", order_id).maybe_single().execute()
        if not existing.data:
            raise HTTPException(404, "Order not found")
        order_row = existing.data

    from_status: str | None = None
    cancel_items: list[dict] = []
    if payload.status is not None:
        if payload.status not in ORDER_STATUSES:
            raise HTTPException(400, f"Status must be one of {sorted(ORDER_STATUSES)}")

        # Validate this is actually a legal next step from wherever the
        # order currently is — e.g. block jumping straight from 'pending'
        # to 'delivered', or moving a 'refunded' order anywhere at all.
        # Uses the same transition rules as the customer-facing cancel
        # endpoint (app/core/order_state.py) so the two can't drift apart.
        current = sb.table("orders").select("status, order_items(product_id, quantity)").eq("id", order_id).maybe_single().execute()
        if not current.data:
            raise HTTPException(404, "Order not found")
        try:
            assert_valid_transition(current.data["status"], payload.status)
        except ValueError as e:
            raise HTTPException(400, str(e))
        from_status = current.data["status"]
        cancel_items = current.data.get("order_items") or []

        updates["status"] = payload.status
        if payload.status == "shipped":
            updates["shipped_at"] = datetime.now(timezone.utc).isoformat()
        if payload.status == "delivered":
            updates["delivered_at"] = datetime.now(timezone.utc).isoformat()

    if payload.tracking_number is not None:
        updates["tracking_number"] = payload.tracking_number
    if payload.carrier is not None:
        updates["carrier"] = payload.carrier

    # F-5 fix: this field used to accept refund_status="refunded" with
    # no check that a real refund had actually happened anywhere, and
    # refund_amount could be set to any number with no relation to the
    # order total (including negative, or far more than was ever paid).
    # Neither of these fields triggers an actual Razorpay refund call —
    # this is bookkeeping only — but bookkeeping an admin can silently
    # corrupt is still worth guarding.
    if payload.refund_status is not None:
        valid_refund = {"none", "requested", "processing", "refunded"}
        if payload.refund_status not in valid_refund:
            raise HTTPException(400, f"refund_status must be one of {sorted(valid_refund)}")
        if payload.refund_status == "refunded":
            refund_id = payload.razorpay_refund_id or (order_row or {}).get("razorpay_refund_id")
            if not refund_id:
                raise HTTPException(
                    400,
                    "Cannot mark refund_status='refunded' without a razorpay_refund_id — "
                    "either the order already has one on file (e.g. from an automatic "
                    "expired-reservation refund) or pass one in this request once the "
                    "refund has actually been processed in Razorpay.",
                )
            updates["razorpay_refund_id"] = refund_id
        updates["refund_status"] = payload.refund_status
    if payload.refund_amount is not None:
        order_total = (order_row or {}).get("total")
        # NaN compares False against every bound, so it must be rejected explicitly.
        if not math.isfinite(payload.refund_amount) or payload.refund_amount < 0 or (
            order_total is not None and payload.refund_amount > order_total
        ):
            raise HTTPException(
                400,
                f"refund_amount must be between 0 and the order total"
                f"{f' (₹{order_total})' if order_total is not None else ''}",
            )
        updates["refund_amount"] = payload.refund_amount

    if not updates:
        raise HTTPException(400, "No fields to update")

    if updates.get("status") == "cancelled":
        # Same guarded cancellation as the customer endpoint (orders.cancel_order).
        # The write only matches if the order is still in the status we read,
        # so a double-click or a concurrent cancel can't both restore stock; the
        # restore runs only for the request that actually made the change.
        written = sb.table("orders").update(updates).eq("id", order_id).eq("status", from_status).execute()
        if not written.data:
            raise HTTPException(409, "This order was just updated by another request — please refresh and try again.")
        restore_order_stock(sb, cancel_items)
    else:
        sb.table("orders").update(updates).eq("id", order_id).execute()
    if updates.get("status") in ("shipped", "delivered"):
        from app.core.push import notify_order
        notify_order(sb, order_id, "out_for_delivery" if updates["status"] == "shipped" else "delivered")
    if updates.get("status") == "cancelled":
        # An unpaid order that is cancelled gives its delivery slot back.
        after = sb.table("orders").select("payment_status,delivery_date").eq("id", order_id).maybe_single().execute()
        if after and after.data and after.data.get("payment_status") != "paid" and after.data.get("delivery_date"):
            release_delivery_slot_for_unpaid_order(sb, order_id)
    return {"updated": True}


def _parse_dt(s: str):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


IST = timezone(timedelta(hours=5, minutes=30))


def _range_bounds(range_key: str):
    """(start, end, prev_start, prev_end) as UTC-aware datetimes, `end` is
    always "now". `today` uses IST calendar-day boundaries (a business day
    is a calendar concept); 7d/30d/90d/12m are rolling windows from this
    exact moment rather than calendar-aligned — the more common convention
    for a live KPI dashboard, and it sidesteps partial-day edge cases at
    every preset boundary. No "custom" range yet — fixed presets only for
    this pass; a date-picker is a small, separate follow-up."""
    now = datetime.now(timezone.utc)
    if range_key == "today":
        start = now.astimezone(IST).replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)
        length = now - start
        return start, now, start - length, start
    days_map = {"7d": 7, "30d": 30, "90d": 90, "12m": 365}
    if range_key not in days_map:
        raise HTTPException(status_code=400, detail="range must be one of: today, 7d, 30d, 90d, 12m")
    days = days_map[range_key]
    start = now - timedelta(days=days)
    return start, now, start - timedelta(days=days), start


def _fetch_paid_orders_with_items(sb, start, end):
    """Orders + line items bounded to [start, end) — two queries, each sized
    to the date window, instead of one query loading every order ever
    placed (the previous implementation's actual scaling problem)."""
    orders_res = (
        sb.table("orders").select("id,total,status,created_at")
        .eq("payment_status", "paid")
        .gte("created_at", start.isoformat()).lt("created_at", end.isoformat())
        .execute()
    )
    orders = orders_res.data or []
    if not orders:
        return orders, []
    items_res = (
        sb.table("order_items")
        .select(
            "order_id,product_id,price_snapshot,quantity,title_snapshot,"
            "products(seller_id,title,rating,rating_count,"
            "sellers(business_name,commission_rate))"
        )
        .in_("order_id", [o["id"] for o in orders])
        .execute()
    )
    return orders, (items_res.data or [])


def _commission_sum(items):
    """Platform revenue is an ACCRUAL ESTIMATE, not a realized/paid-out figure:
    price × qty × each seller's CURRENT commission_rate, for every paid
    order in the window — regardless of fulfillment status. The alternative
    (sum seller_payouts.commission_amount, which only exists once a seller
    marks an item delivered) would make "Today"/"7d" show near-₹0 on most
    days, since fulfillment lags order placement. This estimate can drift
    from reality if a seller's rate changed since the order, or if items
    are later returned/refunded. The realized, ground-truth figure is
    shown separately below as pending_payouts / seller_payouts data —
    the two are intentionally not the same number."""
    total = 0.0
    for it in items:
        seller = (it.get("products") or {}).get("sellers") or {}
        total += it["price_snapshot"] * it["quantity"] * ((seller.get("commission_rate") or 0) / 100)
    return total


def _pct_change(curr, prev):
    if prev == 0:
        return None  # no meaningful percentage off a zero base
    return round((curr - prev) / prev * 100, 1)


def _dashboard_reads(sb, start, end, prev_start, prev_end):
    """Every read the dashboard needs, fired concurrently instead of one
    after another. None of these depend on each other's results (the one
    exception — recent order items depending on recent order ids — is kept
    as a single task below so it still runs as one unit of work), so the
    previous sequential version paid for ~18 blocking network round trips
    back-to-back on every dashboard load. A thread pool is enough here
    (no async rewrite of the supabase client needed): each task is blocked
    on network I/O, not CPU, so threads overlap that wait time instead of
    queuing behind it."""

    def recent_orders_and_items():
        recent_res = (
            sb.table("orders")
            .select("id,total,status,payment_status,created_at,profiles(full_name)")
            .order("created_at", desc=True).limit(10).execute()
        )
        recent_orders_raw = recent_res.data or []
        recent_order_ids = [o["id"] for o in recent_orders_raw]
        recent_items_res = (
            sb.table("order_items").select("order_id,products(sellers(business_name))")
            .in_("order_id", recent_order_ids).execute()
            if recent_order_ids else None
        )
        return recent_orders_raw, (recent_items_res.data if recent_items_res else [])

    seven_days_ago = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
    today_start, _, _, _ = _range_bounds("today")

    tasks = {
        "cur": lambda: _fetch_paid_orders_with_items(sb, start, end),
        "prev": lambda: _fetch_paid_orders_with_items(sb, prev_start, prev_end),
        "all_orders": lambda: (
            sb.table("orders").select("id,status,created_at")
            .gte("created_at", start.isoformat()).lt("created_at", end.isoformat())
            .execute().data or []
        ),
        "prev_orders_count": lambda: (
            sb.table("orders").select("id", count="exact")
            .gte("created_at", prev_start.isoformat()).lt("created_at", prev_end.isoformat())
            .execute().count or 0
        ),
        "new_sellers": lambda: (
            sb.table("sellers").select("id", count="exact")
            .gte("created_at", start.isoformat()).lt("created_at", end.isoformat())
            .execute().count or 0
        ),
        "customers_now": lambda: (
            sb.table("profiles").select("id", count="exact").eq("role", "customer")
            .lt("created_at", end.isoformat()).execute().count or 0
        ),
        "customers_prev": lambda: (
            sb.table("profiles").select("id", count="exact").eq("role", "customer")
            .lt("created_at", prev_end.isoformat()).execute().count or 0
        ),
        "pending_payouts": lambda: (
            sb.table("seller_payouts").select("net_amount").eq("status", "pending").execute().data or []
        ),
        "recent": recent_orders_and_items,
        "orders_today": lambda: (
            sb.table("orders").select("id", count="exact")
            .gte("created_at", today_start.isoformat()).execute().count or 0
        ),
        "unfulfilled": lambda: (
            sb.table("order_items")
            .select("id,orders(payment_status,status)")
            .in_("seller_fulfillment_status", ["pending", "packed"])
            .execute().data or []
        ),
        "returns_open": lambda: (
            sb.table("return_requests").select("id", count="exact")
            .not_.in_("status", ["completed", "rejected"]).execute().count or 0
        ),
        "cancelled_orders_7d": lambda: (
            sb.table("orders").select("id", count="exact").eq("status", "cancelled")
            .gte("created_at", seven_days_ago).execute().count or 0
        ),
        "failed_payments_7d": lambda: (
            sb.table("orders").select("id", count="exact").eq("payment_status", "failed")
            .gte("created_at", seven_days_ago).execute().count or 0
        ),
        "products": lambda: (
            sb.table("products").select("title, slug, stock_remaining, stock_total")
            .eq("is_active", True).execute().data or []
        ),
        "pending_seller_verification": lambda: (
            sb.table("sellers").select("id", count="exact").eq("status", "pending").execute().count or 0
        ),
        "pending_product_requests": lambda: (
            sb.table("product_change_requests").select("id", count="exact")
            .eq("status", "pending").execute().count or 0
        ),
        "coupons": lambda: (
            sb.table("coupons").select("code, times_used, usage_limit").execute().data
        ),
    }

    with ThreadPoolExecutor(max_workers=len(tasks)) as pool:
        futures = {key: pool.submit(fn) for key, fn in tasks.items()}
        return {key: f.result() for key, f in futures.items()}


@router.get("/dashboard")
def get_dashboard(range_key: str = Query("30d", alias="range")):
    sb = get_supabase()
    start, end, prev_start, prev_end = _range_bounds(range_key)

    reads = _dashboard_reads(sb, start, end, prev_start, prev_end)

    orders, items = reads["cur"]
    prev_orders, prev_items = reads["prev"]
    all_orders = reads["all_orders"]

    gmv = sum(o["total"] for o in orders)
    prev_gmv = sum(o["total"] for o in prev_orders)
    platform_revenue = _commission_sum(items)
    prev_platform_revenue = _commission_sum(prev_items)

    active_seller_ids = {(it.get("products") or {}).get("seller_id") for it in items if (it.get("products") or {}).get("seller_id")}
    prev_active_seller_ids = {(it.get("products") or {}).get("seller_id") for it in prev_items if (it.get("products") or {}).get("seller_id")}

    # Customers is cumulative (total registered to date), not a per-period
    # count — matches "growing customer base" rather than "customers who
    # ordered this period" (that's what active_seller_ids-style logic would
    # give; deliberately different metric here).
    customers_now = reads["customers_now"]
    customers_prev = reads["customers_prev"]

    pending_payouts = reads["pending_payouts"]

    kpis = {
        "gmv": {"value": round(gmv, 2), "prev_value": round(prev_gmv, 2), "pct_change": _pct_change(gmv, prev_gmv)},
        "platform_revenue": {"value": round(platform_revenue, 2), "prev_value": round(prev_platform_revenue, 2), "pct_change": _pct_change(platform_revenue, prev_platform_revenue), "methodology": "accrued_estimate"},
        "orders": {"value": len(all_orders), "prev_value": reads["prev_orders_count"], "pct_change": _pct_change(len(all_orders), reads["prev_orders_count"])},
        "active_sellers": {"value": len(active_seller_ids), "prev_value": len(prev_active_seller_ids), "new_this_period": reads["new_sellers"]},
        "customers": {"value": customers_now, "prev_value": customers_prev, "pct_change": _pct_change(customers_now, customers_prev)},
        "pending_payouts": {"value": round(sum(p["net_amount"] for p in pending_payouts), 2), "count": len(pending_payouts)},
    }

    # ---- Sales trend: daily buckets for shorter windows, monthly for 12m ----
    sales_trend = []
    if range_key == "12m":
        month_totals: dict[str, float] = defaultdict(float)
        for o in orders:
            d = _parse_dt(o["created_at"])
            month_totals[d.strftime("%Y-%m")] += o["total"]
        cur = start
        while cur < end:
            key = cur.strftime("%Y-%m")
            sales_trend.append({"date": key, "revenue": round(month_totals.get(key, 0), 2)})
            nxt_month = cur.month % 12 + 1
            nxt_year = cur.year + (1 if cur.month == 12 else 0)
            cur = cur.replace(year=nxt_year, month=nxt_month, day=1)
    else:
        day_totals: dict[str, float] = defaultdict(float)
        for o in orders:
            day_totals[_parse_dt(o["created_at"]).date().isoformat()] += o["total"]
        num_days = max((end.date() - start.date()).days, 1)
        for i in range(num_days + 1):
            d = (start + timedelta(days=i)).date()
            if d > end.date():
                break
            sales_trend.append({"date": d.isoformat(), "revenue": round(day_totals.get(d.isoformat(), 0), 2)})

    status_breakdown: dict[str, int] = defaultdict(int)
    for o in all_orders:
        status_breakdown[o["status"]] += 1

    # ---- Top products (real data only: no views/conversion — there's no
    # page-view or add-to-cart event tracking in this codebase yet, so
    # those columns are simply not included rather than faked) ----
    product_agg: dict[str, dict] = {}
    for it in items:
        if not it.get("product_id"):
            continue  # pack lines are not products
        pid = it["product_id"]
        p = product_agg.setdefault(pid, {"title": it["title_snapshot"], "qty_sold": 0, "revenue": 0.0})
        p["qty_sold"] += it["quantity"]
        p["revenue"] += it["price_snapshot"] * it["quantity"]
    top_products = sorted(
        [{"product_id": pid, **v, "revenue": round(v["revenue"], 2)} for pid, v in product_agg.items()],
        key=lambda x: x["revenue"], reverse=True,
    )[:5]

    # ---- Top sellers (real data only: "rating" is an average of that
    # seller's own products' star ratings, weighted by each product's
    # review count — sellers have no rating field of their own in the
    # schema, so this is the honest equivalent, labeled as such below) ----
    seller_agg: dict[str, dict] = {}
    seller_products_seen: dict[str, dict] = {}
    for it in items:
        product = it.get("products") or {}
        sid = product.get("seller_id")
        if not sid:
            continue
        seller = product.get("sellers") or {}
        s = seller_agg.setdefault(sid, {
            "business_name": seller.get("business_name") or "Unknown seller",
            "order_ids": set(), "gmv": 0.0, "commission": 0.0,
        })
        s["order_ids"].add(it["order_id"])
        line_total = it["price_snapshot"] * it["quantity"]
        s["gmv"] += line_total
        s["commission"] += line_total * ((seller.get("commission_rate") or 0) / 100)
        seller_products_seen.setdefault(sid, {})[it["product_id"]] = (product.get("rating") or 0, product.get("rating_count") or 0)

    top_sellers = []
    for sid, s in seller_agg.items():
        ratings = seller_products_seen.get(sid, {}).values()
        weighted_sum = sum(r * c for r, c in ratings)
        weight_total = sum(c for _, c in ratings)
        avg_rating = round(weighted_sum / weight_total, 2) if weight_total else None
        top_sellers.append({
            "seller_id": sid,
            "business_name": s["business_name"],
            "orders": len(s["order_ids"]),
            "gmv": round(s["gmv"], 2),
            "commission": round(s["commission"], 2),
            "avg_product_rating": avg_rating,
        })
    top_sellers.sort(key=lambda x: x["gmv"], reverse=True)
    top_sellers = top_sellers[:5]

    # ---- Recent orders (always the freshest 10, independent of the
    # selected range — an activity feed, not a period report). Split into
    # two queries (orders, then their items) rather than one query with a
    # 3-level nested embed (orders -> order_items -> products -> sellers) —
    # PostgREST supports arbitrary embed depth in principle, but I have no
    # working example of 3-level nesting elsewhere in this codebase to
    # confirm it against, whereas the 2-level embed pattern below is the
    # same one already used (and implicitly proven) earlier in this same
    # function. Safer to reuse a known-good shape than trust an untested one. ----
    recent_orders_raw, recent_items = reads["recent"]
    sellers_by_order: dict[str, set] = defaultdict(set)
    for it in recent_items:
        name = ((it.get("products") or {}).get("sellers") or {}).get("business_name")
        if name:
            sellers_by_order[it["order_id"]].add(name)

    recent_orders = []
    for o in recent_orders_raw:
        seller_names = sellers_by_order.get(o["id"], set())
        seller_label = "Multiple sellers" if len(seller_names) > 1 else (next(iter(seller_names), "—"))
        recent_orders.append({
            "id": o["id"],
            "customer_name": (o.get("profiles") or {}).get("full_name") or "Guest",
            "seller": seller_label,
            "total": o["total"],
            "status": o["status"],
            "payment_status": o["payment_status"],
            "created_at": o["created_at"],
        })

    # ---- Marketplace health: current operational snapshot, deliberately
    # NOT affected by the `range` selector above — these are "what needs
    # attention right now" alerts, not a historical report. ----
    orders_today = reads["orders_today"]

    pending_fulfilment = sum(
        1 for it in reads["unfulfilled"]
        if (it.get("orders") or {}).get("payment_status") == "paid"
        and (it.get("orders") or {}).get("status") not in ("cancelled", "refunded")
    )

    returns_open = reads["returns_open"]
    cancelled_orders_7d = reads["cancelled_orders_7d"]
    failed_payments_7d = reads["failed_payments_7d"]

    products = reads["products"]
    low_stock = [p for p in products if p["stock_total"] > 0 and p["stock_remaining"] / p["stock_total"] < 0.15 and p["stock_remaining"] > 0]
    out_of_stock = [p for p in products if p["stock_remaining"] == 0]

    pending_seller_verification = reads["pending_seller_verification"]
    pending_product_requests = reads["pending_product_requests"]

    coupons = reads["coupons"]

    return {
        "range": range_key,
        "period": {"start": start.isoformat(), "end": end.isoformat()},
        "kpis": kpis,
        "sales_trend": sales_trend,
        "status_breakdown": dict(status_breakdown),
        "top_products": top_products,
        "top_sellers": top_sellers,
        "recent_orders": recent_orders,
        "marketplace_health": {
            "orders_today": orders_today,
            "pending_fulfilment": pending_fulfilment,
            "returns_open": returns_open,
            # NOTE: "seller cancellations" (per-actor breakdown) can't be
            # computed — the schema has no column recording who cancelled
            # an order (buyer vs seller vs admin). This is the honest
            # substitute: overall cancellations, unlabeled by actor. Adding
            # a `cancelled_by` column is a real, separate follow-up if the
            # actor breakdown specifically matters.
            "cancelled_orders_7d": cancelled_orders_7d,
            "failed_payments_7d": failed_payments_7d,
            "pending_payouts_count": len(pending_payouts),
            "low_stock_count": len(low_stock),
            "out_of_stock_count": len(out_of_stock),
            "pending_seller_verification": pending_seller_verification,
            "pending_product_requests": pending_product_requests,
        },
        "low_stock": low_stock,
        "out_of_stock": out_of_stock,
        "coupon_stats": coupons,
    }


@router.get("/orders/export.csv")
def export_orders_csv():
    sb = get_supabase()
    orders = sb.table("orders").select("*, addresses!address_id(full_name, phone, city, state)").order("created_at", desc=True).execute().data

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["order_id", "status", "payment_status", "total", "customer_name", "phone", "city", "state", "created_at"])
    for o in orders:
        addr = o.get("addresses") or {}
        writer.writerow([
            o["id"], o["status"], o["payment_status"], o["total"],
            csv_safe_cell(addr.get("full_name", "")), addr.get("phone", ""), csv_safe_cell(addr.get("city", "")), csv_safe_cell(addr.get("state", "")),
            o["created_at"],
        ])
    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=orders.csv"},
    )


@router.post("/products/price-update")
async def update_prices_by_sku(file: UploadFile = File(...), dry_run: bool = Query(False), admin_id: str = Depends(require_admin)):
    """Daily price update. CSV columns: sku, sale_price (required), mrp (optional).
    Only prices change. All-or-nothing. Use dry_run=true to preview first."""
    from app.core.price_update import price_update_from_upload
    return await price_update_from_upload(file, dry_run=dry_run, actor_id=admin_id)


@router.post("/products/import")
async def import_products_csv(file: UploadFile = File(...), admin_id: str = Depends(require_admin)):
    """Admin CSV import — same parser, mapping, validation and creation service as
    the seller CSV import (see CSV_FORMAT.md); only the actor differs."""
    content = await read_csv_upload(file)
    return import_products_from_csv(content, ActorContext.admin(admin_id))


# ---------- Delivery areas (serviceable PIN codes) ----------

class DeliveryAreaIn(BaseModel):
    pincode: str
    area_name: str
    city: str
    is_active: bool = True


class DeliveryAreaUpdate(BaseModel):
    area_name: str | None = None
    city: str | None = None
    is_active: bool | None = None


_PINCODE_RE = re.compile(r"^[0-9]{6}$")


def _normalize_areas(text: str) -> str:
    """Accepts area names separated by commas or slashes, returns them as
    'A, B, C' with blanks and duplicates removed (order kept)."""
    seen: list[str] = []
    for part in re.split(r"[,/]", text or ""):
        name = " ".join(part.split())
        if name and name.lower() not in [x.lower() for x in seen]:
            seen.append(name)
    return ", ".join(seen)


@router.get("/delivery-areas/lookup")
def lookup_pincode(pincode: str = Query(...)):
    """Fetches the post offices (areas) and district for a PIN code from the
    India Post public API, so admins don't type them by hand."""
    pin = pincode.strip()
    if not _PINCODE_RE.match(pin):
        raise HTTPException(400, "PIN code must be exactly 6 digits")
    try:
        resp = httpx.get(f"https://api.postalpincode.in/pincode/{pin}", timeout=8.0)
        data = resp.json()
    except Exception:
        raise HTTPException(502, "Couldn't reach the PIN code lookup service. Type the area names manually.")
    entry = data[0] if isinstance(data, list) and data else {}
    offices = entry.get("PostOffice") or []
    if entry.get("Status") != "Success" or not offices:
        raise HTTPException(404, "No areas found for this PIN code. Type them manually.")
    names = _normalize_areas(", ".join(o.get("Name", "") for o in offices))
    return {
        "pincode": pin,
        "city": offices[0].get("District", "") or "",
        "state": offices[0].get("State", "") or "",
        "area_name": names,
    }


@router.get("/delivery-areas")
def list_delivery_areas():
    sb = get_supabase()
    rows = (
        sb.table("serviceable_pincodes")
        .select("pincode, area_name, city, is_active")
        .order("pincode")
        .execute()
        .data
    )
    return {"items": rows}


@router.delete("/delivery-areas/{pincode}")
def delete_delivery_area(pincode: str):
    sb = get_supabase()
    try:
        res = sb.table("serviceable_pincodes").delete().eq("pincode", pincode).execute()
    except Exception:
        # Orders reference this PIN, so the database blocks the delete.
        raise HTTPException(409, "This PIN code has orders, so it can't be deleted. Turn it off instead.")
    if not res.data:
        raise HTTPException(404, "PIN code not found")
    return {"ok": True}


# ---------- Delivery slot capacity ----------

SLOT_CODES = ["within-4-hours", "09:00-12:00", "12:00-15:00", "15:00-18:00", "18:00-21:00"]


class SlotCapacityIn(BaseModel):
    pincodes: list[str]
    dates: list[str]
    slot_codes: list[str]
    capacity: int
    is_active: bool = True
    is_recommended: bool = False


@router.get("/delivery-slots")
def list_delivery_slots(
    pincode: str = Query(...),
    date_from: str = Query(...),
    date_to: str = Query(...),
):
    try:
        start = datetime.strptime(date_from, "%Y-%m-%d").date()
        end = datetime.strptime(date_to, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(400, "Dates must be YYYY-MM-DD")
    if end < start or (end - start).days > 60:
        raise HTTPException(400, "Choose a date range of up to 60 days")
    sb = get_supabase()
    rows = (
        sb.table("delivery_slot_capacity")
        .select("pincode, delivery_date, slot_code, capacity, reserved_orders, is_active, is_recommended")
        .eq("pincode", pincode.strip())
        .gte("delivery_date", start.isoformat())
        .lte("delivery_date", end.isoformat())
        .order("delivery_date")
        .order("slot_code")
        .execute()
        .data
    )
    return {"items": rows}


@router.put("/delivery-slots")
def save_delivery_slots(payload: SlotCapacityIn):
    if not payload.pincodes or not payload.dates or not payload.slot_codes:
        raise HTTPException(400, "Choose at least one PIN, date and slot")
    if payload.capacity < 0 or payload.capacity > 1000:
        raise HTTPException(400, "Capacity must be between 0 and 1000")
    bad_slots = [s for s in payload.slot_codes if s not in SLOT_CODES]
    if bad_slots:
        raise HTTPException(400, f"Unknown slot: {', '.join(bad_slots)}")
    for d in payload.dates:
        try:
            datetime.strptime(d, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(400, f"Bad date: {d}")
    if len(payload.pincodes) * len(payload.dates) * len(payload.slot_codes) > 2000:
        raise HTTPException(400, "Too many slots in one save. Do it in smaller batches.")

    rows = [
        {
            "pincode": pin.strip(),
            "delivery_date": d,
            "slot_code": s,
            "capacity": payload.capacity,
            "is_active": payload.is_active,
            "is_recommended": payload.is_recommended,
        }
        for pin in payload.pincodes
        for d in payload.dates
        for s in payload.slot_codes
    ]
    sb = get_supabase()
    try:
        sb.table("delivery_slot_capacity").upsert(rows, on_conflict="pincode,delivery_date,slot_code").execute()
    except Exception:
        raise HTTPException(400, "Could not save. Capacity can't be lower than orders already booked in a slot.")
    return {"saved": len(rows)}



# ---- Delivery localities (locality-first; PIN comes from the map lookup) ----
from typing import Optional


class LocalityIn(BaseModel):
    name: str
    city: str
    pincode: Optional[str] = None
    lat: float
    lng: float


class LocalityUpdate(BaseModel):
    is_active: bool


def _clean_locality(payload: LocalityIn) -> dict:
    name = (payload.name or "").strip()
    city = (payload.city or "").strip()
    if not name or not city:
        raise HTTPException(400, "Locality name and city are required")
    if not (-90 <= payload.lat <= 90 and -180 <= payload.lng <= 180):
        raise HTTPException(400, "Invalid coordinates")
    pin = (payload.pincode or "").strip() or None
    if pin and not _PINCODE_RE.match(pin):
        raise HTTPException(400, "PIN code must be exactly 6 digits")
    return {"name": name, "city": city, "pincode": pin, "lat": payload.lat, "lng": payload.lng}


@router.get("/delivery-localities")
def list_localities():
    sb = get_supabase()
    rows = sb.table("delivery_localities").select("*").order("city").order("name").execute().data
    return {"items": rows or []}


@router.get("/delivery-localities/search")
def search_localities(name: str, city: str = "Coimbatore"):
    """the map's matches for a typed locality name. The admin picks one."""
    name = (name or "").strip()
    if len(name) < 2 and not name.isdigit():
        return {"items": []}
    try:
        if name.isdigit() and len(name) == 6:
            # PIN search: keep only results whose postal code is exactly this PIN.
            hits = [h for h in search_places(f"{name}, India") if h.get("pincode") == name]
        else:
            hits = search_places(f"{name}, {city}, Tamil Nadu, India")
    except MapLookupError as e:
        raise HTTPException(502, str(e))
    items = [h for h in hits if "tamil nadu" in (h.get("state") or "").lower() or not h.get("state")]
    return {"items": items}


@router.get("/delivery-localities/reverse")
def reverse_spot(lat: float, lng: float):
    """Admin map click: the address and PIN at a clicked spot."""
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise HTTPException(400, "Invalid coordinates")
    try:
        return reverse_geocode(lat, lng)
    except MapLookupError as e:
        raise HTTPException(502, str(e))


@router.post("/delivery-localities")
def add_locality(payload: LocalityIn):
    row = _clean_locality(payload)
    sb = get_supabase()
    # Never trust the browser's PIN: ask the map what sits at these exact coordinates.
    try:
        spot = reverse_geocode(row["lat"], row["lng"])
    except MapLookupError as e:
        raise HTTPException(502, str(e))
    ola_pin = (spot.get("pincode") or "").strip() or None
    if row["pincode"] and ola_pin and row["pincode"] != ola_pin:
        raise HTTPException(
            400,
            f"The map places this spot in PIN {ola_pin}, not {row['pincode']}. Move the pin onto {row['name']} or correct the PIN.",
        )
    row["pincode"] = row["pincode"] or ola_pin
    if not row["pincode"]:
        raise HTTPException(400, "The map couldn't find a PIN for this spot. Move the pin onto the address and try again.")
    try:
        res = sb.table("delivery_localities").insert(row).execute()
    except Exception as e:
        if "duplicate" in str(e).lower() or "unique" in str(e).lower():
            raise HTTPException(409, f"{row['name']}, {row['city']} is already added.")
        raise
    invalidate_cache()
    if row["pincode"]:
        # Slot capacity is kept per PIN, so the PIN must exist in serviceable_pincodes.
        have = sb.table("serviceable_pincodes").select("pincode").eq("pincode", row["pincode"]).execute().data
        if not have:
            sb.table("serviceable_pincodes").insert(
                {"pincode": row["pincode"], "area_name": row["name"], "city": row["city"], "is_active": True}
            ).execute()
    return res.data[0] if res.data else row


@router.get("/delivery-slot-pins")
def slot_pins():
    """PIN codes that have at least one active locality, with their localities, for the slot page."""
    sb = get_supabase()
    rows = sb.table("delivery_localities").select("name, city, pincode").eq("is_active", True).execute().data or []
    grouped = {}
    for r in rows:
        pin = r.get("pincode")
        if not pin:
            continue
        g = grouped.setdefault(pin, {"pincode": pin, "city": r["city"], "names": []})
        g["names"].append(r["name"])
    items = [
        {"pincode": g["pincode"], "city": g["city"], "area_name": ", ".join(sorted(g["names"]))}
        for g in sorted(grouped.values(), key=lambda g: g["pincode"])
    ]
    return {"items": items}


@router.patch("/delivery-localities/{locality_id}")
def update_locality(locality_id: str, payload: LocalityUpdate):
    sb = get_supabase()
    res = sb.table("delivery_localities").update({"is_active": payload.is_active}).eq("id", locality_id).execute()
    if not res.data:
        raise HTTPException(404, "Locality not found")
    invalidate_cache()
    return res.data[0]


@router.delete("/delivery-localities/{locality_id}")
def delete_locality(locality_id: str):
    sb = get_supabase()
    sb.table("delivery_localities").delete().eq("id", locality_id).execute()
    invalidate_cache()
    return {"deleted": True}
