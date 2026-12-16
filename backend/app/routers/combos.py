"""Combo packs: a mix of up to 10 products for one price.

Each product has a weight and a min/max gram range. The admin page splits the
combo price across the products in grams. Rates come from each product's sale
price and pack size, so the value updates whenever a product price changes.
Customers see only active combos. Pre-orders are accepted, so stock never
blocks a combo."""
import re
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.core.product_images import upload_product_image
from app.core.roles import require_admin
from app.core.product_visibility import is_publicly_visible
from app.core.supabase_client import get_supabase

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(require_admin)])

MAX_ITEMS = 18
MAX_FREE = 3
GRAM_STEP = 50
MAX_GRAMS = 50000
DISCOUNTS = (0, 2, 3, 5)
COMBO_COLUMNS = "id, name, price, is_active, sort_order, discount_pct, free_herbs, image_url, created_at"
ITEM_SELECT = (
    "id, product_id, grams, weight, min_grams, max_grams, is_locked, is_free, "
    "products(id, title, sale_price, unit_label, pack_size, stock_remaining, deleted_at)"
)


class ItemIn(BaseModel):
    product_id: UUID
    grams: int = Field(gt=0, le=MAX_GRAMS)
    weight: int = Field(default=2, ge=1, le=5)
    min_grams: int = Field(default=0, ge=0, le=MAX_GRAMS)
    max_grams: int = Field(default=MAX_GRAMS, ge=0, le=MAX_GRAMS)
    is_locked: bool = False
    is_free: bool = False


class ComboIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    price: float = Field(gt=0, le=10000)
    is_active: bool = False
    sort_order: int = Field(default=0, ge=0, le=999)
    discount_pct: int = 0
    free_herbs: bool = False
    items: List[ItemIn] = Field(default_factory=list)


