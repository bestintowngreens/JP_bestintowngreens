import hmac
import hashlib
import json
import razorpay
from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, Depends, HTTPException, Request, Header
from uuid import UUID
from pydantic import BaseModel, Field
from app.core.service_area import locate
from app.core.supabase_client import get_supabase
from app.core.auth import get_current_user_id
from app.core.config import settings
from app.core.notifications import send_new_order_email, send_order_confirmation_email, send_admin_alert_email
from app.core.order_state import assert_valid_transition, CUSTOMER_CANCELLABLE_FROM
from app.core.delivery import mark_item_delivered, release_delivery_slot_for_unpaid_order
from app.core.coupon_rules import assert_within_customer_limit, customer_limit_message
from app.core import error_tracking
from app.core.product_visibility import is_publicly_visible
from app.core.product_service import restore_order_stock
from app.core.rate_limit import limiter
from app.core.dates import parse_timestamp

# ---- Delivery rules (India time) ----
# Keep these in step with frontend/src/lib/pricing.ts.
MIN_ORDER_VALUE = 99        # minimum basket subtotal, in ₹
FREE_DELIVERY_MIN = 499     # basket subtotal at which delivery is free, in ₹
DELIVERY_FEE = 49           # charged below FREE_DELIVERY_MIN, in ₹
PACKING_FEE = 10            # packing and handling, charged on every order, in ₹
SAME_DAY_LEAD_MIN = 60      # a same-day slot must start at least this many minutes from now
SAME_DAY_CLOSE_HOUR, SAME_DAY_CLOSE_MIN = 23, 59  # same-day orders close at 11:59 PM


def slot_is_bookable_today(slot: str, india_now) -> bool:
    """True when a slot on today's date is still open for booking."""
    if (india_now.hour, india_now.minute) >= (SAME_DAY_CLOSE_HOUR, SAME_DAY_CLOSE_MIN):
        return False
    start_minutes = int(slot[:2]) * 60 + int(slot[3:5])
    now_minutes = india_now.hour * 60 + india_now.minute
    return start_minutes >= now_minutes + SAME_DAY_LEAD_MIN


router = APIRouter()

# How long a stock reservation holds before it's eligible for release by
# /release-expired-reservations if payment never completes. Amazon/
# Flipkart-style checkouts typically use 10-15 minutes.
RESERVATION_MINUTES = 15


