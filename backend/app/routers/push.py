from fastapi import APIRouter, Depends, HTTPException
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


class BroadcastIn(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    body: str = Field(min_length=1, max_length=240)
    url: str = Field(default="/", max_length=200)


@router.post("/subscribe")
def subscribe(body: SubscribeIn, user_id: str = Depends(get_current_user_id)):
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
def unsubscribe(body: UnsubscribeIn, user_id: str = Depends(get_current_user_id)):
    get_supabase().table("push_subscriptions").delete().eq("endpoint", body.endpoint).eq("user_id", user_id).execute()
    return {"ok": True}


@admin_router.post("/broadcast")
def broadcast(body: BroadcastIn):
    """Sends an offer or announcement to every device that turned notifications on."""
    if not push_enabled():
        raise HTTPException(503, "Notifications aren't set up yet. Add the VAPID keys on the server first.")
    if not body.url.startswith("/"):
        raise HTTPException(400, "The link must start with / (for example /combos).")
    sb = get_supabase()
    rows = sb.table("push_subscriptions").select("id, endpoint, p256dh, auth").execute().data or []
    sent = send_to_rows(sb, rows, {"title": body.title.strip(), "body": body.body.strip(), "url": body.url.strip()})
    return {"recipients": len(rows), "sent": sent}