class ComboPatch(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    price: Optional[float] = Field(default=None, gt=0, le=10000)
    is_active: Optional[bool] = None
    sort_order: Optional[int] = Field(default=None, ge=0, le=999)
    discount_pct: Optional[int] = None
    free_herbs: Optional[bool] = None
    items: Optional[List[ItemIn]] = None


def _pack_kg(pack_size: Optional[str]) -> Optional[float]:
    m = re.match(r"\s*([\d.]+)\s*(kg|g)\b", pack_size or "", re.I)
    if not m:
        return None
    value = float(m.group(1))
    return value if m.group(2).lower() == "kg" else value / 1000


def _rate_per_kg(product: dict) -> Optional[float]:
    kg = _pack_kg(product.get("pack_size"))
    if not kg:
        return None
    return float(product.get("sale_price") or 0) / kg


def _check_settings(discount_pct: int, free_herbs: bool) -> None:
    if discount_pct not in DISCOUNTS:
        raise HTTPException(400, "Discount must be 0, 2, 3 or 5 percent.")
    if free_herbs and discount_pct:
        raise HTTPException(400, "Choose either a discount or free herbs, not both.")


def _check_items(items: List[ItemIn]) -> None:
    if not items:
        raise HTTPException(400, "Add at least one product to the combo.")
    if len(items) > MAX_ITEMS:
        raise HTTPException(400, f"A combo can have up to {MAX_ITEMS} products.")
    if sum(1 for i in items if i.is_free) > MAX_FREE:
        raise HTTPException(400, f"A combo can have up to {MAX_FREE} freebies.")
    seen = set()
    for item in items:
        if item.grams % GRAM_STEP:
            raise HTTPException(400, "Amounts must be in steps of 50 g.")
        if item.min_grams % GRAM_STEP or item.max_grams % GRAM_STEP:
            raise HTTPException(400, "Min and max amounts must be in steps of 50 g.")
        if item.min_grams > item.max_grams:
            raise HTTPException(400, "A product's min amount can't be more than its max.")
        pid = str(item.product_id)
        if pid in seen:
            raise HTTPException(400, "The same product can only be added once to a combo.")
        seen.add(pid)


def _check_products(sb, items: List[ItemIn]) -> None:
    ids = [str(i.product_id) for i in items]
    rows = sb.table("products").select("id, is_active, approval_status, deleted_at").in_("id", ids).execute().data or []
    live = {str(r["id"]) for r in rows if is_publicly_visible(r)}
    if len(live) != len(set(ids)):
        raise HTTPException(400, "One or more products are not published or have been removed. Refresh and try again.")


def _write_items(sb, combo_id: str, items: List[ItemIn]) -> None:
    rows = [
        {
            "combo_id": combo_id,
            "product_id": str(i.product_id),
            "grams": i.grams,
            "weight": i.weight,
            "min_grams": i.min_grams,
            "max_grams": i.max_grams,
            "is_locked": i.is_locked,
            "is_free": i.is_free,
        }
        for i in items
    ]
    sb.table("combo_items").insert(rows).execute()


def _load(sb, combo_id: Optional[str] = None, active_only: bool = False) -> list:
    query = sb.table("combos").select(f"{COMBO_COLUMNS}, combo_items({ITEM_SELECT})")
    if combo_id:
        query = query.eq("id", combo_id)
    if active_only:
        query = query.eq("is_active", True)
    return query.order("sort_order").order("name").execute().data or []


def _public_view(combo: dict) -> dict:
    """Customer view: product names and approximate grams, no per-item prices.
    Totals are for the price comparison only."""
    lines, value, free_value, available = [], 0.0, 0.0, True
    for item in combo.get("combo_items") or []:
        product = item.get("products") or {}
        rate = _rate_per_kg(product) if product and not product.get("deleted_at") else None
        if rate is None:
            available = False
            continue
        line = round(item["grams"] / 1000 * rate, 2)
        value += line
        if item.get("is_free"):
            free_value += line
        lines.append({
            "title": product["title"],
            "grams": item["grams"],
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
            rate = _rate_per_kg(product)
            line = round(item["grams"] / 1000 * rate, 2) if rate is not None else 0.0
            contents += line
            if not item.get("is_free"):
                priced += line
            product_view = {
                "id": str(product["id"]),
                "title": product["title"],
                "sale_price": float(product.get("sale_price") or 0),
                "unit_label": product.get("unit_label"),
                "pack_size": product.get("pack_size"),
                "stock_remaining": float(product.get("stock_remaining") or 0),
                "rate_per_kg": round(rate, 2) if rate is not None else None,
            }
        items.append({
            "product_id": str(item["product_id"]),
            "grams": item["grams"],
            "weight": item["weight"],
            "min_grams": item["min_grams"],
            "max_grams": item["max_grams"],
            "is_locked": item["is_locked"],
            "is_free": item["is_free"],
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
        "contents_value": round(contents, 2),
        "priced_value": round(priced, 2),
        "suggested_price": round(priced * (1 - discount / 100)),
        "items": items,
    }


@router.get("")
def list_live_combos():
    """Customer view: active combos whose products all have a weight."""
    sb = get_supabase()
    combos = [_public_view(c) for c in _load(sb, active_only=True)]
    return {"items": [c for c in combos if c["available"]]}


@router.get("/{combo_id}")
def get_live_combo(combo_id: str):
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
    # Only published products (same rule as the storefront) can go into a combo.
    rows = [r for r in rows if is_publicly_visible(r)]
    for r in rows:
        rate = _rate_per_kg(r)
        r["rate_per_kg"] = round(rate, 2) if rate is not None else None
        # Cost to us per kg, from the market price. Used for the combo margin.
        kg = _pack_kg(r.get("pack_size"))
        mp = r.get("market_price")
        r["market_rate_per_kg"] = round(float(mp) / kg, 2) if (mp is not None and kg) else None
    return {"items": rows}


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
    _check_products(sb, body.items)
    created = (
        sb.table("combos")
        .insert({
            "name": name,
            "price": body.price,
            "is_active": body.is_active,
            "sort_order": body.sort_order,
            "discount_pct": body.discount_pct,
            "free_herbs": body.free_herbs,
        })
        .execute()
        .data
    )
    if not created:
        raise HTTPException(500, "Couldn't save the combo. Please try again.")
    combo_id = str(created[0]["id"])
    try:
        _write_items(sb, combo_id, body.items)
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
    if updates:
        updates["updated_at"] = "now()"
        sb.table("combos").update(updates).eq("id", combo_id).execute()

    if body.items is not None:
        _check_items(body.items)
        _check_products(sb, body.items)
        sb.table("combo_items").delete().eq("combo_id", combo_id).execute()
        _write_items(sb, combo_id, body.items)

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
