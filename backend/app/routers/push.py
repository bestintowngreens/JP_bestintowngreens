from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from app.core.rate_limit import limiter
from pydantic import BaseModel, Field

from app.core.auth import get_current_user_id
from app.core.push import push_enabled, send_to_rows
from app.core.roles import require_admin
from app.core.supabase_client import get_supabase

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(require_admin)])


class SubscribeIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=2000)
    keys: dict


class UnsubscribeIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=2000)


class MessageIn(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    body: str = Field(min_length=1, max_length=240)
    url: str = Field(default="/", max_length=200)


class FavouriteIn(MessageIn):
    label: str = Field(min_length=1, max_length=60)


class FavouritePatch(BaseModel):
    label: Optional[str] = Field(default=None, min_length=1, max_length=60)
    title: Optional[str] = Field(default=None, min_length=1, max_length=80)
    body: Optional[str] = Field(default=None, min_length=1, max_length=240)
    url: Optional[str] = Field(default=None, max_length=200)


class BroadcastIn(BaseModel):
    # Either send a saved message (favourite_id), or send a new one (title and body).
    favourite_id: Optional[str] = None
    title: Optional[str] = Field(default=None, max_length=80)
    body: Optional[str] = Field(default=None, max_length=240)
    url: Optional[str] = Field(default=None, max_length=200)


def _clean_url(url: Optional[str]) -> str:
    url = (url or "/").strip() or "/"
    if not url.startswith("/"):
        raise HTTPException(400, "The link must start with / (for example /combos).")
    return url


@router.post("/subscribe")
@limiter.limit("10/minute")
def subscribe(request: Request, body: SubscribeIn, user_id: str = Depends(get_current_user_id)):
    p256dh = body.keys.get("p256dh")
    auth = body.keys.get("auth")
    if not body.endpoint.startswith("https://") or not p256dh or not auth:
        raise HTTPException(400, "That notification subscription isn't valid. Try turning notifications on again.")
    get_supabase().table("push_subscriptions").upsert(
        {"user_id": user_id, "endpoint": body.endpoint, "p256dh": p256dh, "auth": auth},
        on_conflict="endpoint",
    ).execute()
    return {"ok": True}


@router.post("/unsubscribe")
@limiter.limit("10/minute")
def unsubscribe(request: Request, body: UnsubscribeIn, user_id: str = Depends(get_current_user_id)):
    get_supabase().table("push_subscriptions").delete().eq("endpoint", body.endpoint).eq("user_id", user_id).execute()
    return {"ok": True}


# ---- Saved messages (favourites) ----

@admin_router.get("/favourites")
def list_favourites():
    sb = get_supabase()
    rows = (
        sb.table("push_messages")
        .select("id, label, title, body, url, created_at")
        .eq("is_favourite", True)
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )
    return {"items": rows}


@admin_router.post("/favourites", status_code=201)
def create_favourite(body: FavouriteIn):
    sb = get_supabase()
    row = (
        sb.table("push_messages")
        .insert({
            "label": body.label.strip(),
            "title": body.title.strip(),
            "body": body.body.strip(),
            "url": _clean_url(body.url),
            "is_favourite": True,
        })
        .execute()
        .data
    )
    return row[0] if row else {"ok": True}


@admin_router.patch("/favourites/{favourite_id}")
def update_favourite(favourite_id: str, body: FavouritePatch):
    sb = get_supabase()
    updates = {}
    if body.label is not None:
        updates["label"] = body.label.strip()
    if body.title is not None:
        updates["title"] = body.title.strip()
    if body.body is not None:
        updates["body"] = body.body.strip()
    if body.url is not None:
        updates["url"] = _clean_url(body.url)
    if not updates:
        raise HTTPException(400, "Nothing to change.")
    sb.table("push_messages").update(updates).eq("id", favourite_id).eq("is_favourite", True).execute()
    return {"ok": True}


@admin_router.delete("/favourites/{favourite_id}")
def delete_favourite(favourite_id: str):
    get_supabase().table("push_messages").delete().eq("id", favourite_id).eq("is_favourite", True).execute()
    return {"ok": True}


# ---- History ----

@admin_router.get("/history")
def list_history():
    sb = get_supabase()
    rows = (
        sb.table("push_messages")
        .select("id, label, title, body, url, recipients, sent, sent_at")
        .not_.is_("sent_at", "null")
        .order("sent_at", desc=True)
        .limit(100)
        .execute()
        .data
        or []
    )
    return {"items": rows}


# ---- Sending ----

@admin_router.post("/broadcast")
def broadcast(body: BroadcastIn):
    """Sends a saved message (favourite_id) or a new one, and records it in the history."""
    if not push_enabled():
        raise HTTPException(503, "Notifications aren't set up yet. Add the VAPID keys on the server first.")
    sb = get_supabase()

    label = None
    if body.favourite_id:
        found = (
            sb.table("push_messages")
            .select("label, title, body, url")
            .eq("id", body.favourite_id)
            .eq("is_favourite", True)
            .maybe_single()
            .execute()
        )
        if not found or not found.data:
            raise HTTPException(404, "That saved message no longer exists.")
        label = found.data.get("label")
        title, text, url = found.data["title"], found.data["body"], found.data["url"]
    else:
        if not body.title or not body.title.strip() or not body.body or not body.body.strip():
            raise HTTPException(400, "Add a title and a message.")
        title, text, url = body.title.strip(), body.body.strip(), _clean_url(body.url)

    rows = sb.table("push_subscriptions").select("id, endpoint, p256dh, auth").execute().data or []
    sent = send_to_rows(sb, rows, {"title": title, "body": text, "url": url})

    sb.table("push_messages").insert({
        "label": label,
        "title": title,
        "body": text,
        "url": url,
        "is_favourite": False,
        "recipients": len(rows),
        "sent": sent,
        "sent_at": datetime.now(timezone.utc).isoformat(),
    }).execute()
    return {"recipients": len(rows), "sent": sent}
