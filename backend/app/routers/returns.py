from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from app.core.supabase_client import get_supabase
from app.core.auth import get_current_user_id
from app.core.roles import require_admin
from app.core.notifications import send_admin_alert_email
from app.core import error_tracking

router = APIRouter()

# Fresh food: problems must be reported within 4 hours of delivery.
RETURN_WINDOW_HOURS = 4

# Only delivery problems are returnable. Change of mind and quality disputes
# are not accepted for food and groceries.
ALLOWED_RETURN_REASONS = {
    "Damaged or spoiled item",
    "Wrong item received",
    "Missing items",
}


class ReturnRequestIn(BaseModel):
    order_item_id: str
    type: str = Field(pattern="^(return|exchange)$")
    reason: str = Field(min_length=1, max_length=200)
    details: str | None = Field(default=None, max_length=2000)


@router.post("")
def create_return_request(payload: ReturnRequestIn, user_id: str = Depends(get_current_user_id)):
    # Returns are handled manually by the team. Customers can't raise a
    # return or exchange in the app.
    raise HTTPException(403, "Returns and exchanges aren't available in the app. Please contact support.")
    sb = get_supabase()  # noqa: unreachable, kept until the manual flow is built

    # Confirm the order item belongs to this user, and pull the parent
    # order's status/delivered_at to enforce eligibility — never trust
    # order_item_id alone without checking ownership through the order.
    item = (
        sb.table("order_items")
        .select("id, product_id, orders!inner(id, user_id, status, delivered_at), "
                "products(is_returnable, title)")
        .eq("id", payload.order_item_id)
        .maybe_single()
        .execute()
    )
    if not item or not item.data:
        raise HTTPException(404, "Order item not found")

    order = item.data["orders"]
    if order["user_id"] != user_id:
        raise HTTPException(403, "This order item doesn't belong to you")

    if order["status"] != "delivered":
        raise HTTPException(400, "Returns can only be requested once an order has been delivered")

    # SECURITY / CORRECTNESS FIX: previously this endpoint never looked at
    # the product at all — every delivered item, regardless of what its
    # seller had set on the product page, got the same fixed 7-day window
    # and no returnability check whatsoever. A product a seller explicitly
    # marked "no returns" could still have a return requested against it.
    # order_items.product_id is "on delete no action", so a product row
    # can never actually be hard-deleted while an order references it —
    # `products` embed being missing here shouldn't happen. Still default
    # permissively (True) rather than crash if it somehow ever is.
    product = item.data.get("products") or {}
    if not product.get("is_returnable", True):
        raise HTTPException(
            400,
            f"'{product.get('title', 'This item')}' is marked as non-returnable by the seller "
            "and can't be returned or exchanged.",
        )
    if payload.reason not in ALLOWED_RETURN_REASONS:
        raise HTTPException(400, "Please choose damaged, wrong or missing items as the reason.")

    # No delivery date means the window can't be measured. It used to skip the
    # check entirely, which left such an order returnable for ever.
    if not order.get("delivered_at"):
        raise HTTPException(400, "We can't confirm this order's delivery date yet. Please contact support to start a return.")
    delivered_at = datetime.fromisoformat(order["delivered_at"].replace("Z", "+00:00"))
    if datetime.now(timezone.utc) - delivered_at > timedelta(hours=RETURN_WINDOW_HOURS):
        raise HTTPException(400, f"Problems must be reported within {RETURN_WINDOW_HOURS} hours of delivery")

    existing = sb.table("return_requests").select("id, status").eq("order_item_id", payload.order_item_id).maybe_single().execute()
    if existing and existing.data:
        raise HTTPException(409, f"A {existing.data['status']} return request already exists for this item")

    row = {
        "order_item_id": payload.order_item_id,
        "user_id": user_id,
        "type": payload.type,
        "reason": payload.reason,
        "details": payload.details,
        "status": "requested",
    }
    res = sb.table("return_requests").insert(row).execute()

    try:
        send_admin_alert_email(
            f"New {payload.type} request",
            f"A customer requested a {payload.type} for order item {payload.order_item_id}. Reason: {payload.reason}",
        )
    except Exception as e:
        # The return request itself is already saved (res above) — a
        # customer isn't blocked by this. But if this alert silently
        # fails repeatedly, return requests could sit unnoticed well past
        # the point a customer expects a response.
        error_tracking.capture(e, order_item_id=payload.order_item_id, alert_type="new_return_request")

    return {"return_request": res.data[0] if res.data else None}


@router.get("/my")
def list_my_return_requests(user_id: str = Depends(get_current_user_id)):
    sb = get_supabase()
    res = (
        sb.table("return_requests")
        .select("*, order_items(title_snapshot, price_snapshot, quantity)")
        .eq("user_id", user_id)
        .order("requested_at", desc=True)
        .execute()
    )
    return res.data or []


# ============ Admin ============

@router.get("/admin/all")
def list_all_return_requests(status: str | None = None, admin=Depends(require_admin)):
    sb = get_supabase()
    q = sb.table("return_requests").select(
        "*, order_items(title_snapshot, price_snapshot, quantity, order_id, orders(order_number)), profiles(full_name)"
    ).order("requested_at", desc=True)
    if status:
        q = q.eq("status", status)
    return q.execute().data or []


class ReturnStatusUpdate(BaseModel):
    status: str = Field(pattern="^(approved|rejected|picked_up|completed)$")
    admin_notes: str | None = Field(default=None, max_length=2000)


@router.put("/admin/{return_id}/status")
def update_return_status(return_id: str, payload: ReturnStatusUpdate, admin=Depends(require_admin)):
    """Advances a return request. On 'approved', also nudges the parent
    order's refund_status to 'requested' so it shows up in the existing
    admin order-refund workflow (routers/admin.py) rather than living as
    a second, disconnected refund tracker — the actual Razorpay refund
    still happens through that existing flow, same as any other refund.
    """
    sb = get_supabase()
    existing = sb.table("return_requests").select("id, order_item_id").eq("id", return_id).maybe_single().execute()
    if not existing or not existing.data:
        raise HTTPException(404, "Return request not found")

    sb.table("return_requests").update({
        "status": payload.status,
        "admin_notes": payload.admin_notes,
        "updated_at": "now()",
    }).eq("id", return_id).execute()

    if payload.status == "approved":
        order_item = sb.table("order_items").select("order_id").eq("id", existing.data["order_item_id"]).maybe_single().execute()
        if order_item.data:
            order = sb.table("orders").select("refund_status").eq("id", order_item.data["order_id"]).maybe_single().execute()
            if order.data and order.data["refund_status"] == "none":
                sb.table("orders").update({"refund_status": "requested"}).eq("id", order_item.data["order_id"]).execute()

    return {"updated": True}
