from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from datetime import datetime, timezone
from app.core.supabase_client import get_supabase
from app.core.rate_limit import limiter
from app.core.dates import parse_timestamp
from app.core.auth import get_optional_user_id
from app.core.coupon_rules import assert_within_customer_limit

router = APIRouter()


class CouponCheck(BaseModel):
    code: str
    subtotal: float


@router.post("/validate")
@limiter.limit("20/minute")
def validate_coupon(payload: CouponCheck, request: Request, user_id: str | None = Depends(get_optional_user_id)):
    sb = get_supabase()
    res = sb.table("coupons").select("*").eq("code", payload.code.upper()).maybe_single().execute()
    coupon = res.data
    if not coupon or not coupon["is_active"]:
        raise HTTPException(400, "Invalid coupon code")

    now = datetime.now(timezone.utc)
    # BUGFIX: was datetime.fromisoformat(coupon["valid_until"]) with no
    # normalization — PostgREST can return a trailing "Z", which
    # fromisoformat() rejects on Python < 3.11, turning any coupon with an
    # expiry date into an unhandled 500 here. orders.py already handled
    # this correctly at checkout time; this endpoint (the cart-preview
    # check) did not. See app/core/dates.py.
    if coupon.get("valid_until") and parse_timestamp(coupon["valid_until"]) < now:
        raise HTTPException(400, "This coupon has expired")

    if coupon.get("usage_limit") and coupon["times_used"] >= coupon["usage_limit"]:
        raise HTTPException(400, "This coupon has reached its usage limit")

    # F-3: for a signed-in customer, say up front that they've used this coupon
    # up. A convenience only: checkout re-checks it, atomically, in the database.
    assert_within_customer_limit(sb, coupon, user_id)

    if payload.subtotal < (coupon.get("min_order_value") or 0):
        raise HTTPException(
            400, f"Minimum order value of ₹{coupon['min_order_value']} required for this coupon"
        )

    if coupon["discount_type"] == "flat":
        discount = coupon["discount_value"]
    else:
        discount = payload.subtotal * (coupon["discount_value"] / 100)
        if coupon.get("max_discount"):
            discount = min(discount, coupon["max_discount"])

    return {
        "code": coupon["code"],
        "discount": round(max(0.0, min(float(discount), float(max(payload.subtotal, 0)))), 2),
        "discount_type": coupon["discount_type"],
    }