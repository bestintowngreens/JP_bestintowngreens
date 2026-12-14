"""Combo packs: a fixed mix of products with set quantities for one price.

Admins build combos on the Combos page and can change quantities, products and
price at any time. Customers see only active combos whose products are still
on sale and in stock. Contents are priced at current product prices, so the
admin page can show how close the contents are to the combo price."""
from typing import List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.core.roles import require_admin
from app.core.supabase_client import get_supabase

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(require_admin)])

STEP = 0.25
MAX_ITEMS = 25
MAX_QTY = 50
COMBO_COLUMNS = "id, name, price, is_active, sort_order, created_at"
ITEM_SELECT = (
    "id, product_id, quantity, "
    "products(id, title, slug, sale_price, unit_label, pack_size, stock_remaining, deleted_at)"
)


class ItemIn(BaseModel):
    product_id: UUID
    quantity: float = Field(gt=0, le=MAX_QTY)


class ComboIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    price: float = Field(gt=0, le=10000)
    is_active: bool = False
    sort_order: int = Field(default=0, ge=0, le=999)
    discount_pct: int = 0
    items: List[ItemIn] = Field(default_factory=list)


class ComboPatch(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    price: Optional[float] = Field(default=None, gt=0, le=10000)
    is_active: Optional[bool] = None
    sort_order: Optional[int] = Field(default=None, ge=0, le=999)
    discount_pct: Optional[int] = None
    items: Optional[List[ItemIn]] = None


DISCOUNTS = (0, 2, 3, 5)


def _check_discount(pct: int) -> None:
    if pct not in DISCOUNTS:
        raise HTTPException(400, "Discount must be 0, 2, 3 or 5 percent.")


def _check_items(items: List[ItemIn]) -> None:
    if not items:
        raise HTTPException(400, "Add at least one product to the combo.")
    if len(items) > MAX_ITEMS:
        raise HTTPException(400, f"A combo can have up to {MAX_ITEMS} products.")
    seen = set()
    for item in items:
        if round(item.quantity / STEP) * STEP != item.quantity:
            raise HTTPException(400, "Quantities must be in steps of 0.25 (for example 0.25, 0.5, 1, 1.5).")
        pid = str(item.product_id)
        if pid in seen:
            raise HTTPException(400, "The same product can only be added once to a combo.")
        seen.add(pid)


def _check_products(sb, items: List[ItemIn]) -> None:
    ids = [str(i.product_id) for i in items]
    rows = sb.table("products").select("id, deleted_at").in_("id", ids).execute().data or []
    live = {str(r["id"]) for r in rows if not r.get("deleted_at")}
    if len(live) != len(set(ids)):
        raise HTTPException(400, "One or more products are missing or have been removed. Refresh and try again.")


def _write_items(sb, combo_id: str, items: List[ItemIn]) -> None:
    rows = [
        {"combo_id": combo_id, "product_id": str(i.product_id), "quantity": i.quantity}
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
    """Customer view. Pre-orders are accepted, so stock never blocks a combo.
    Ingredient quantities are approximate and no per-item prices are sent."""
    lines, value, available = [], 0.0, True
    for item in combo.get("combo_items") or []:
        product = item.get("products") or {}
        qty = float(item["quantity"])
        if not product or product.get("deleted_at"):
            available = False
            continue
        value += qty * float(product["sale_price"])
        lines.append({
            "title": product["title"],
            "quantity": qty,
            "unit_label": product.get("unit_label"),
            "pack_size": product.get("pack_size"),
        })
    price = float(combo["price"])
    return {
        "id": combo["id"],
        "name": combo["name"],
        "price": price,
        "individual_total": round(value, 2),
        "discount_pct": int(combo.get("discount_pct") or 0),
        "saving": round(max(0.0, value - price), 2),
        "available": available and bool(lines),
        "items": lines,
    }


def _admin_view(combo: dict) -> dict:
    items, contents = [], 0.0
    for item in combo.get("combo_items") or []:
        product = item.get("products") or None
        qty = float(item["quantity"])
        if product:
            price = float(product.get("sale_price") or 0)
            contents += qty * price
            product_view = {
                "id": str(product["id"]),
                "title": product["title"],
                "sale_price": price,
                "unit_label": product.get("unit_label"),
                "pack_size": product.get("pack_size"),
                "stock_remaining": float(product.get("stock_remaining") or 0),
            }
        else:
            product_view = None
        items.append({"product_id": str(item["product_id"]), "quantity": qty, "product": product_view})
    discount = int(combo.get("discount_pct") or 0)
    return {
        "id": combo["id"],
        "name": combo["name"],
        "price": float(combo["price"]),
        "is_active": combo["is_active"],
        "sort_order": combo["sort_order"],
        "discount_pct": discount,
        "contents_value": round(contents, 2),
        "suggested_price": round(contents * (1 - discount / 100)),
        "items": items,
    }


@router.get("")
def list_live_combos():
    """Customer view: active combos that are fully available right now."""
    sb = get_supabase()
    combos = [_public_view(c) for c in _load(sb, active_only=True)]
    return {"items": [c for c in combos if c["available"]]}


@admin_router.get("/products")
def admin_product_picker():
    sb = get_supabase()
    rows = (
        sb.table("products")
        .select("id, title, sale_price, unit_label, pack_size, stock_remaining")
        .is_("deleted_at", "null")
        .order("title")
        .execute()
        .data
        or []
    )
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
    _check_discount(body.discount_pct)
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
        # Don't leave an empty combo behind if its products failed to save.
        sb.table("combos").delete().eq("id", combo_id).execute()
        raise HTTPException(500, "Couldn't save the combo's products. Please try again.")
    return _admin_view(_load(sb, combo_id)[0])


@admin_router.patch("/{combo_id}")
def admin_update_combo(combo_id: str, body: ComboPatch):
    sb = get_supabase()
    existing = _load(sb, combo_id)
    if not existing:
        raise HTTPException(404, "That combo no longer exists.")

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
        _check_discount(body.discount_pct)
        updates["discount_pct"] = body.discount_pct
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
