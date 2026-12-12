"""Order-item delivery: the single place an item becomes 'delivered'.

F-2 fix. A seller prepares an item and marks it 'packed'. Platform operations records
the delivery handoff as 'shipped'. 'delivered' is set only by someone other
than the seller:

  * the customer, confirming receipt   (POST /api/orders/items/{id}/confirm-delivery)
  * the courier, via a signed webhook  (POST /api/orders/webhooks/courier)

Both go through mark_item_delivered() below, so the rules (order must be
paid and live, item must have been shipped, exactly one payout, order
status rolls up) cannot drift between the two paths.
"""
from datetime import datetime, timezone

from fastapi import HTTPException

from app.core import error_tracking
from app.core.order_state import compute_order_rollup_status, reachable


def release_delivery_slot_for_unpaid_order(sb, order_id: str) -> None:
    """Gives back the delivery-slot capacity an UNPAID order was holding
    (cancelled or expired). release_delivery_slot is idempotent in the database.
    Bookkeeping only: a failure is captured, never raised, so it cannot block the
    cancellation or expiry it belongs to. Never call this for a paid order.
    """
    try:
        sb.rpc("release_delivery_slot", {"p_order_id": order_id}).execute()
    except Exception as e:
        error_tracking.capture(e, order_id=order_id, stage="release_delivery_slot")

# Order states in which an item may be moved through packed / shipped /
# delivered. The order must have actually been PAID (payment_status), and
# must not have left the normal flow: a 'pending' order is only a stock
# reservation awaiting payment, and 'cancelled' / 'refunded' orders are
# dead — shipping them (or marking them delivered, which creates a payout)
# would send goods, or pay the seller, for money that was never collected
# or was returned to the customer.
FULFILLABLE_ORDER_STATUSES = frozenset({"paid", "processing", "shipped", "delivered"})


def assert_order_paid_for_fulfillment(sb, order_id: str) -> None:
    """Raises 409 unless the order this item belongs to is paid and still
    live. Runs BEFORE any write (in particular before the seller_payouts
    insert), so a refused request changes nothing."""
    if not order_id:
        raise HTTPException(status_code=404, detail="Order not found")
    order = (
        sb.table("orders")
        .select("status,payment_status")
        .eq("id", order_id)
        .maybe_single()
        .execute()
    )
    if not order or not order.data:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.data.get("payment_status") != "paid":
        raise HTTPException(
            status_code=409,
            detail="This order hasn't been paid for yet, so it can't be fulfilled.",
        )
    if order.data.get("status") not in FULFILLABLE_ORDER_STATUSES:
        raise HTTPException(
            status_code=409,
            detail=f"This order is {order.data.get('status')} and can no longer be fulfilled.",
        )


def advance_order_rollup_status(sb, order_id: str) -> None:
    """Recomputes orders.status from the seller_fulfillment_status of every
    item on the order, and advances it if the items collectively imply
    more progress than the order currently shows.

    This is what makes an item update "reflect globally": orders.status
    (what the customer's Orders page and OrderStatusStepper render) is a
    live rollup over every seller's shipment on a multi-seller order, same
    as Amazon deriving 'Fully-Shipped' from every seller's own shipment
    rather than one field a single seller controls.

    Deliberately conservative:
      - Only ever moves status FORWARD (uses reachable(), never a
        same-or-earlier target) — an update to item A can't undo
        progress implied by item B.
      - Only touches orders currently 'paid', 'processing', or 'shipped'.
        A 'pending' order hasn't been paid for yet; 'cancelled' and
        'refunded' are terminal/exception states an item update should
        never silently override.
      - Uses the same compare-and-swap pattern as the payment paths in
        orders.py: the UPDATE is scoped to .eq("status", current), so if
        admin (or another concurrent update, e.g. two items finishing
        within moments of each other) already moved this order in between
        our read and write, this one quietly no-ops instead of clobbering
        that change.
    """
    order = sb.table("orders").select("status,shipped_at,delivered_at").eq("id", order_id).maybe_single().execute()
    if not order or not order.data:
        return

    current = order.data["status"]
    if current not in ("paid", "processing", "shipped"):
        return

    items = sb.table("order_items").select("seller_fulfillment_status").eq("order_id", order_id).execute()
    statuses = [i["seller_fulfillment_status"] for i in (items.data or [])]

    target = compute_order_rollup_status(statuses)
    if target is None or target == current or not reachable(current, target):
        return

    updates = {"status": target}
    if target in ("shipped", "delivered") and not order.data.get("shipped_at"):
        updates["shipped_at"] = datetime.now(timezone.utc).isoformat()
    if target == "delivered" and not order.data.get("delivered_at"):
        updates["delivered_at"] = datetime.now(timezone.utc).isoformat()

    sb.table("orders").update(updates).eq("id", order_id).eq("status", current).execute()


