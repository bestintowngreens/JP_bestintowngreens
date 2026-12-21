"""Homepage promotion banners. Customers see up to three live banners; admins
add, schedule, upload images for and switch banners off from the Banners page.

A banner is live when it is switched on, has an image, and its start and end
dates (if set) include the current time. At most three can be live at once."""
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.core.product_images import upload_product_image
from app.core.roles import require_admin
from app.core.supabase_client import get_supabase

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(require_admin)])

MAX_LIVE = 3
COLUMNS = (
    "id, title, subtitle, button_text, image_url, mobile_image_url, product_id, starts_at, ends_at, "
    "sort_order, is_active, created_at, combo_id, link_path, products(slug)"
)


class PromoIn(BaseModel):
    title: str = Field(min_length=1, max_length=50)
    subtitle: Optional[str] = Field(default=None, max_length=60)
    button_text: str = Field(default="Shop now", min_length=1, max_length=30)
    product_slug: Optional[str] = Field(default=None, max_length=200)
    combo_id: Optional[str] = Field(default=None, max_length=64)
    starts_at: Optional[datetime] = None
    ends_at: Optional[datetime] = None
    link_path: Optional[str] = Field(default=None, max_length=200)
    sort_order: int = Field(default=0, ge=0, le=999)


class PromoPatch(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=50)
    subtitle: Optional[str] = Field(default=None, max_length=60)
    button_text: Optional[str] = Field(default=None, min_length=1, max_length=30)
    product_slug: Optional[str] = Field(default=None, max_length=200)
    combo_id: Optional[str] = Field(default=None, max_length=64)
    starts_at: Optional[datetime] = None
    ends_at: Optional[datetime] = None
    link_path: Optional[str] = Field(default=None, max_length=200)
    sort_order: Optional[int] = Field(default=None, ge=0, le=999)
    is_active: Optional[bool] = None


def _dump(model: BaseModel) -> dict:
    if hasattr(model, "model_dump"):
        return model.model_dump(exclude_unset=True)
    return model.dict(exclude_unset=True)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value) -> Optional[datetime]:
    if value is None or value == "":
        return None
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value


def _is_live(row: dict, now: datetime) -> bool:
    if not row.get("is_active"):
        return False
    starts = _aware(row.get("starts_at"))
    ends = _aware(row.get("ends_at"))
    if starts and starts > now:
        return False
    if ends and ends <= now:
        return False
    return True


def _check_window(starts: Optional[datetime], ends: Optional[datetime]) -> None:
    if starts and ends and ends <= starts:
        raise HTTPException(400, "The end date must be after the start date.")


def _product_id_for(sb, slug: Optional[str]) -> Optional[str]:
    slug = (slug or "").strip()
    if not slug:
        return None
    rows = sb.table("products").select("id").eq("slug", slug).limit(1).execute().data or []
    if not rows:
        raise HTTPException(
            400,
            f"No product has the link name '{slug}'. Copy it from the product's address, the part after /product/.",
        )
    return rows[0]["id"]


def _combo_id_for(sb, combo_id: Optional[str]) -> Optional[str]:
    combo_id = (combo_id or "").strip()
    if not combo_id:
        return None
    rows = sb.table("combos").select("id").eq("id", combo_id).limit(1).execute().data or []
    if not rows:
        raise HTTPException(400, "That combo no longer exists. Pick another one.")
    return rows[0]["id"]


def _ended(row: dict, now: datetime) -> bool:
    ends = _aware(row.get("ends_at"))
    return bool(ends and ends <= now)


def _open_count(sb, exclude_id: Optional[str], now: datetime) -> int:
    """Switched-on banners that have not ended yet, including ones scheduled for
    later. Counting scheduled banners stops more than MAX_LIVE going live when
    their start dates arrive."""
    rows = sb.table("promotions").select("id, is_active, ends_at").eq("is_active", True).execute().data or []
    return sum(1 for r in rows if r["id"] != exclude_id and not _ended(r, now))


def _fetch_one(sb, promo_id: str) -> dict:
    rows = sb.table("promotions").select(COLUMNS).eq("id", promo_id).limit(1).execute().data or []
    if not rows:
        raise HTTPException(404, "Banner not found")
    return rows[0]


def _public(row: dict) -> dict:
    product = row.get("products")
    if isinstance(product, list):
        product = product[0] if product else None
    combo_id = row.get("combo_id")
    slug = (product or {}).get("slug") if product else None
    link_to = row.get("link_path") or (f"/combo/{combo_id}" if combo_id else (f"/product/{slug}" if slug else None))
    return {
        "id": row["id"],
        "title": row["title"],
        "subtitle": row.get("subtitle"),
        "button_text": row.get("button_text") or "Shop now",
        "image_url": row.get("image_url"),
        "mobile_image_url": row.get("mobile_image_url"),
        "product_slug": slug,
        "combo_id": combo_id,
        "link_to": link_to,
        "starts_at": row.get("starts_at"),
        "ends_at": row.get("ends_at"),
        "sort_order": row.get("sort_order", 0),
        "is_active": row.get("is_active", False),
    }


# ---- Public ----

