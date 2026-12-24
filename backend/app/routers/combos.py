"""Combo packs: a mix of products for one price.

Each line is one of two kinds, decided by the product's pack size:
  * Weight products (pack size in kg or g, e.g. "1 kg"): a portion in grams,
    50 g steps, up to the pack. The price is the pack price scaled to the grams.
  * Count products (pieces, bunches, packs): a whole number of units, 1 to 3.
A freebie is the smallest step of its product: 50 g, or 1 unit.
Prices come from each product's sale price, so a price change updates the combo.
Customers see only active combos. Pre-orders are accepted, so stock never blocks a combo.
"""
import re
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, Request
from app.core.rate_limit import limiter
from pydantic import BaseModel, Field

from app.core.product_images import upload_product_image
from app.core.product_visibility import is_publicly_visible
from app.core.roles import require_admin
from app.core.supabase_client import get_supabase

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(require_admin)])

MAX_ITEMS = 18
MAX_FREE = 3
MIN_UNITS = 1
MAX_UNITS = 3
WEIGHT_STEP = 50
MAX_WEIGHT_GRAMS = 1000  # any weight product can go into a combo up to this amount
MAX_GRAMS = 50000
DISCOUNTS = (0, 2, 3, 5)
COMBO_COLUMNS = "id, name, price, is_active, sort_order, discount_pct, free_herbs, image_url, category_id, created_at"
ITEM_SELECT = (
    "id, product_id, units, grams, is_free, "
    "products(id, title, sale_price, market_price, unit_label, pack_size, stock_remaining, deleted_at)"
)


class ItemIn(BaseModel):
    product_id: UUID
    units: Optional[int] = None
    grams: Optional[int] = None
    is_free: bool = False


class ComboIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    price: float = Field(gt=0, le=10000)
    is_active: bool = False
    sort_order: int = Field(default=0, ge=0, le=999)
    discount_pct: int = 0
    free_herbs: bool = False
    category_id: Optional[UUID] = None
    items: List[ItemIn] = Field(default_factory=list)


