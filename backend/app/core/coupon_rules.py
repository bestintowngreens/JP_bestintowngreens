"""Per-customer coupon cap (F-3).

coupons.per_customer_limit is the most times ONE customer may use a coupon
(NULL or 0 = no cap, like usage_limit). The AUTHORITATIVE enforcement is in
Postgres: claim_order_coupon (migration 030) counts the customer's prior uses
and refuses with COUPON_CUSTOMER_LIMIT, atomically with the global usage_limit.

This module only provides the FRIENDLY early check the API runs before it
reserves any stock, so a customer who has already used a one-time coupon is
told so in the cart instead of at payment time. It counts the same things the
SQL does, so the two agree:

  * the customer's orders that currently hold a claim on this coupon
    (orders.coupon_claimed) — unpaid orders count too, until released
  * coupon_redemptions rows for the customer and coupon (paid orders,
    including ones that predate the coupon_claimed column)

unioned by order id so an order that is in both is counted once.
"""
from fastapi import HTTPException


def customer_prior_uses(sb, coupon_id: str, user_id: str) -> int:
    claimed = (
        sb.table("orders")
        .select("id")
        .eq("coupon_id", coupon_id)
        .eq("user_id", user_id)
        .eq("coupon_claimed", True)
        .execute()
    )
    redeemed = (
        sb.table("coupon_redemptions")
        .select("order_id")
        .eq("coupon_id", coupon_id)
        .eq("user_id", user_id)
        .execute()
    )
    order_ids = {r["id"] for r in (claimed.data or [])}
    order_ids |= {r["order_id"] for r in (redeemed.data or []) if r.get("order_id")}
    return len(order_ids)


def customer_limit_message(cap: int) -> str:
    if cap == 1:
        return "You've already used this coupon."
    return f"You've already used this coupon the maximum of {cap} times."


def assert_within_customer_limit(sb, coupon: dict, user_id: str | None) -> None:
    """Raises 400 if this customer has already used the coupon up to its
    per-customer cap. A no-op when the coupon has no cap or there is no
    signed-in customer to count for (the database check still applies at
    checkout, where a customer is always known)."""
    cap = coupon.get("per_customer_limit")
    if not cap or not user_id:
        return
    if customer_prior_uses(sb, coupon["id"], user_id) >= cap:
        raise HTTPException(400, customer_limit_message(cap))