def _to_paise(amount) -> int:
    """Rupees -> whole paise, rounded (not truncated): 19.99 * 100 is
    1998.9999999999998 in floating point, and int() of that is one paisa short."""
    from decimal import Decimal, ROUND_HALF_UP
    return int((Decimal(str(amount)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _secret_matches(provided: str, expected: str) -> bool:
    """Constant-time comparison for scheduler secrets (plain == leaks timing)."""
    return bool(expected) and hmac.compare_digest((provided or "").encode(), expected.encode())

# Lazy-init Razorpay client so missing keys don't crash import-time
_razorpay_client = None

def get_razorpay_client():
    global _razorpay_client
    if _razorpay_client is None:
        if not settings.RAZORPAY_KEY_ID or not settings.RAZORPAY_KEY_SECRET:
            raise HTTPException(503, "Payment gateway is not configured. Please contact support.")
        _razorpay_client = razorpay.Client(auth=(settings.RAZORPAY_KEY_ID, settings.RAZORPAY_KEY_SECRET))
    return _razorpay_client


PACK_SLOT = "09:00-12:00"


def _pack_delivery_date(india_now: datetime):
    """Packs go out tomorrow morning if ordered before 11:59 PM IST, else the morning after."""
    cutoff = india_now.replace(hour=23, minute=59, second=0, microsecond=0)
    return (india_now + timedelta(days=1 if india_now < cutoff else 2)).date()


class OrderItemIn(BaseModel):
    product_id: str
    quantity: int
    # NOTE: title_snapshot / price_snapshot are intentionally NOT accepted
    # from the client anymore. They used to be, which meant a modified
    # request body could set any price it wanted for the order total.
    # The backend now looks both up from the products table itself.


class PackLineIn(BaseModel):
    combo_id: str
    quantity: int = Field(default=1, ge=1)


class CreateOrderIn(BaseModel):
    address_id: str
    items: list[OrderItemIn]
    # Packs (combos) are pre-order lines. Any pack in an order makes the whole order
    # a 'tomorrow morning' delivery (see _pack_delivery_date).
    packs: list[PackLineIn] = []
    coupon_code: str | None = None
    delivery_mode: str = "scheduled"
    delivery_date: str | None = None
    delivery_slot: str | None = "09:00-12:00"
    is_preorder: bool = False
    # NOTE: shipping_fee is intentionally NOT accepted from the client
    # anymore either — create_order() below is the only source of this value.
    # A field used to live here and be trusted as-is; a modified request
    # body could set it to anything, including a negative number to shrink
    # the total. Kept accepted-but-ignored (rather than removed outright)
    # only so an old cached frontend bundle sending it doesn't 422.
    shipping_fee: float = 0
    # NOTE: `discount` used to be accepted directly from the client and
    # trusted as-is. It's now always recomputed server-side from the
    # coupon's real discount_type/discount_value/max_discount — see
    # _calculate_coupon_discount() below. A client can no longer just
    # send an arbitrary discount amount.


def _get_active_coupon(sb, code: str) -> dict:
    """Fetches and validates a coupon by code. Raises HTTPException if invalid."""
    from datetime import datetime, timezone

    c = (
        sb.table("coupons")
        # "*" (not a column list) so per_customer_limit, added by migration 030,
        # is picked up when present and simply absent before it is applied —
        # the API can be deployed a moment before the migration without
        # breaking every coupon checkout.
        .select("*")
        .eq("code", code.upper())
        .maybe_single()
        .execute()
    )
    if not c.data:
        raise HTTPException(400, f"Coupon '{code}' not found")
    coupon = c.data
    if not coupon["is_active"]:
        raise HTTPException(400, "This coupon is no longer active")
    if coupon.get("valid_until") and parse_timestamp(coupon["valid_until"]) < datetime.now(timezone.utc):
        raise HTTPException(400, "This coupon has expired")
    if coupon.get("usage_limit") and coupon["times_used"] >= coupon["usage_limit"]:
        raise HTTPException(400, "This coupon has reached its usage limit")
    return coupon


def _calculate_coupon_discount(coupon: dict, subtotal: float) -> float:
    """Recomputes the discount amount server-side from the coupon's actual
    rules. Never trust a discount figure sent by the client — see the
    identical logic previously duplicated (and trusted client-side) in
    coupons.py's /validate endpoint, now the single source of truth.
    """
    if subtotal < (coupon.get("min_order_value") or 0):
        raise HTTPException(400, f"Minimum order value of \u20b9{coupon['min_order_value']} required for this coupon")

    if coupon["discount_type"] == "flat":
        discount = coupon["discount_value"]
    else:
        discount = subtotal * (coupon["discount_value"] / 100)
        if coupon.get("max_discount"):
            discount = min(discount, coupon["max_discount"])
    # A coupon can never take more than the goods cost (a flat ₹500 off a ₹300 order).
    return round(max(0.0, min(float(discount), float(subtotal))), 2)


def _release_coupon(sb, order_id: str) -> None:
    """Gives back the coupon use an unpaid order was holding (cancelled,
    expired, or failed to start). Idempotent in the database
    (release_order_coupon, migration 028): releasing twice, or an order that
    never held a claim, changes nothing. Bookkeeping only, so it never raises
    - a failure here must not block the cancellation/expiry it belongs to.
    """
    try:
        sb.rpc("release_order_coupon", {"p_order_id": order_id}).execute()
    except Exception as e:
        error_tracking.capture(e, order_id=order_id, stage="release_order_coupon")


def _require_own_address(sb, address_id: str, user_id: str) -> dict:
    """The delivery address on an order must be one of the AUTHENTICATED
    customer's own saved addresses.

    address_id comes from the request body, so it is untrusted. It used to
    be written straight onto the order, which let a customer attach
    another customer's saved address (name, phone, street) to their own
    order. The lookup is scoped by user_id, so an address that exists but
    belongs to someone else is indistinguishable from one that doesn't
    exist: same status, same message, nothing about it is revealed.
    """
    row = (
        sb.table("addresses")
        .select("id,pincode,lat,lng")
        .eq("id", address_id)
        .eq("user_id", user_id)
        .is_("deleted_at", "null")
        .maybe_single()
        .execute()
    )
    # maybe_single().execute() returns None (not an empty response) when
    # zero rows match, so guard both.
    if not row or not row.data:
        raise HTTPException(400, "Please choose a valid delivery address")
    return row.data


def _enforce_checkout_limits(sb, items, user_id: str) -> None:
    """Bounds how much stock one customer can hold with unpaid orders.

    create_order reserves stock BEFORE payment, so without limits a single
    logged-in account could loop the endpoint and lock every product for
    RESERVATION_MINUTES at a time. Three checks, all cheap and all run before
    anything with a side effect:
      * lines per order          (MAX_ORDER_LINES)
      * units per product (MAX_QTY_PER_LINE), summed across duplicate
        lines so splitting a quantity over several lines does not dodge it
      * unpaid orders in flight   (MAX_OPEN_PENDING_ORDERS)
    Limits are read from settings so they can be tuned per deployment.
    """
    if len(items) > settings.MAX_ORDER_LINES:
        raise HTTPException(
            400,
            f"An order can have at most {settings.MAX_ORDER_LINES} different items. "
            "Please split it into smaller orders.",
        )

    per_line: dict[tuple, int] = {}
    for it in items:
        per_line[it.product_id] = per_line.get(it.product_id, 0) + max(it.quantity, 0)
    if any(qty > settings.MAX_QTY_PER_LINE for qty in per_line.values()):
        raise HTTPException(
            400,
            f"You can order at most {settings.MAX_QTY_PER_LINE} of one item at a time.",
        )

    cap = settings.MAX_OPEN_PENDING_ORDERS
    if cap and cap > 0:
        now = datetime.now(timezone.utc).isoformat()
        # "Open" = still holding a reservation: unpaid (or payment failed, which
        # keeps the hold until it expires) and not yet past reserved_until.
        open_orders = (
            sb.table("orders")
            .select("id")
            .eq("user_id", user_id)
            .eq("status", "pending")
            .in_("payment_status", ["pending", "failed"])
            .gt("reserved_until", now)
            .limit(cap)
            .execute()
        )
        if len(open_orders.data or []) >= cap:
            raise HTTPException(
                429,
                "You already have unpaid orders in progress. Please complete or "
                "cancel them from My Orders before starting a new one.",
            )


@router.post("")
@limiter.limit("10/minute")
def create_order(request: Request, payload: CreateOrderIn, user_id: str = Depends(get_current_user_id)):
    """Creates a pending order + a Razorpay order for the frontend checkout widget.

    Security note: every price used in the total comes from the `products`
    table, looked up here, server-side. Nothing about the order amount is
    ever taken from the request body — a modified client request can no
    longer change what gets charged.

    Stock note: stock is reserved (atomically decremented via the
    decrement_stock() Postgres function) right here at order-creation
    time, not later at payment-verification time. This closes a race
    window where two concurrent checkouts for the last unit could both
    pass a plain "is there enough stock" check before either had actually
    committed to buying it. The reservation expires after
    RESERVATION_MINUTES if payment never completes — see
    /release-expired-reservations below.
    """
    sb = get_supabase()

    if not payload.items and not payload.packs:
        raise HTTPException(400, "Your cart is empty")

    # Ownership of the delivery address is checked BEFORE anything with a
    # side effect (stock reservation, order rows, the Razorpay order), so a
    # rejected request leaves nothing behind to clean up.
    address = _require_own_address(sb, payload.address_id, user_id)
    address_id = address["id"]
    # The exact spot must lie inside the 5 km service area, not only the PIN.
    if address.get("lat") is None or address.get("lng") is None:
        raise HTTPException(400, "Please pin your exact delivery location on the map before checkout.")
    if not locate(sb, float(address["lat"]), float(address["lng"]))["serviceable"]:
        raise HTTPException(400, "Sorry, this location is outside our delivery area.")

    if payload.packs:
        # Packs are delivered tomorrow morning: orders placed before 11:59 PM IST go out
        # tomorrow, later orders the morning after. This replaces the customer's date and slot.
        payload.delivery_mode = "scheduled"
        payload.delivery_slot = PACK_SLOT
        payload.delivery_date = _pack_delivery_date(datetime.now(timezone(timedelta(hours=5, minutes=30)))).isoformat()
        payload.is_preorder = True

    if payload.delivery_mode not in {"express", "same_day", "scheduled"}:
        raise HTTPException(400, "Please choose a valid delivery option.")
    # Admin's global ordering switches (delivery_settings, one row). Coverage is the
    # 5 km locality area checked above; PIN codes are not used for any of this.
    settings_row = (
        sb.table("delivery_settings")
        .select("accepting_orders,express_enabled,same_day_enabled,scheduled_enabled")
        .eq("id", 1)
        .maybe_single()
        .execute()
    )
    switches = settings_row.data if settings_row and settings_row.data else {}
    if switches.get("accepting_orders") is not True:
        raise HTTPException(400, "We're not accepting orders right now. Please try again later.")
    if payload.delivery_mode == "express" and switches.get("express_enabled") is not True:
        raise HTTPException(400, "Express delivery is not available right now. Please choose a delivery slot.")
    if payload.delivery_mode == "same_day" and switches.get("same_day_enabled") is not True:
        raise HTTPException(400, "Same-day delivery is not available right now. Please choose a delivery slot.")
    if payload.delivery_mode == "scheduled" and switches.get("scheduled_enabled") is not True:
        raise HTTPException(400, "Delivery slots are paused right now. Please try again later.")
    india_now = datetime.now(timezone(timedelta(hours=5, minutes=30)))
    india_today = india_now.date()
    if payload.delivery_mode in {"express", "same_day"} and not payload.delivery_date:
        raise HTTPException(400, "Please choose a delivery date.")
    if payload.delivery_date:
        try:
            from datetime import date
            chosen_date = date.fromisoformat(payload.delivery_date)
        except ValueError:
            raise HTTPException(400, "Please choose a valid delivery date.")
        if chosen_date < india_today:
            raise HTTPException(400, "Delivery date cannot be in the past.")
        if payload.delivery_mode in {"express", "same_day"} and chosen_date != india_today:
            raise HTTPException(400, "Express and same-day delivery must be selected for today.")
    valid_slots = {"09:00-12:00", "12:00-15:00", "15:00-18:00", "18:00-21:00"}
    if payload.delivery_mode == "same_day" and payload.delivery_slot not in valid_slots:
        raise HTTPException(400, "Please choose a valid same-day delivery slot.")
    if payload.delivery_mode == "same_day" and payload.delivery_slot:
        if not slot_is_bookable_today(payload.delivery_slot, india_now):
            raise HTTPException(400, "That slot is too soon. Please choose a later slot or a future date.")
    if payload.delivery_mode == "express" and payload.delivery_slot != "within-4-hours":
        raise HTTPException(400, "Please choose the express delivery option.")
    if payload.delivery_mode == "scheduled" and payload.delivery_slot not in valid_slots:
        raise HTTPException(400, "Please choose a valid delivery slot.")
    if payload.delivery_mode == "scheduled" and (not payload.delivery_date or payload.delivery_date <= india_today.isoformat()):
        raise HTTPException(400, "Scheduled delivery starts tomorrow at the earliest. Please choose a date from tomorrow onward.")
    if payload.delivery_mode == "scheduled" and payload.delivery_date == india_today.isoformat() and payload.delivery_slot:
        if not slot_is_bookable_today(payload.delivery_slot, india_now):
            raise HTTPException(400, "That slot is too soon. Please choose a later slot or a future date.")
    if payload.is_preorder and (payload.delivery_mode != "scheduled" or not payload.delivery_date or payload.delivery_date <= india_today.isoformat()):
        raise HTTPException(400, "Preorders must be scheduled for a future date.")
    if payload.delivery_mode == "express" and payload.is_preorder:
        raise HTTPException(400, "Express delivery cannot be selected for a preorder.")

    # Cheap abuse limits, also before any side effect (see the helper).
    _enforce_checkout_limits(sb, payload.items, user_id)

    # Fetch authoritative price/title for every item — never trust the
    # client for these. This loop does NOT reserve stock yet; it's a
    # fast, friendly pre-check so a customer sees "out of stock" errors
    # immediately without waiting on the atomic reservation step, which
    # is what actually enforces it below.
    verified_items = []
    subtotal = 0.0
    shipping_charges: list[float] = []
    for item in payload.items:
        if item.quantity < 1:
            raise HTTPException(400, "Quantity must be at least 1")

        product_id = item.product_id
        product = (
            sb.table("products")
            .select("title, sale_price, stock_remaining, is_active, approval_status, seller_id, dispatch_hours, deleted_at, pack_size, unit_label, shipping_charge")
            .eq("id", product_id)
            .maybe_single()
            .execute()
        )
        if not product or not product.data:
            raise HTTPException(400, f"Product not found: {item.product_id}")
        if not is_publicly_visible(product.data):
            raise HTTPException(400, f"'{product.data['title']}' is no longer available")
        if product.data["stock_remaining"] < item.quantity:
            raise HTTPException(
                400,
                f"Insufficient stock for '{product.data['title']}'. Only {product.data['stock_remaining']} left."
            )

        real_price = float(product.data["sale_price"])
        subtotal += real_price * item.quantity
        shipping_charges.append(float(product.data.get("shipping_charge") or 0))
        verified_items.append(
            {
                "product_id": product_id,
                "title_snapshot": product.data["title"],
                "price_snapshot": real_price,
                "quantity": item.quantity,
                "pack_size_snapshot": product.data.get("pack_size"),
                "unit_label_snapshot": product.data.get("unit_label"),
            }
        )

    from app.routers.combos import _load, _public_view, owner_allows
    merged_packs: dict[str, int] = {}
    for pack in payload.packs:
        try:
            pack_id = str(UUID(pack.combo_id))
        except ValueError:
            raise HTTPException(400, "A pack in your bag is not valid. Please update your bag.")
        merged_packs[pack_id] = merged_packs.get(pack_id, 0) + pack.quantity
    if len(payload.items) + len(merged_packs) > settings.MAX_ORDER_LINES:
        raise HTTPException(
            400,
            f"An order can have at most {settings.MAX_ORDER_LINES} different items. Please split it into smaller orders.",
        )
    for pack_id, pack_qty in merged_packs.items():
        if pack_qty > settings.MAX_QTY_PER_LINE:
            raise HTTPException(400, f"You can order at most {settings.MAX_QTY_PER_LINE} of one pack at a time.")
        loaded = _load(sb, combo_id=pack_id, active_only=True, include_custom=True)
        if not loaded or not owner_allows(loaded[0], user_id):
            raise HTTPException(400, "A pack in your bag is no longer available. Please update your bag.")
        view = _public_view(loaded[0])
        if not view["available"] or view["price"] <= 0:
            raise HTTPException(400, f"'{view['name']}' is not available right now.")
        subtotal += view["price"] * pack_qty
        verified_items.append(
            {
                "product_id": None,
                "combo_id": pack_id,
                "title_snapshot": f"{view['name']} (pack)",
                "price_snapshot": view["price"],
                "quantity": pack_qty,
                "pack_size_snapshot": "pack",
                "unit_label_snapshot": "pack",
                "pack_contents": view["items"],
            }
        )

    subtotal = round(subtotal, 2)

    if subtotal < MIN_ORDER_VALUE:
        raise HTTPException(400, f"Minimum order value is ₹{MIN_ORDER_VALUE}. Add more items to continue.")
    # One delivery fee per order, set by the basket total (not per product):
    # free at or above FREE_DELIVERY_MIN, otherwise DELIVERY_FEE. Computed here
    # from the products table, never from the client.
    shipping_fee = 0.0 if subtotal >= FREE_DELIVERY_MIN else float(DELIVERY_FEE)

    coupon_id = None
    discount = 0.0
    if payload.coupon_code:
        coupon = _get_active_coupon(sb, payload.coupon_code)
        # Friendly early per-customer check (F-3); claim_order_coupon below is
        # the atomic guarantee.
        assert_within_customer_limit(sb, coupon, user_id)
        discount = _calculate_coupon_discount(coupon, subtotal)
        coupon_id = coupon["id"]

    total = round(subtotal - discount + shipping_fee + PACKING_FEE, 2)
    if total <= 0:
        raise HTTPException(400, "Order total must be greater than zero")

    # --- Atomic stock reservation ---
    # One batched call reserves every item in a single database
    # round-trip, inside one Postgres transaction — see
    # reserve_stock_batch() in migrations/003. If any item is out of
    # stock, the whole function raises and Postgres automatically rolls
    # back everything reserved earlier in that same call; there's no
    # manual per-item rollback loop needed on the Python side anymore.
    items_for_reservation = [
        {"product_id": vi["product_id"], "qty": vi["quantity"]}
        for vi in verified_items
        if vi["product_id"]
    ]
    try:
        sb.rpc("reserve_stock_batch", {"p_items": items_for_reservation}).execute()
    except Exception as e:
        msg = str(e)
        failed_title = "One or more items in your cart"
        if "OUT_OF_STOCK:" in msg:
            failed_id = msg.split("OUT_OF_STOCK:")[1].split("'")[0].strip()
            match = next((vi["title_snapshot"] for vi in verified_items if vi["product_id"] == failed_id), None)
            if match:
                failed_title = f"'{match}'"
        raise HTTPException(400, f"{failed_title} just sold out. Please update your cart.")

    reserved_until = (datetime.now(timezone.utc) + timedelta(minutes=RESERVATION_MINUTES)).isoformat()

    order_row = (
        sb.table("orders")
        .insert(
            {
                "user_id": user_id,
                "address_id": address_id,
                "subtotal": subtotal,
                "discount": discount,
                "shipping_fee": shipping_fee,
                "packing_fee": PACKING_FEE,
                "total": total,
                "coupon_id": coupon_id,
                "status": "pending",
                "payment_status": "pending",
                "reserved_until": reserved_until,
                "delivery_mode": payload.delivery_mode,
                "delivery_date": payload.delivery_date,
                "delivery_slot": payload.delivery_slot,
                "is_preorder": payload.is_preorder,
            }
        )
        .execute()
    )
    order = order_row.data[0]

    # Delivery-slot capacity is reserved as the pending order is created
    # (JP_BEST_IN_TOWN_WORKFLOW.md). Dated orders only: a scheduled order with
    # no date has no slot to reserve. On failure, undo the stock and order.
    if payload.delivery_date:
        try:
            # The database allow-list (serviceable_pincodes) is checked here too,
            # so an activated-off PIN code is refused even if settings allow it.
            sb.rpc("reserve_delivery_slot", {
                "p_order_id": order["id"],
                "p_pincode": address["pincode"],
                "p_delivery_date": payload.delivery_date,
                "p_slot_code": payload.delivery_slot,
            }).execute()
        except Exception as e:
            try:
                sb.rpc("restore_stock_batch", {"p_items": items_for_reservation}).execute()
                sb.table("orders").update({"status": "cancelled", "reserved_until": None}).eq("id", order["id"]).execute()
            except Exception as rollback_error:
                error_tracking.capture(rollback_error, order_id=order["id"], stage="slot_reservation_rollback")
            if "PINCODE_NOT_SERVICEABLE" in str(e):
                raise HTTPException(400, "Sorry, delivery is not available at this PIN code yet.")
            if "DELIVERY_SLOT_UNAVAILABLE" in str(e):
                raise HTTPException(400, "That delivery slot is full. Please choose another slot.")
            error_tracking.capture(e, order_id=order["id"], stage="reserve_delivery_slot")
            raise HTTPException(500, "Could not reserve a delivery slot. Please try again in a moment.")

    # PostgREST bulk inserts need every row to have the same keys. Product lines
    # have no pack_contents and pack lines have no product_id, so give every row
    # all three columns (None where they don't apply) before inserting.
    item_rows = [
        {"product_id": None, "combo_id": None, "pack_contents": None, **vi, "order_id": order["id"]}
        for vi in verified_items
    ]
    try:
        sb.table("order_items").insert(item_rows).execute()
    except Exception as e:
        error_tracking.capture(e, order_id=order["id"], stage="insert_order_items")
        try:
            sb.rpc("restore_stock_batch", {"p_items": items_for_reservation}).execute()
            sb.table("orders").update({"status": "cancelled", "reserved_until": None}).eq("id", order["id"]).execute()
            if payload.delivery_date:
                release_delivery_slot_for_unpaid_order(sb, order["id"])
        except Exception as rollback_error:
            error_tracking.capture(rollback_error, order_id=order["id"], stage="order_items_rollback")
        raise HTTPException(500, "Could not save your order items. Please try again.")

    # --- Atomic coupon claim ---
    # _get_active_coupon() above is only a friendly early check: between it
    # and here any number of other checkouts may have used the coupon up.
    # The real enforcement is this single database call (claim_order_coupon,
    # migration 028), which increments times_used only if the coupon is still
    # active, unexpired and under its usage_limit - atomically, so the limit
    # holds however many checkouts race for the last use. The claim is tied to
    # this order and released again if it is cancelled or expires unpaid.
    if coupon_id:
        try:
            sb.rpc("claim_order_coupon", {"p_order_id": order["id"]}).execute()
        except Exception as e:
            # Undo everything reserved so far: give the stock back and cancel
            # the (never payable) order, same as the Razorpay-failure path.
            try:
                sb.rpc("restore_stock_batch", {"p_items": items_for_reservation}).execute()
                sb.table("orders").update({"status": "cancelled", "reserved_until": None}).eq("id", order["id"]).execute()
            except Exception as rollback_error:
                error_tracking.capture(rollback_error, order_id=order["id"], stage="coupon_claim_rollback")
            if payload.delivery_date:
                release_delivery_slot_for_unpaid_order(sb, order["id"])
            if "COUPON_CUSTOMER_LIMIT" in str(e):
                cap = (coupon or {}).get("per_customer_limit") or 1
                raise HTTPException(400, customer_limit_message(cap))
            if "COUPON_UNAVAILABLE" in str(e):
                raise HTTPException(400, "This coupon has reached its usage limit or is no longer valid.")
            error_tracking.capture(e, order_id=order["id"], stage="claim_order_coupon")
            raise HTTPException(500, "Could not apply the coupon. Please try again in a moment.")

    # Razorpay amount is in paise. If this call fails (bad keys, Razorpay
    # outage, etc.) the stock we just reserved above would otherwise be
    # stuck locked with no order anyone can ever pay for — so release it
    # and mark the order cancelled instead of leaving a dangling reservation.
    try:
        rp_client = get_razorpay_client()
        rp_order = rp_client.order.create(
            {
                "amount": _to_paise(total),
                "currency": "INR",
                # BUGFIX: this used to be order["id"] (a raw UUID) — anyone
                # on your team reconciling payments in the Razorpay
                # dashboard had nothing readable to match against. Now it's
                # the same order number the customer's email and the
                # admin panel show, so a support conversation can actually
                # reference one number consistently everywhere. notes
                # keeps the real UUID too, since that's what your own
                # webhook/lookup code needs for actual reconciliation —
                # this is purely for a human glancing at Razorpay's UI.
                "receipt": order["order_number"],
                "notes": {"order_id": order["id"], "order_number": order["order_number"]},
            }
        )
    except Exception as e:
        error_tracking.capture(e, order_id=order["id"], stage="razorpay_order_creation")
        sb.rpc("restore_stock_batch", {"p_items": items_for_reservation}).execute()
        sb.table("orders").update({"status": "cancelled", "reserved_until": None}).eq("id", order["id"]).execute()
        _release_coupon(sb, order["id"])
        if payload.delivery_date:
            release_delivery_slot_for_unpaid_order(sb, order["id"])
        raise HTTPException(502,"Payment provider is temporarily unavailable. Please try again in a moment.")

    sb.table("orders").update({"razorpay_order_id": rp_order["id"]}).eq("id", order["id"]).execute()

    return {
        "order_id": order["id"],
        "razorpay_order_id": rp_order["id"],
        "amount": rp_order["amount"],
        "currency": rp_order["currency"],
        "razorpay_key_id": settings.RAZORPAY_KEY_ID,
    }


class VerifyPaymentIn(BaseModel):
    order_id: str
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


@router.post("/verify-payment")
def verify_payment(payload: VerifyPaymentIn, user_id: str = Depends(get_current_user_id)):
    """Verifies Razorpay's HMAC signature before marking an order as paid.
    Never trust the frontend's 'payment succeeded' callback alone.

    Order of operations matters — nothing is written until every check has
    passed, and a request that fails ANY check leaves the order untouched:

      1. load the order scoped to the authenticated user (someone else's
         order looks exactly like a missing one: 404)
      2. the Razorpay order id in the request must equal the one stored on
         THIS order — otherwise a valid payment for a cheap order could be
         replayed against an expensive one
      3. the order/payment state must be one a payment can still land on
      4. the HMAC signature over razorpay_order_id|razorpay_payment_id
      5. only then update the order (compare-and-swap, so repeats and races
         with the webhook are safe no-ops)

    An invalid signature is a bad request, not evidence that the payment
    failed, so it never changes payment_status (that is what the
    payment.failed webhook is for).
    """
    sb = get_supabase()

    # 1. ownership
    order = (
        sb.table("orders")
        .select("*, order_items(*)")
        .eq("id", payload.order_id)
        .eq("user_id", user_id)
        .maybe_single()
        .execute()
    )
    # maybe_single().execute() returns None (not an empty response) when
    # zero rows match, so guard both.
    if not order or not order.data:
        raise HTTPException(404, "Order not found")
    order_data = order.data

    # 2. the payment must be for this order's Razorpay order
    stored_rp_order_id = order_data.get("razorpay_order_id")
    if not stored_rp_order_id or not hmac.compare_digest(
        str(stored_rp_order_id), payload.razorpay_order_id
    ):
        raise HTTPException(400, "Payment does not match this order")

    # 3. state gate
    payment_status = order_data.get("payment_status")
    status_now = order_data.get("status")
    if payment_status not in ("pending", "failed", "paid"):
        raise HTTPException(409, "This order can't accept a payment in its current state")
    if payment_status != "paid" and status_now not in ("pending", "cancelled"):
        raise HTTPException(409, "This order can't accept a payment in its current state")

    # 4. signature
    body = f"{payload.razorpay_order_id}|{payload.razorpay_payment_id}"
    expected_signature = hmac.new(
        settings.RAZORPAY_KEY_SECRET.encode(), body.encode(), hashlib.sha256
    ).hexdigest()
    if not hmac.compare_digest(expected_signature, payload.razorpay_signature):
        raise HTTPException(400, "Payment signature verification failed")

    # Idempotency: already paid (webhook first, double click, retry).
    # Nothing is decremented, redeemed or emailed a second time.
    if payment_status == "paid":
        return {"verified": True, "already_processed": True}

    # A payment can legitimately land AFTER its order's stock reservation
    # already expired and got released. We must not blindly overwrite
    # 'cancelled' back to 'paid' without re-securing the stock first — see
    # _recover_late_payment().
    if status_now == "cancelled":
        return _recover_late_payment(sb, order_data, payload.razorpay_payment_id, user_id)

    # 5. compare-and-swap: only the request whose WHERE clause still
    # matches at execute time gets a row back. It matches on status too, so
    # a cancellation that raced in between our read and this write (which
    # already restored the stock) can't be flipped back to paid.
    update_res = sb.table("orders").update(
        {
            "payment_status": "paid",
            "status": "paid",
            "razorpay_payment_id": payload.razorpay_payment_id,
        }
    ).eq("id", payload.order_id).eq("user_id", user_id).eq("payment_status", payment_status).eq("status", "pending").execute()

    if not update_res.data:
        # Lost a race. Find out who won rather than guessing.
        latest = (
            sb.table("orders").select("status,payment_status")
            .eq("id", payload.order_id).eq("user_id", user_id).maybe_single().execute()
        )
        if latest and latest.data and latest.data.get("payment_status") == "paid":
            return {"verified": True, "already_processed": True}
        raise HTTPException(409, "This order was just updated by another request — please refresh and try again.")

    _finalize_paid_order(sb, order_data, user_id)

    return {"verified": True}


def _recover_late_payment(sb, order_data: dict, payment_id: str, user_id: str | None) -> dict:
    """Handles a payment that completed AFTER its order's stock reservation
    was already released (checkout page left open past the hold window,
    then paid anyway). We can't just mark this paid — the stock may
    already be sold to someone else who checked out in the meantime.

    Attempts to re-reserve the exact same stock right now:
      - If it's still available: great, nothing was actually lost —
        complete the order normally.
      - If it's not: the item is genuinely gone even though Razorpay
        already captured the money. The only correct move is to refund
        the payment automatically and tell the customer, rather than
        either (a) silently marking it paid against stock that doesn't
        exist (real overselling), or (b) keeping the customer's money for
        an order that will never ship. This mirrors how Amazon/Flipkart-
        grade checkouts handle this exact race.
    """
    items_for_reservation = [
        {"product_id": i["product_id"], "qty": i["quantity"]}
        for i in order_data["order_items"] if i["product_id"]
    ]

    # Claim this recovery attempt atomically before touching stock at all.
    # The webhook and /verify-payment can both observe status=='cancelled'
    # for the same order and both reach this function within moments of
    # each other. reserve_stock_batch() itself only protects against
    # oversell (enough stock physically exists) — it has no idea what an
    # "order" is, so it happily reserves the same order's items twice if
    # called twice. Without a claim step here, both callers would each
    # reserve a full set of this order's stock (a real, permanent
    # over-decrement that's never released, since there's still only one
    # order to ship), then both flip status to paid and both run
    # _finalize_paid_order (duplicate coupon redemption, doubled coupon
    # usage count, duplicate emails — the exact bug fixed above for the
    # ordinary payment path, reachable here too).
    #
    # recovery_claimed_at (see migrations/004) is a dedicated column for
    # exactly this — deliberately NOT reusing `status`, since introducing
    # a new transient status value would mean auditing every place that
    # renders or validates order.status against the fixed set in
    # order_state.py. This conditional UPDATE only matches a row that's
    # still unclaimed, so exactly one of any concurrent callers gets a row
    # back; the other treats it as already being handled.
    claim = sb.table("orders").update(
        {"recovery_claimed_at": datetime.now(timezone.utc).isoformat()}
    ).eq("id", order_data["id"]).is_("recovery_claimed_at", "null").execute()

    if not claim.data:
        return {"verified": True, "already_processed": True}

    stock_secured = False
    try:
        if items_for_reservation:
            sb.rpc("reserve_stock_batch", {"p_items": items_for_reservation}).execute()
        stock_secured = True
    except Exception:
        stock_secured = False

    # The delivery slot was released when this order expired, so take it again.
    # If it cannot be taken, give the stock back and fall through to the refund.
    if stock_secured and order_data.get("delivery_date"):
        try:
            address = (
                sb.table("addresses").select("pincode")
                .eq("id", order_data["address_id"]).maybe_single().execute()
            )
            sb.rpc("reserve_delivery_slot", {
                "p_order_id": order_data["id"],
                "p_pincode": address.data["pincode"],
                "p_delivery_date": order_data["delivery_date"],
                "p_slot_code": order_data.get("delivery_slot"),
            }).execute()
        except Exception as e:
            error_tracking.capture(e, order_id=order_data["id"], stage="recovery_reserve_delivery_slot")
            stock_secured = False
            try:
                sb.rpc("restore_stock_batch", {"p_items": items_for_reservation}).execute()
            except Exception as restore_error:
                error_tracking.capture(restore_error, order_id=order_data["id"], stage="recovery_slot_stock_restore")

    if stock_secured:
        sb.table("orders").update(
            {
                "payment_status": "paid",
                "status": "paid",
                "razorpay_payment_id": payment_id,
                "reserved_until": None,
            }
        ).eq("id", order_data["id"]).execute()
        _finalize_paid_order(sb, order_data, user_id)
        return {"verified": True, "recovered_after_expiry": True}

    # Stock is genuinely gone. Refund automatically — the payment was
    # real and captured, so this isn't optional cleanup, it's returning
    # the customer's money for an order that can't be fulfilled.
    refund_ok = False
    refund_id = None
    try:
        rp_client = get_razorpay_client()
        refund = rp_client.payment.refund(
            payment_id,
            {"amount": _to_paise(order_data["total"]), "notes": {"reason": "stock_unavailable_after_reservation_expired"}},
        )
        refund_id = refund.get("id")
        refund_ok = True
    except Exception as e:
        refund_ok = False
        # This is the single most financially dangerous silent failure
        # path in the app: the customer's payment was genuinely captured,
        # stock turned out to be unavailable, and now the automatic
        # refund attempt itself has also failed. The admin-alert email a
        # few lines down is the intended safety net for this — but if
        # THAT also fails (see the except immediately below it), there
        # was previously no record anywhere that a paid customer is owed
        # money nobody's tracking. Capture unconditionally, before we
        # even know whether the alert email will succeed.
        error_tracking.capture(e, order_id=order_data["id"], payment_id=payment_id, amount=order_data["total"])

    sb.table("orders").update(
        {
            "payment_status": "paid",  # money genuinely was captured by Razorpay
            "status": "refunded" if refund_ok else "cancelled",
            "razorpay_payment_id": payment_id,
            "refund_status": "refunded" if refund_ok else "requested",
            "refund_amount": order_data["total"],
            "razorpay_refund_id": refund_id,
            "reserved_until": None,
        }
    ).eq("id", order_data["id"]).execute()

    try:
        send_admin_alert_email(
            "Order paid but stock unavailable" + (" (auto-refunded)" if refund_ok else " — REFUND FAILED, needs manual action"),
            f"Order {order_data['id']} was paid (Razorpay payment_id={payment_id}) after its stock reservation "
            f"had already expired and been released, and the item(s) were no longer available to re-reserve. "
            + (
                f"An automatic refund of ₹{order_data['total']} was issued successfully (refund_id={refund_id})."
                if refund_ok
                else "The automatic refund attempt FAILED — please refund this customer manually via the Razorpay "
                     "dashboard as soon as possible."
            ),
        )
    except Exception as e:
        # The fallback notification for the above failure has now ALSO
        # failed — this is the worst case in the whole app: paid
        # customer, failed refund, and the email meant to tell a human
        # about it didn't send either. This absolutely cannot stay silent.
        error_tracking.capture(
            e,
            order_id=order_data["id"],
            payment_id=payment_id,
            refund_ok=refund_ok,
            note="Admin alert email about a failed/needed refund did not send",
        )

    return {
        "verified": True,
        "stock_unavailable": True,
        "refunded": refund_ok,
        "message": (
            "This item sold out while your payment was processing. You've been refunded automatically."
            if refund_ok
            else "This item sold out while your payment was processing. Our team will process your refund shortly."
        ),
    }


def _finalize_paid_order(sb, order_data: dict, user_id: str | None) -> None:
    """Runs everything that should happen exactly once when an order flips
    to paid: releasing the stock hold (making it permanent), coupon usage
    increment, cart clearing, and notification emails. Shared by both
    /verify-payment (client-initiated) and the /webhooks/razorpay handler
    (gateway-initiated), so an order confirmed by either path gets
    identical treatment.
    """
    from app.core.push import notify_order
    notify_order(sb, order_data["id"], "placed")
    # Stock was already atomically reserved (decremented) at order-creation
    # time — see decrement_stock() called from create_order — specifically
    # to close the race window where two concurrent checkouts could both
    # pass a "read stock, then write" check for the last unit. There is
    # nothing left to decrement here; we just clear reserved_until so this
    # order is no longer a candidate for /release-expired-reservations,
    # since the reservation has now converted into an actual sale.
    sb.table("orders").update({"reserved_until": None}).eq("id", order_data["id"]).execute()

    # Coupon usage. The use was already claimed atomically when the order was
    # created (claim_order_coupon), so nothing is incremented here in the
    # normal case. confirm_order_coupon makes sure a PAID order always holds a
    # claim - it covers orders created before migration 028 and late payments
    # on orders whose claim was already released - and never refuses, because
    # the money is already captured. It replaces a read-then-write of
    # times_used that lost increments when two orders were paid at once.
    # Bookkeeping must never fail a paid order, so errors are captured, not raised.
    if order_data.get("coupon_id"):
        try:
            sb.rpc("confirm_order_coupon", {"p_order_id": order_data["id"]}).execute()
        except Exception as e:
            error_tracking.capture(e, order_id=order_data["id"], stage="confirm_order_coupon")
        try:
            sb.table("coupon_redemptions").insert({
                "coupon_id": order_data["coupon_id"],
                "order_id": order_data["id"],
                "user_id": user_id or order_data.get("user_id"),
            }).execute()
        except Exception as e:
            # One redemption row per order (unique index, migration 028): a
            # repeat is expected and harmless. Anything else is worth knowing.
            if "duplicate key" not in str(e).lower():
                error_tracking.capture(e, order_id=order_data["id"], stage="coupon_redemption_insert")

    # Clear only the cart rows that correspond to what was just bought —
    # not the user's whole cart — so items added mid-checkout (e.g. in
    # another tab) aren't silently wiped out too.
    order_user_id = user_id or order_data.get("user_id")
    if order_user_id:
        for item in order_data["order_items"]:
            q = sb.table("cart_items").delete().eq("user_id", order_user_id)
            if item.get("product_id"):
                q = q.eq("product_id", item["product_id"])
            elif item.get("combo_id"):
                q = q.eq("combo_id", item["combo_id"])
            else:
                continue
            q.execute()

    try:
        send_new_order_email(order_data, order_data["order_items"])
    except Exception as e:
        # Not customer-facing (this is the internal "new order" alert to
        # you/your team), but worth knowing about — if Brevo's key
        # expires, you'd otherwise only find out when orders start
        # piling up unnoticed rather than from a dashboard.
        error_tracking.capture(e, order_id=order_data["id"], email_type="new_order_admin_alert")

    if order_user_id:
        try:
            customer = sb.auth.admin.get_user_by_id(order_user_id)
            if customer and customer.user and customer.user.email:
                send_order_confirmation_email(customer.user.email, order_data, order_data["order_items"])
        except Exception as e:
            # This one IS customer-facing — a paid customer just didn't
            # get their confirmation email. Not worth blocking the order
            # over (the order already succeeded), but worth an operator
            # actually seeing this happen instead of a customer having to
            # report "I never got an email" days later.
            error_tracking.capture(e, order_id=order_data["id"], email_type="order_confirmation")


@router.post("/webhooks/razorpay", include_in_schema=False)
async def razorpay_webhook(request: Request):
    """Server-to-server source of truth for payment status.

    Why this exists: /verify-payment above only fires if the user's own
    browser calls it after checkout. If they close the tab, lose network,
    or the app crashes right after paying, Razorpay still captured the
    money but the order would stay "pending" forever with nothing to
    reconcile it — a real support-ticket generator. Flipkart/Amazon-grade
    checkout flows always treat the gateway's webhook as authoritative;
    the client-side call becomes a same-page fast-path, not the only path.

    This uses Razorpay's separate WEBHOOK secret (configured in the
    Razorpay Dashboard, not the API key secret used for payment signature
    verification above) to verify the request actually came from Razorpay.
    """
    body = await request.body()
    signature = request.headers.get("X-Razorpay-Signature", "")

    if not settings.RAZORPAY_WEBHOOK_SECRET:
        # Webhook secret not configured yet — reject rather than silently
        # trust an unverifiable request.
        raise HTTPException(503, "Webhook not configured")

    expected_signature = hmac.new(
        settings.RAZORPAY_WEBHOOK_SECRET.encode(), body, hashlib.sha256
    ).hexdigest()
    if not hmac.compare_digest(expected_signature, signature):
        raise HTTPException(400, "Invalid webhook signature")

    payload = json.loads(body)
    event = payload.get("event")

    sb = get_supabase()

    if event == "payment.captured":
        rp_order_id = payload["payload"]["payment"]["entity"]["order_id"]
        rp_payment_id = payload["payload"]["payment"]["entity"]["id"]

        order = (
            sb.table("orders")
            .select("*, order_items(*)")
            .eq("razorpay_order_id", rp_order_id)
            .maybe_single()
            .execute()
        )
        # maybe_single().execute() returns None (not an empty response) when
        # zero rows match - guard both, or an unknown order 500s and Razorpay
        # retries the event forever.
        if not order or not order.data:
            # Nothing to reconcile against — acknowledge so Razorpay doesn't retry forever.
            return {"status": "ignored", "reason": "order not found"}

        # Defence in depth: the captured amount and currency must match what we
        # asked Razorpay to charge (order total in paise, INR). A mismatch is never
        # marked paid. It is reported for a human to look at, and a 200 is returned
        # so Razorpay does not keep retrying the same bad event.
        captured = payload["payload"]["payment"]["entity"]
        expected_amount = _to_paise(order.data["total"])
        if captured.get("amount") != expected_amount or captured.get("currency") != "INR":
            error_tracking.capture(
                RuntimeError("Razorpay payment amount or currency does not match the order"),
                order_id=order.data["id"],
                stage="webhook_amount_mismatch",
                captured_amount=captured.get("amount"),
                expected_amount=expected_amount,
                captured_currency=captured.get("currency"),
                payment_id=rp_payment_id,
            )
            return {"status": "amount_mismatch"}

        if order.data["payment_status"] == "paid":
            return {"status": "already_processed"}

        # Same late-payment-after-expiry race as /verify-payment — see
        # _recover_late_payment() for why this can't just overwrite
        # 'cancelled' back to 'paid' without re-checking stock first.
        if order.data["status"] == "cancelled":
            return _recover_late_payment(sb, order.data, rp_payment_id, order.data.get("user_id"))

        update_res = sb.table("orders").update(
            {
                "payment_status": "paid",
                "status": "paid",
                "razorpay_payment_id": rp_payment_id,
            }
        # Same compare-and-swap as /verify-payment above, and for the same
        # reason: this webhook and that endpoint race for the same order
        # on essentially every checkout, not just occasionally.
        ).eq("id", order.data["id"]).eq("payment_status", order.data["payment_status"]).eq("status", order.data["status"]).execute()

        if not update_res.data:
            # Lost a race. If a cancellation (whose stock restore already ran)
            # slipped in between our read and write, this captured payment still
            # needs the late-payment path - it must not be dropped as "processed".
            latest = (
                sb.table("orders").select("*, order_items(*)")
                .eq("id", order.data["id"]).maybe_single().execute()
            )
            if latest and latest.data and latest.data.get("payment_status") != "paid" and latest.data.get("status") == "cancelled":
                return _recover_late_payment(sb, latest.data, rp_payment_id, latest.data.get("user_id"))
            return {"status": "already_processed"}

        _finalize_paid_order(sb, order.data, order.data.get("user_id"))

    elif event == "payment.failed":
        rp_order_id = payload["payload"]["payment"]["entity"]["order_id"]
        # Only a still-unpaid order may be marked failed. One Razorpay order
        # can have several payment attempts, and events can arrive out of
        # order: a "payment.failed" for an earlier attempt often lands AFTER
        # the "payment.captured" for the retry that succeeded. An
        # unconditional update here flipped that paid order back to
        # "failed" - and a failed order can be paid again, so the money could
        # be taken twice. Compare-and-swap on payment_status == 'pending'
        # (the same guard the payment-confirmation paths use) makes a late or
        # duplicate failure event a harmless no-op.
        sb.table("orders").update({"payment_status": "failed"}).eq("razorpay_order_id", rp_order_id).eq("payment_status", "pending").execute()

    return {"status": "ok"}


@router.post("/webhooks/courier", include_in_schema=False)
async def courier_webhook(request: Request):
    """Courier-reported delivery (F-2, one of the two ways an item can become
    'delivered' — the other is the customer's confirm-delivery button).

    Authenticated with a shared HMAC-SHA256 secret (COURIER_WEBHOOK_SECRET),
    sent as the hex digest of the raw body in X-Courier-Signature — the same
    scheme as the Razorpay webhook above. If your courier signs differently,
    put a small adapter in front of this endpoint that re-signs in this form.

    Body: {"tracking_number": "...", "status": "delivered", "courier_name": "..."(optional)}

    Only SHIPPED items whose tracking number matches are delivered. Seller-typed
    tracking numbers are free text, so a match is trusted only when it is
    unambiguous: if the same tracking number sits on shipped items of more than
    one order or seller (typo, or a seller copying someone else's number to
    trigger their own payout) nothing is delivered and the event is reported
    as 'ambiguous' for a human to look at. Always answers 200 for a
    well-signed request so the courier doesn't retry forever.
    """
    if not settings.COURIER_WEBHOOK_SECRET:
        raise HTTPException(503, "Courier webhook not configured")

    body = await request.body()
    signature = request.headers.get("X-Courier-Signature", "")
    expected = hmac.new(settings.COURIER_WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise HTTPException(400, "Invalid webhook signature")

    try:
        payload = json.loads(body)
    except ValueError:
        raise HTTPException(400, "Body must be JSON")
    if not isinstance(payload, dict):
        raise HTTPException(400, "Body must be a JSON object")

    if str(payload.get("status") or "").lower() != "delivered":
        return {"status": "ignored", "reason": "not a delivery event"}

    tracking = str(payload.get("tracking_number") or "").strip()
    if not tracking:
        raise HTTPException(400, "tracking_number is required")
    courier = str(payload.get("courier_name") or "").strip().lower()

    sb = get_supabase()
    found = (
        sb.table("order_items")
        .select("id,order_id,seller_fulfillment_status,courier_name,products(seller_id)")
        .eq("tracking_number", tracking)
        .execute()
    )
    candidates = [
        i for i in (found.data or [])
        if i.get("seller_fulfillment_status") == "shipped"
        and not (courier and i.get("courier_name") and str(i["courier_name"]).strip().lower() != courier)
    ]
    if not candidates:
        return {"status": "ignored", "reason": "no shipped item with this tracking number"}

    order_ids = {i["order_id"] for i in candidates}
    seller_ids = {(i.get("products") or {}).get("seller_id") for i in candidates}
    if len(order_ids) != 1 or len(seller_ids) != 1:
        error_tracking.capture(
            ValueError("courier webhook: ambiguous tracking number"),
            tracking_number=tracking, order_count=len(order_ids), seller_count=len(seller_ids),
        )
        return {"status": "ambiguous", "reason": "tracking number matches more than one order or seller"}

    delivered, skipped = 0, 0
    for item in candidates:
        try:
            result = mark_item_delivered(sb, item["id"])
        except HTTPException:
            # e.g. the order was cancelled/refunded after shipping: leave it
            # for a human rather than paying out or retrying forever.
            skipped += 1
            continue
        if not result["already_delivered"]:
            delivered += 1
    return {"status": "ok", "delivered": delivered, "skipped": skipped}


@router.post("/sweep-stale-shipments", include_in_schema=False)
def sweep_stale_shipments(
    x_release_secret: str = Header(default=""),
    authorization: str = Header(default=""),
):
    """F-2 safety net. Auto-confirms items that have sat SHIPPED for more
    than AUTO_CONFIRM_DELIVERY_DAYS with no customer confirmation and no
    courier webhook. Without this, a customer who never taps "Confirm
    received" (and a seller with no courier webhook wired up) means that
    item's payout never gets queued — the seller is never paid for goods
    they really did ship.

    Deliberately conservative: it only fires long after a normal delivery
    would have happened, and it still runs every item through
    mark_item_delivered, so the same guarantees apply (order paid and
    live, item was shipped, exactly one payout, order status rolls up).
    A cancelled/refunded order in between is simply skipped, same as the
    courier webhook.

    Meant to run on a schedule, same two auth paths as
    /release-expired-reservations above (an external scheduler via
    X-Release-Secret, and Vercel's own cron as a fallback via
    Authorization: Bearer <CRON_SECRET>).
    """
    valid_custom_secret = _secret_matches(x_release_secret, settings.STOCK_RELEASE_SECRET)
    valid_vercel_cron = bool(settings.CRON_SECRET) and _secret_matches(authorization, f"Bearer {settings.CRON_SECRET}")
    if not (valid_custom_secret or valid_vercel_cron):
        raise HTTPException(401, "Invalid or missing release secret")

    if not settings.AUTO_CONFIRM_DELIVERY_DAYS or settings.AUTO_CONFIRM_DELIVERY_DAYS <= 0:
        return {"status": "disabled", "confirmed": 0, "skipped": 0}

    sb = get_supabase()
    cutoff = (datetime.now(timezone.utc) - timedelta(days=settings.AUTO_CONFIRM_DELIVERY_DAYS)).isoformat()

    stale = (
        sb.table("order_items")
        .select("id")
        .eq("seller_fulfillment_status", "shipped")
        .lt("shipped_at", cutoff)
        .execute()
    )

    confirmed, skipped = 0, 0
    for item in stale.data or []:
        try:
            result = mark_item_delivered(sb, item["id"])
        except HTTPException:
            # e.g. the order was cancelled/refunded after shipping — leave it
            # for a human rather than paying out or retrying forever.
            skipped += 1
            continue
        if not result["already_delivered"]:
            confirmed += 1
    return {"status": "ok", "confirmed": confirmed, "skipped": skipped}


@router.get("")
def list_my_orders(user_id: str = Depends(get_current_user_id)):
    sb = get_supabase()
    res = (
        sb.table("orders")
        .select(
            "*, "
            "order_items(*, products(product_images(url, is_primary))), "
            "addresses!address_id(full_name, phone, line1, line2, city, state, pincode)"
        )
        .eq("user_id", user_id)
        .eq("payment_status", "paid")  # unpaid orders are not shown; none are accepted at launch
        .order("created_at", desc=True)
        .execute()
    )
    return res.data


@router.post("/items/{order_item_id}/confirm-delivery")
def confirm_item_delivery(order_item_id: str, user_id: str = Depends(get_current_user_id)):
    """The customer confirms an item arrived (F-2). This — or a courier
    webhook — is the only way an item becomes 'delivered'; it is what queues
    the seller's payout for admin approval.

    Ownership is checked against the ORDER's user_id. A caller who doesn't own
    the item gets the same 404 as a missing one, so item ids can't be probed.
    Confirming twice is harmless (the second call is a no-op, no second payout).
    """
    sb = get_supabase()
    item = sb.table("order_items").select("id,order_id,seller_fulfillment_status").eq("id", order_item_id).maybe_single().execute()
    if not item or not item.data:
        raise HTTPException(404, "Order item not found")
    order = sb.table("orders").select("id").eq("id", item.data["order_id"]).eq("user_id", user_id).maybe_single().execute()
    if not order or not order.data:
        raise HTTPException(404, "Order item not found")

    if item.data.get("seller_fulfillment_status") not in ("shipped", "delivered"):
        raise HTTPException(409, "This item hasn't been shipped yet, so there's nothing to confirm.")

    result = mark_item_delivered(sb, order_item_id)
    return {"delivered": True, "already_confirmed": result["already_delivered"]}


@router.post("/{order_id}/cancel")
def cancel_order(order_id: str, user_id: str = Depends(get_current_user_id)):
    # Customers can no longer cancel in the app. They contact support instead.
    raise HTTPException(400, "Orders can't be cancelled in the app. Please contact support to cancel this order.")
    sb = get_supabase()
    order = sb.table("orders").select("*, order_items(*)").eq("id", order_id).eq("user_id", user_id).maybe_single().execute()
    if not order or not order.data:
        raise HTTPException(404, "Order not found")

    # Uses the same transition rules as the admin order-status endpoint
    # (app/core/order_state.py) — a customer can only self-service cancel
    # from the statuses in CUSTOMER_CANCELLABLE_FROM, and even then only
    # if 'cancelled' is actually a legal next step from where the order
    # currently sits.
    if order.data["status"] not in CUSTOMER_CANCELLABLE_FROM:
        raise HTTPException(400, f"Orders that are already {order.data['status']} can't be cancelled here — contact support.")
    # A single packed item means the order has left the picking stage, even if
    # the order status still reads "paid" (other items are still being packed).
    packed_items = [
        i for i in (order.data.get("order_items") or [])
        if i.get("seller_fulfillment_status") not in (None, "pending")
    ]
    if packed_items:
        raise HTTPException(400, "This order has already been packed, so it can't be cancelled. Contact support to start a return.")
    try:
        assert_valid_transition(order.data["status"], "cancelled")
    except ValueError as e:
        raise HTTPException(400, str(e))

    updates = {"status": "cancelled", "reserved_until": None}
    if order.data["payment_status"] == "paid":
        updates["refund_status"] = "requested"

    # Same compare-and-swap pattern as the payment-confirmation paths
    # above: scope the UPDATE to only match if status still equals what
    # we just read, so a double-click or a retried request can't both
    # pass the checks above and both restore stock for the same
    # cancellation — the additive restore_stock_batch call below has no
    # idea an order was already cancelled once, so two callers would
    # otherwise add the same stock back twice.
    update_res = sb.table("orders").update(updates).eq("id", order_id).eq("status", order.data["status"]).execute()
    if not update_res.data:
        raise HTTPException(409, "This order was just updated by another request — please refresh and try again.")

    # Restore stock through the shared cancellation path (the same one the
    # admin cancel uses). Safe because the CAS above guarantees this runs
    # for only one successful transition.
    restore_order_stock(sb, order.data["order_items"])

    # An unpaid order gives its coupon use back. A PAID order that is
    # cancelled keeps it: the coupon was genuinely redeemed and the customer
    # is being refunded, which is how it behaved before this change.
    if order.data["payment_status"] != "paid":
        _release_coupon(sb, order_id)
        if order.data.get("delivery_date"):
            release_delivery_slot_for_unpaid_order(sb, order_id)

    return {"cancelled": True, "refund_requested": order.data["payment_status"] == "paid"}


@router.post("/release-expired-reservations", include_in_schema=False)
def release_expired_reservations(
    x_release_secret: str = Header(default=""),
    authorization: str = Header(default=""),
):
    """Releases stock held by checkouts that were never paid for within
    RESERVATION_MINUTES, and marks those orders cancelled. That includes
    orders whose payment FAILED and was never retried: a failed payment
    used to keep its reservation for ever, because only payment_status
    'pending' was swept. A customer who retries and pays after the hold has
    lapsed is still safe - verify_payment / the webhook route a payment on a
    cancelled order through _recover_late_payment (re-reserve, or refund).

    Why this exists: create_order() now reserves (atomically decrements)
    stock the moment an order is created, not at payment time — see the
    comment there. That's correct for preventing overselling, but it
    means an abandoned checkout (closed tab, changed mind, payment page
    never completed) would otherwise hold real stock hostage forever with
    nothing to release it. This endpoint is the release valve.

    This is meant to be called on a schedule, not by end users. Two auth
    paths are accepted so both trigger sources work without extra setup:
      1. X-Release-Secret header matching your own STOCK_RELEASE_SECRET
         env var — for an external scheduler (e.g. cron-job.org), since
         Vercel Hobby only allows once-a-day cron and a 15-minute stock
         hold needs far more frequent checks than that.
      2. Authorization: Bearer <CRON_SECRET> — Vercel's own auto-injected
         cron secret, wired up in vercel.json as a once-daily safety-net
         fallback in case the external scheduler ever misses a run.
    """
    valid_custom_secret = _secret_matches(x_release_secret, settings.STOCK_RELEASE_SECRET)
    valid_vercel_cron = bool(settings.CRON_SECRET) and _secret_matches(authorization, f"Bearer {settings.CRON_SECRET}")

    if not (valid_custom_secret or valid_vercel_cron):
        raise HTTPException(401, "Invalid or missing release secret")

    sb = get_supabase()
    now = datetime.now(timezone.utc).isoformat()

    expired = (
        sb.table("orders")
        .select("*, order_items(*)")
        .eq("status", "pending")
        .in_("payment_status", ["pending", "failed"])
        .lt("reserved_until", now)
        .execute()
    )

    released_count = 0
    for order_data in expired.data or []:
        # Atomically claim this order before touching its stock. This
        # endpoint can itself run concurrently — your own docstring above
        # notes two independent triggers (an external scheduler plus
        # Vercel's fallback cron) that can overlap. Two concurrent runs
        # selecting the same still-expired order would otherwise both
        # restore its stock, inflating stock_remaining by one order's
        # worth of phantom units that were never actually returned to
        # inventory.
        #
        # Reusing reserved_until as the compare-and-swap field rather than
        # introducing a new column or status value: nulling it here only
        # succeeds if it's still actually past its expiry at execute time
        # (NULL never satisfies "< now" in SQL), so exactly one concurrent
        # runner wins the claim for a given order; the other's WHERE
        # clause matches nothing and it moves on.
        claim = (
            sb.table("orders")
            .update({"reserved_until": None})
            .eq("id", order_data["id"])
            .eq("status", "pending")
            .in_("payment_status", ["pending", "failed"])
            .lt("reserved_until", now)
            .execute()
        )
        if not claim.data:
            continue

        # Cancel FIRST, and only give the stock back if this request really did
        # cancel an unpaid order. The old order (restore, then cancel) put the
        # units back in stock even when a payment landed in between, so a paid
        # order's items could be sold twice.
        cancelled = (
            sb.table("orders")
            .update({"status": "cancelled"})
            .eq("id", order_data["id"])
            .eq("status", "pending")
            .neq("payment_status", "paid")
            .execute()
        )
        if not cancelled.data:
            # Paid between the claim and now: the reservation became a sale.
            continue

        items_to_restore = [
            {"product_id": i["product_id"], "qty": i["quantity"]}
            for i in order_data["order_items"] if i["product_id"]
        ]
        # One batched call restores every item in this order (see
        # migrations/003_batched_stock_functions.sql).
        if items_to_restore:
            sb.rpc("restore_stock_batch", {"p_items": items_to_restore}).execute()
        _release_coupon(sb, order_data["id"])
        if order_data.get("delivery_date"):
            release_delivery_slot_for_unpaid_order(sb, order_data["id"])
        released_count += 1

    # NOTE: this count is per ORDER released, not per item. One order
    # with 71 items showing "released: 1" is correct — all 71 of that
    # order's items were restored in the single batched call above.
    return {"released_orders": released_count}