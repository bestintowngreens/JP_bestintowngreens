"""Customer support requests. Customers cannot cancel an order in the app; they
raise a request here, and the support team acts on it from the admin page."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.core.auth import get_current_user_id
from app.core.roles import require_admin
from app.core.supabase_client import get_supabase

router = APIRouter()
admin_router = APIRouter(dependencies=[Depends(require_admin)])

KINDS = {"cancel", "refund", "delivery", "other"}
STATUSES = {"open", "in_progress", "resolved"}


class SupportIn(BaseModel):
    kind: str
    order_number: Optional[str] = None
    message: str


class StatusIn(BaseModel):
    status: str


@router.post("/requests")
def create_request(payload: SupportIn, user_id: str = Depends(get_current_user_id)):
    if payload.kind not in KINDS:
        raise HTTPException(400, "Choose what your request is about.")
    message = (payload.message or "").strip()
    if not 5 <= len(message) <= 1000:
        raise HTTPException(400, "Please describe your request in 5 to 1000 characters.")
    sb = get_supabase()
    order_id = None
    number = (payload.order_number or "").strip()
    if number:
        rows = (
            sb.table("orders").select("id").eq("user_id", user_id).eq("order_number", number).limit(1).execute().data
            or []
        )
        if not rows:
            raise HTTPException(404, "We couldn't find that order on your account. Check the order number.")
        order_id = rows[0]["id"]
    row = (
        sb.table("support_requests")
        .insert({"user_id": user_id, "order_id": order_id, "kind": payload.kind, "message": message, "status": "open"})
        .execute()
        .data[0]
    )
    return {"id": row["id"], "reference": row["id"][:8].upper(), "status": row["status"]}


@router.get("/requests")
def my_requests(user_id: str = Depends(get_current_user_id)):
    rows = (
        get_supabase()
        .table("support_requests")
        .select("id, kind, status, message, created_at, order_id")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(50)
        .execute()
        .data
        or []
    )
    return {"items": rows}


@admin_router.get("/requests")
def admin_list(status: Optional[str] = None):
    q = (
        get_supabase()
        .table("support_requests")
        .select("id, user_id, order_id, kind, status, message, created_at")
        .order("created_at", desc=True)
        .limit(200)
    )
    if status in STATUSES:
        q = q.eq("status", status)
    return {"items": q.execute().data or []}


@admin_router.patch("/requests/{request_id}")
def admin_update(request_id: str, payload: StatusIn):
    if payload.status not in STATUSES:
        raise HTTPException(400, "Unknown status")
    res = get_supabase().table("support_requests").update({"status": payload.status}).eq("id", request_id).execute()
    if not res.data:
        raise HTTPException(404, "Request not found")
    return res.data[0]