def mark_item_delivered(sb, order_item_id: str) -> dict:
    """Moves a SHIPPED order item to 'delivered', queues its seller payout
    (pending admin approval) and rolls the order status forward.

    Callers are responsible for having established WHO is allowed to
    trigger this (the owning customer, or a verified courier webhook).
    This function enforces WHAT must be true regardless of caller:

      - the item exists;
      - its order is paid and still live (409 otherwise);
      - the item was actually shipped first (409 otherwise) — nothing can
        jump straight from pending/packed to delivered;
      - idempotent: an already-delivered item returns
        {"already_delivered": True} and creates no second payout.

    Returns {"already_delivered": bool, "order_id": str}.
    """
    item = (
        sb.table("order_items")
        .select("*,products!inner(seller_id)")
        .eq("id", order_item_id)
        .maybe_single()
        .execute()
    )
    if not item or not item.data:
        raise HTTPException(status_code=404, detail="Order item not found")
    row = item.data
    order_id = row.get("order_id")

    if row.get("seller_fulfillment_status") == "delivered":
        return {"already_delivered": True, "order_id": order_id}

    assert_order_paid_for_fulfillment(sb, order_id)

    if row.get("seller_fulfillment_status") != "shipped":
        raise HTTPException(
            status_code=409,
            detail="This item hasn't been shipped yet, so it can't be marked delivered.",
        )

    seller_id = (row.get("products") or {}).get("seller_id")
    seller = (
        sb.table("sellers").select("commission_rate").eq("id", seller_id).maybe_single().execute()
        if seller_id else None
    )
    if not seller or not seller.data:
        raise HTTPException(status_code=409, detail="The seller for this item could not be found.")

    # Payout first, status second: if the payout insert fails for a real
    # reason the item stays 'shipped' and the caller can simply retry; the
    # UNIQUE constraint on seller_payouts.order_item_id (029) turns a
    # concurrent duplicate into a harmless no-op below.
    existing_payout = sb.table("seller_payouts").select("id").eq("order_item_id", order_item_id).execute()
    if not existing_payout.data:
        amount = row["price_snapshot"] * row["quantity"]
        commission = amount * (seller.data["commission_rate"] / 100)
        net = amount - commission
        try:
            sb.table("seller_payouts").insert({
                "seller_id": seller_id,
                "order_id": order_id,
                "order_item_id": order_item_id,
                "amount": amount,
                "commission_amount": commission,
                "net_amount": net,
                "status": "pending",
            }).execute()
        except Exception as e:
            # A genuine race lands here instead of creating a duplicate
            # payout. Anything else re-raises.
            if "duplicate key" not in str(e).lower():
                raise

    # Compare-and-swap on the status we read: if the customer's confirmation
    # and the courier webhook arrive together, exactly one of them wins.
    won = (
        sb.table("order_items")
        .update({
            "seller_fulfillment_status": "delivered",
            "delivered_at": datetime.now(timezone.utc).isoformat(),
        })
        .eq("id", order_item_id)
        .eq("seller_fulfillment_status", "shipped")
        .execute()
    )
    if not won.data:
        return {"already_delivered": True, "order_id": order_id}

    advance_order_rollup_status(sb, order_id)
    return {"already_delivered": False, "order_id": order_id}