@router.get("")
def list_live_promotions():
    sb = get_supabase()
    now = _now()
    rows = (
        sb.table("promotions").select(COLUMNS).eq("is_active", True)
        .order("sort_order").order("created_at").execute().data
        or []
    )
    live = [r for r in rows if _is_live(r, now) and r.get("image_url")]
    return {"items": [_public(r) for r in live[:MAX_LIVE]]}


# ---- Admin ----

@admin_router.get("")
def list_all_promotions():
    sb = get_supabase()
    rows = (
        sb.table("promotions").select(COLUMNS)
        .order("sort_order").order("created_at", desc=True).execute().data
        or []
    )
    return {"items": [_public(r) for r in rows]}


def _clean_path(value: Optional[str]) -> Optional[str]:
    """A banner can link anywhere on the site, as long as it is a path inside the site."""
    if value is None or not value.strip():
        return None
    v = value.strip()
    if not v.startswith("/") or v.startswith("//") or " " in v or len(v) > 200:
        raise HTTPException(400, "Use a link inside the site, such as /shop or /category/vegetables.")
    return v


@admin_router.post("", status_code=201)
def create_promotion(payload: PromoIn):
    sb = get_supabase()
    data = _dump(payload)
    starts = _aware(data.get("starts_at"))
    ends = _aware(data.get("ends_at"))
    _check_window(starts, ends)
    if not data["title"].strip():
        raise HTTPException(400, "Add a headline for the banner.")
    row = {
        "title": data["title"].strip(),
        "subtitle": (data.get("subtitle") or "").strip() or None,
        "button_text": (data.get("button_text") or "").strip() or "Shop now",
        "product_id": None if data.get("combo_id") else _product_id_for(sb, data.get("product_slug")),
        "combo_id": _combo_id_for(sb, data.get("combo_id")),
        "starts_at": starts.isoformat() if starts else None,
        "ends_at": ends.isoformat() if ends else None,
        "sort_order": data.get("sort_order", 0),
        "link_path": _clean_path(data.get("link_path")),
        # New banners start off. Upload an image, then switch them on.
        "is_active": False,
    }
    created = sb.table("promotions").insert(row).execute().data or []
    return _public(created[0])


@admin_router.patch("/{promo_id}")
def update_promotion(promo_id: str, payload: PromoPatch):
    sb = get_supabase()
    current = _fetch_one(sb, promo_id)
    data = _dump(payload)
    updates: dict = {}

    if "title" in data and data["title"] is not None:
        if not data["title"].strip():
            raise HTTPException(400, "Add a headline for the banner.")
        updates["title"] = data["title"].strip()
    if "subtitle" in data:
        updates["subtitle"] = (data["subtitle"] or "").strip() or None
    if "button_text" in data and data["button_text"] is not None:
        updates["button_text"] = data["button_text"].strip() or "Shop now"
    if "combo_id" in data:
        updates["combo_id"] = _combo_id_for(sb, data["combo_id"])
        if updates["combo_id"]:
            updates["product_id"] = None
    if "product_slug" in data:
        updates["product_id"] = _product_id_for(sb, data["product_slug"])
        if updates["product_id"]:
            updates["combo_id"] = None
    if "link_path" in data:
        updates["link_path"] = _clean_path(data["link_path"])
        if updates["link_path"]:
            updates["combo_id"] = None
            updates["product_id"] = None
    if "sort_order" in data and data["sort_order"] is not None:
        updates["sort_order"] = data["sort_order"]
    if "starts_at" in data or "ends_at" in data:
        starts = _aware(data["starts_at"]) if "starts_at" in data else _aware(current.get("starts_at"))
        ends = _aware(data["ends_at"]) if "ends_at" in data else _aware(current.get("ends_at"))
        _check_window(starts, ends)
        updates["starts_at"] = starts.isoformat() if starts else None
        updates["ends_at"] = ends.isoformat() if ends else None
    if "is_active" in data and data["is_active"] is not None:
        updates["is_active"] = data["is_active"]

    if not updates:
        return _public(current)

    final = {**current, **updates}
    now = _now()
    if final.get("is_active") and not final.get("image_url"):
        raise HTTPException(400, "Upload an image before switching this banner on.")
    if final.get("is_active") and not _ended(final, now) and _open_count(sb, promo_id, now) >= MAX_LIVE:
        raise HTTPException(400, f"{MAX_LIVE} banners are already live or scheduled. Switch one off first.")

    sb.table("promotions").update(updates).eq("id", promo_id).execute()
    return _public(_fetch_one(sb, promo_id))


@admin_router.post("/{promo_id}/image")
async def upload_promotion_image(promo_id: str, file: UploadFile = File(...), slot: str = "desktop"):
    """slot=desktop stores the wide image; slot=mobile stores the phone image."""
    if slot not in ("desktop", "mobile"):
        raise HTTPException(400, "Image slot must be desktop or mobile.")
    sb = get_supabase()
    _fetch_one(sb, promo_id)
    url = await upload_product_image(file, owner_folder="promotions")
    column = "image_url" if slot == "desktop" else "mobile_image_url"
    sb.table("promotions").update({column: url}).eq("id", promo_id).execute()
    return {"image_url": url, "slot": slot}


@admin_router.delete("/{promo_id}")
def delete_promotion(promo_id: str):
    sb = get_supabase()
    _fetch_one(sb, promo_id)
    sb.table("promotions").delete().eq("id", promo_id).execute()
    return {"deleted": True}
