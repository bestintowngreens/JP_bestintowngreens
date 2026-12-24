"""Customer custom pack builder: catalogue, server-side quote, and saving a pack to the bag.

A saved pack is stored as a combo owned by the customer, so it reuses the bag, checkout and
order records that combos already have. The server prices every line from the product's own
listed price, so the browser can't change a price.
Weight items: tier price (₹30 or ₹40) or customer grams. Bunches and pieces: whole units at the listed price.
A pack needs ₹300.00 or more.
"""
from decimal import ROUND_CEILING, Decimal
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from app.core.auth import get_current_user_id
from app.core.custom_pricing import (
    MINIMUM_BASKET,
    basket_total,
    custom_grams_price,
    fixed_unit_price,
    meets_minimum,
    tier_portion,
)
from app.core.product_visibility import is_publicly_visible
from app.core.rate_limit import limiter
from app.core.supabase_client import get_supabase
from app.routers.combos import _pack_grams

router = APIRouter()
ALLOWED_TIERS = (30, 40)
MAX_SELECTIONS = 40
MAX_UNITS = 999
PRODUCT_FIELDS = (
    "id, title, sale_price, unit_label, pack_size, stock_remaining, is_active, approval_status, deleted_at, "
    "product_images(url, is_primary)"
)


class Selection(BaseModel):
    product_id: str
    mode: Literal["tier", "grams", "units"]
    grams: Optional[int] = Field(default=None, ge=1, le=100000)
    units: Optional[int] = Field(default=None, ge=1, le=MAX_UNITS)


class QuoteIn(BaseModel):
    tier_price: int = 30
    selections: List[Selection] = Field(min_length=1, max_length=MAX_SELECTIONS)


# Temporary grouping by product name, used until product tags exist in the catalogue.
GROUP_RULES = [
    ("Greens", ["coriander", "spinach", "keerai", "mint", "curry", "methi", "fenugreek", "lettuce", "cabbage"]),
    ("Roots", ["potato", "carrot", "beetroot", "onion", "radish", "garlic", "ginger"]),
    ("Gourds", ["gourd", "pumpkin", "drumstick", "cucumber", "brinjal", "okra", "ladies"]),
]


def _group(title: str) -> str:
    t = (title or "").lower()
    for name, keys in GROUP_RULES:
        if any(k in t for k in keys):
            return name
    return "Everyday Essentials"


def _primary_image(row: dict) -> Optional[str]:
    images = row.get("product_images") or []
    primary = next((i["url"] for i in images if i.get("is_primary")), None)
    return primary or (images[0]["url"] if images else None)


def _price(sb, body: QuoteIn) -> dict:
    """Prices a pack. Raises HTTPException for anything the customer must fix."""
    if body.tier_price not in ALLOWED_TIERS:
        raise HTTPException(400, "Choose ₹30 or ₹40 per item.")
    ids = [s.product_id for s in body.selections]
    if len(set(ids)) != len(ids):
        raise HTTPException(400, "Each item can be added once. Change its amount instead.")

    rows = sb.table("products").select(PRODUCT_FIELDS).in_("id", ids).execute().data or []
    products = {str(r["id"]): r for r in rows}

    lines, prices = [], []
    for s in body.selections:
        p = products.get(s.product_id)
        stock = float((p or {}).get("stock_remaining") or 0)
        if not p or not is_publicly_visible(p) or stock <= 0:
            raise HTTPException(400, "One item in your pack is no longer available. Refresh and try again.")
        listed = Decimal(str(p["sale_price"]))
        pack_grams = _pack_grams(p.get("pack_size"))

        if pack_grams:
            if s.mode == "units":
                raise HTTPException(400, f"{p['title']} is sold by weight. Choose ₹{body.tier_price} or grams.")
            available = stock * pack_grams
            if s.mode == "tier":
                portion = tier_portion(listed, pack_grams, body.tier_price)
                grams, price = portion.grams, Decimal(portion.price)
            else:
                if s.grams is None:
                    raise HTTPException(400, f"Enter the grams for {p['title']}.")
                grams = s.grams
                price = Decimal(custom_grams_price(listed, pack_grams, grams))
            if grams > available:
                raise HTTPException(400, f"Only {int(available)} g of {p['title']} is left.")
            lines.append({"product_id": s.product_id, "title": p["title"], "mode": s.mode,
                          "grams": grams, "units": None, "price": str(price)})
        else:
            if s.mode != "units" or s.units is None:
                raise HTTPException(400, f"{p['title']} is counted in pieces or bunches. Choose how many.")
            if s.units > stock:
                raise HTTPException(400, f"Only {int(stock)} of {p['title']} is left.")
            price = fixed_unit_price(listed, s.units)
            lines.append({"product_id": s.product_id, "title": p["title"], "mode": "units",
                          "grams": None, "units": s.units, "price": str(price)})
        prices.append(price)

    total = basket_total(prices)
    qualifies = meets_minimum(total)
    shortfall = max(Decimal("0.00"), MINIMUM_BASKET - total)
    suggestion = None
    if not qualifies:
        items_needed = int((shortfall / Decimal(body.tier_price)).to_integral_value(rounding=ROUND_CEILING))
        suggestion = {
            "tier_price": body.tier_price,
            "items_needed": items_needed,
            "message": f"Add {items_needed} more at ₹{body.tier_price} to reach ₹300.",
        }
    return {
        "lines": lines,
        "total": str(total),
        "minimum": str(MINIMUM_BASKET),
        "qualifies": qualifies,
        "shortfall": str(shortfall),
        "suggestion": suggestion,
        "suggestions": [],
    }