class ComboPatch(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    price: Optional[float] = Field(default=None, gt=0, le=10000)
    is_active: Optional[bool] = None
    sort_order: Optional[int] = Field(default=None, ge=0, le=999)
    discount_pct: Optional[int] = None
    free_herbs: Optional[bool] = None
    category_id: Optional[UUID] = None
    clear_category: bool = False
    items: Optional[List[ItemIn]] = None


def _pack_grams(pack_size: Optional[str]) -> Optional[float]:
    """Grams in one selling pack, when the pack size is a weight (e.g. "1 kg", "500 g")."""
    m = re.match(r"\s*([\d.]+)\s*(kg|g)\b", pack_size or "", re.I)
    if not m:
        return None
    value = float(m.group(1))
    grams = value * 1000 if m.group(2).lower() == "kg" else value
    return grams if grams > 0 else None


def _check_settings(discount_pct: int, free_herbs: bool) -> None:
    if discount_pct not in DISCOUNTS:
        raise HTTPException(400, "Discount must be 0, 2, 3 or 5 percent.")
    if free_herbs and discount_pct:
        raise HTTPException(400, "Choose either a discount or freebies, not both.")


def _check_items(items: List[ItemIn]) -> None:
    if not items:
        raise HTTPException(400, "Add at least one product to the combo.")
    if len(items) > MAX_ITEMS:
        raise HTTPException(400, f"A combo can have up to {MAX_ITEMS} products.")
    if sum(1 for i in items if i.is_free) > MAX_FREE:
        raise HTTPException(400, f"A combo can have up to {MAX_FREE} freebies.")
    seen = set()
    for item in items:
        pid = str(item.product_id)
        if pid in seen:
            raise HTTPException(400, "The same product can only be added once to a combo.")
        seen.add(pid)


def _normalize_items(sb, items: List[ItemIn]) -> list:
    """Checks every line against its product's kind and returns the rows to store."""
    ids = [str(i.product_id) for i in items]
    found = (
        sb.table("products")
        .select("id, is_active, approval_status, deleted_at, pack_size, unit_label")
        .in_("id", ids)
        .execute()
        .data
        or []
    )
    products = {str(r["id"]): r for r in found}
    rows = []
    for item in items:
        product = products.get(str(item.product_id))
        if not product or not is_publicly_visible(product):
            raise HTTPException(400, "One or more products are not published or have been removed. Refresh and try again.")
        pack_grams = _pack_grams(product.get("pack_size"))
        if pack_grams:
            if item.is_free:
                grams, units = WEIGHT_STEP, None
            else:
                if item.units is not None:
                    raise HTTPException(400, f"{product['pack_size']} products are set in grams, not units.")
                if item.grams is None or item.grams < 1:
                    raise HTTPException(400, "Weight amounts must be at least 1 g.")
                if item.grams > MAX_WEIGHT_GRAMS:
                    raise HTTPException(400, f"A weight amount can be up to {MAX_WEIGHT_GRAMS} g.")
                grams, units = item.grams, None
        else:
            if item.grams is not None:
                raise HTTPException(400, "This product is counted in units, not grams.")
            if item.is_free:
                units, grams = MIN_UNITS, None
            else:
                if item.units is None or not (MIN_UNITS <= item.units <= MAX_UNITS):
                    raise HTTPException(400, f"Each piece or bunch is {MIN_UNITS} to {MAX_UNITS} units.")
                units, grams = item.units, None
        rows.append({"product_id": str(item.product_id), "units": units, "grams": grams, "is_free": item.is_free})
    return rows


def _write_items(sb, combo_id: str, rows: list) -> None:
    sb.table("combo_items").insert([{"combo_id": combo_id, **row} for row in rows]).execute()


def _load(sb, combo_id: Optional[str] = None, active_only: bool = False, include_custom: bool = False) -> list:
    query = sb.table("combos").select(f"{COMBO_COLUMNS}, combo_items({ITEM_SELECT})")
    if combo_id:
        query = query.eq("id", combo_id)
    if active_only:
        query = query.eq("is_active", True)
    if not include_custom:
        query = query.eq("is_custom", False)
    return query.order("sort_order").order("name").execute().data or []


def owner_allows(combo: dict, user_id: str) -> bool:
    """Custom packs belong to the customer who made them. Everything else is public."""
    return not combo.get("is_custom") or str(combo.get("owner_user_id") or "") == str(user_id)



def _line_value(item: dict, product: dict) -> float:
    price = float(product.get("sale_price") or 0)
    if item.get("grams"):
        pack_grams = _pack_grams(product.get("pack_size")) or WEIGHT_STEP
        return round(item["grams"] / pack_grams * price, 2)
    return round(int(item.get("units") or 0) * price, 2)


def _line_label(item: dict, product: dict) -> str:
    if item.get("grams"):
        return f"{item['grams']} g"
    return f"{int(item.get('units') or 0)} × {product.get('unit_label') or 'pack'}"


def _public_view(combo: dict) -> dict:
    """Customer view: product names and amounts, no per-item prices. Totals are for the price comparison only."""
    lines, value, free_value, available = [], 0.0, 0.0, True
    for item in combo.get("combo_items") or []:
        product = item.get("products") or {}
        if not product or product.get("deleted_at"):
            available = False
            continue
        line = _line_value(item, product)
        value += line
        if item.get("is_free"):
            free_value += line
        lines.append({
            "title": product["title"],
            "label": _line_label(item, product),
            "grams": item.get("grams"),
            "is_free": bool(item.get("is_free")),
        })
    price = float(combo["price"])
    return {
        "id": combo["id"],
        "name": combo["name"],
        "image_url": combo.get("image_url"),
        "price": price,
        "individual_total": round(value, 2),
        "free_herb_value": round(free_value, 2),
        "discount_pct": int(combo.get("discount_pct") or 0),
        "free_herbs": bool(combo.get("free_herbs")),
        "saving": round(max(0.0, value - price), 2),
        "available": available and bool(lines),
        "items": lines,
    }


def _admin_view(combo: dict) -> dict:
    items, contents, priced = [], 0.0, 0.0
    for item in combo.get("combo_items") or []:
        product = item.get("products") or None
        product_view = None
        if product:
            line = _line_value(item, product)
            contents += line
            if not item.get("is_free"):
                priced += line
            mp = product.get("market_price")
            product_view = {
                "id": str(product["id"]),
                "title": product["title"],
                "sale_price": float(product.get("sale_price") or 0),
                "market_price": float(mp) if mp is not None else None,
                "unit_label": product.get("unit_label"),
                "pack_size": product.get("pack_size"),
                "pack_grams": _pack_grams(product.get("pack_size")),
                "stock_remaining": float(product.get("stock_remaining") or 0),
            }
        items.append({
            "product_id": str(item["product_id"]),
            "units": item.get("units"),
            "grams": item.get("grams"),
            "label": _line_label(item, product) if product else "",
            "is_free": bool(item.get("is_free")),
            "product": product_view,
        })
    discount = int(combo.get("discount_pct") or 0)
    return {
        "id": combo["id"],
        "name": combo["name"],
        "image_url": combo.get("image_url"),
        "price": float(combo["price"]),
        "is_active": combo["is_active"],
        "sort_order": combo["sort_order"],
        "discount_pct": discount,
        "free_herbs": bool(combo.get("free_herbs")),
        "category_id": combo.get("category_id"),
        "contents_value": round(contents, 2),
        "priced_value": round(priced, 2),
        "suggested_price": round(priced * (1 - discount / 100)),
        "items": items,
    }


def _category_id_for(sb, slug: str) -> Optional[str]:
    rows = sb.table("categories").select("id").eq("slug", slug).limit(1).execute().data or []
    return str(rows[0]["id"]) if rows else None


@router.get("")
@limiter.limit("60/minute")
def list_live_combos(request: Request, category_slug: Optional[str] = None):
    """Customer view: active combos whose products are all still on sale.
    Pass category_slug to get only the combos filed under that category."""
    sb = get_supabase()
    rows = _load(sb, active_only=True)
    if category_slug:
        cat_id = _category_id_for(sb, category_slug)
        rows = [r for r in rows if cat_id and str(r.get("category_id") or "") == cat_id]
    combos = [_public_view(c) for c in rows]
    return {"items": [c for c in combos if c["available"]]}


@router.get("/search")
@limiter.limit("30/minute")
def search_live_combos(request: Request, q: str = Query(..., min_length=1, max_length=200), limit: int = Query(12, ge=1, le=50)):
    """Live combos whose name, or whose category name, contains the search text."""
    sb = get_supabase()
    needle = q.strip().lower()
    category_names = {str(c["id"]): c["name"] for c in (sb.table("categories").select("id, name").execute().data or [])}
    out = []
    for c in _load(sb, active_only=True):
        category_name = category_names.get(str(c.get("category_id") or ""), "")
        if needle in c["name"].lower() or needle in category_name.lower():
            view = _public_view(c)
            if view["available"]:
                out.append(view)
    return {"items": out[:limit], "query": q}


@router.get("/{combo_id}")
@limiter.limit("120/minute")
def get_live_combo(request: Request, combo_id: str):
    """Customer view of one combo. Returns 404 when it is off or unavailable."""
    sb = get_supabase()
    rows = _load(sb, combo_id)
    if not rows or not rows[0]["is_active"]:
        raise HTTPException(404, "This combo isn't available right now.")
    view = _public_view(rows[0])
    if not view["available"]:
        raise HTTPException(404, "This combo isn't available right now.")
    return view


@admin_router.get("/products")
def admin_product_picker():
    """Only published products can go into a combo (same rule as the storefront)."""
    sb = get_supabase()
    rows = (
        sb.table("products")
        .select("id, title, sale_price, market_price, unit_label, pack_size, stock_remaining, is_active, approval_status, deleted_at")
        .is_("deleted_at", "null")
        .order("title")
        .execute()
        .data
        or []
    )
    return {"items": [r for r in rows if is_publicly_visible(r)]}


@admin_router.get("")
def admin_list_combos():
    sb = get_supabase()
    return {"items": [_admin_view(c) for c in _load(sb)]}


@admin_router.post("", status_code=201)
def admin_create_combo(body: ComboIn):
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Give the combo a name.")
    _check_settings(body.discount_pct, body.free_herbs)
    _check_items(body.items)
    sb = get_supabase()
    rows = _normalize_items(sb, body.items)
    created = (
        sb.table("combos")
        .insert({
            "name": name,
            "price": body.price,
            "is_active": body.is_active,
            "sort_order": body.sort_order,
            "discount_pct": body.discount_pct,
            "free_herbs": body.free_herbs,
            "category_id": str(body.category_id) if body.category_id else None,
        })
        .execute()
        .data
    )
    if not created:
        raise HTTPException(500, "Couldn't save the combo. Please try again.")
    combo_id = str(created[0]["id"])
    try:
        _write_items(sb, combo_id, rows)
    except Exception:
        sb.table("combos").delete().eq("id", combo_id).execute()
        raise HTTPException(500, "Couldn't save the combo's products. Please try again.")
    return _admin_view(_load(sb, combo_id)[0])


@admin_router.patch("/{combo_id}")
def admin_update_combo(combo_id: str, body: ComboPatch):
    sb = get_supabase()
    existing = _load(sb, combo_id)
    if not existing:
        raise HTTPException(404, "That combo no longer exists.")
    current = existing[0]

    discount = body.discount_pct if body.discount_pct is not None else int(current.get("discount_pct") or 0)
    herbs = body.free_herbs if body.free_herbs is not None else bool(current.get("free_herbs"))
    if body.discount_pct is not None or body.free_herbs is not None:
        _check_settings(discount, herbs)

    rows = None
    if body.items is not None:
        _check_items(body.items)
        rows = _normalize_items(sb, body.items)

    updates = {}
    if body.name is not None:
        if not body.name.strip():
            raise HTTPException(400, "Give the combo a name.")
        updates["name"] = body.name.strip()
    if body.price is not None:
        updates["price"] = body.price
    if body.is_active is not None:
        updates["is_active"] = body.is_active
    if body.sort_order is not None:
        updates["sort_order"] = body.sort_order
    if body.discount_pct is not None:
        updates["discount_pct"] = discount
    if body.free_herbs is not None:
        updates["free_herbs"] = herbs
    if body.category_id is not None:
        updates["category_id"] = str(body.category_id)
    if body.clear_category:
        updates["category_id"] = None
    if updates:
        updates["updated_at"] = "now()"
        sb.table("combos").update(updates).eq("id", combo_id).execute()

    if rows is not None:
        sb.table("combo_items").delete().eq("combo_id", combo_id).execute()
        _write_items(sb, combo_id, rows)

    return _admin_view(_load(sb, combo_id)[0])


@admin_router.delete("/{combo_id}")
def admin_delete_combo(combo_id: str):
    sb = get_supabase()
    sb.table("combos").delete().eq("id", combo_id).execute()
    return {"ok": True}


@admin_router.post("/{combo_id}/image")
async def upload_combo_image(combo_id: str, file: UploadFile = File(...)):
    """Upload the picture shown on the combo card and its page."""
    sb = get_supabase()
    url = await upload_product_image(file, owner_folder="combos")
    sb.table("combos").update({"image_url": url}).eq("id", combo_id).execute()
    return {"image_url": url}