def _nudge_items(sb, exclude: set, tier: int, limit: int = 3) -> list:
    """Weighed items the customer can add to close the gap. Each one costs exactly the tier price."""
    rows = sb.table("products").select(PRODUCT_FIELDS).is_("deleted_at", "null").order("title").limit(200).execute().data or []
    out = []
    for r in rows:
        if str(r["id"]) in exclude or not is_publicly_visible(r) or float(r.get("stock_remaining") or 0) <= 0:
            continue
        if not _pack_grams(r.get("pack_size")):
            continue
        out.append({"product_id": str(r["id"]), "title": r["title"], "image_url": _primary_image(r), "tier_price": tier})
        if len(out) >= limit:
            break
    return out


@router.get("/catalog")
@limiter.limit("60/minute")
def catalog(request: Request):
    """Items a customer can put in a pack: live products with stock on hand."""
    rows = get_supabase().table("products").select(PRODUCT_FIELDS).is_("deleted_at", "null").order("title").execute().data or []
    items = []
    for r in rows:
        if not is_publicly_visible(r) or float(r.get("stock_remaining") or 0) <= 0:
            continue
        pack_grams = _pack_grams(r.get("pack_size"))
        items.append({
            "id": str(r["id"]),
            "title": r["title"],
            "image_url": _primary_image(r),
            "sale_price": str(r["sale_price"]),
            "pack_label": r.get("pack_size") or r.get("unit_label") or "pack",
            "kind": "weight" if pack_grams else "unit",
            "pack_grams": int(pack_grams) if pack_grams else None,
            "stock": float(r.get("stock_remaining") or 0),
            "group": _group(r["title"]),
        })
    return {"items": items, "minimum": str(MINIMUM_BASKET), "tiers": list(ALLOWED_TIERS)}


@router.post("/quote")
@limiter.limit("60/minute")
def quote(request: Request, body: QuoteIn):
    """Prices a pack and, when it's short, suggests weighed items that close the gap."""
    sb = get_supabase()
    result = _price(sb, body)
    if not result["qualifies"]:
        result["suggestions"] = _nudge_items(sb, {s.product_id for s in body.selections}, body.tier_price)
    return result


@router.post("/create", status_code=201)
@limiter.limit("20/minute")
def create_pack(request: Request, body: QuoteIn, user_id: str = Depends(get_current_user_id)):
    """Saves a qualifying pack to the customer's bag. It is stored as a private combo owned by them."""
    sb = get_supabase()
    result = _price(sb, body)
    if not result["qualifies"]:
        raise HTTPException(400, "Your pack needs ₹300 or more to place an order.")

    total = float(result["total"])
    created = (
        sb.table("combos")
        .insert({
            "name": f"My pack · {len(result['lines'])} items",
            "price": total,
            "is_active": True,
            "is_custom": True,
            "owner_user_id": user_id,
            "sort_order": 0,
            "discount_pct": 0,
            "free_herbs": False,
        })
        .execute()
        .data
    )
    if not created:
        raise HTTPException(500, "Couldn't save your pack. Please try again.")
    combo_id = str(created[0]["id"])
    try:
        rows = [
            {
                "combo_id": combo_id,
                "product_id": line["product_id"],
                "units": line["units"],
                "grams": line["grams"],
                "is_free": False,
            }
            for line in result["lines"]
        ]
        sb.table("combo_items").insert(rows).execute()
    except Exception:
        sb.table("combos").delete().eq("id", combo_id).execute()
        raise HTTPException(500, "Couldn't save your pack. Please try again.")
    return {"combo_id": combo_id, "total": result["total"]}
