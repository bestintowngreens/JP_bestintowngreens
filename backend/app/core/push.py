"""Web push notifications. Sending never blocks or breaks the order that triggered it."""
import json
import logging
import os

from pywebpush import WebPushException, webpush

logger = logging.getLogger(__name__)

EVENT_TEXT = {
    "placed": ("Order placed", "Thanks! Your order is confirmed. Tap to see it."),
    "out_for_delivery": ("Out for delivery", "Your order is on the way."),
    "delivered": ("Delivered", "Your order has been delivered. Enjoy your fresh veggies!"),
}


def push_enabled() -> bool:
    return bool(os.environ.get("VAPID_PUBLIC_KEY") and os.environ.get("VAPID_PRIVATE_KEY"))


def send_to_rows(sb, rows: list, payload: dict) -> int:
    """Sends one payload to each subscription. Removes devices that have unsubscribed."""
    sent = 0
    dead = []
    for row in rows:
        try:
            webpush(
                subscription_info={"endpoint": row["endpoint"], "keys": {"p256dh": row["p256dh"], "auth": row["auth"]}},
                data=json.dumps(payload),
                vapid_private_key=os.environ["VAPID_PRIVATE_KEY"],
                vapid_claims={"sub": os.environ.get("VAPID_SUBJECT", "mailto:support@example.com")},
                ttl=86400,
            )
            sent += 1
        except WebPushException as e:
            status = getattr(e.response, "status_code", None)
            if status in (404, 410):
                dead.append(row["id"])
            else:
                logger.warning("push send failed (%s): %s", status, e)
        except Exception:
            logger.exception("push send failed")
    if dead:
        try:
            sb.table("push_subscriptions").delete().in_("id", dead).execute()
        except Exception:
            logger.exception("could not remove dead push subscriptions")
    return sent


def notify_order(sb, order_id: str, event: str) -> None:
    """Tells the customer about an order event. Each event is sent once per order."""
    if not push_enabled() or event not in EVENT_TEXT:
        return
    try:
        order = sb.table("orders").select("id, user_id").eq("id", order_id).maybe_single().execute()
        if not order or not order.data:
            return
        try:
            sb.table("order_notifications").insert({"order_id": order_id, "event": event}).execute()
        except Exception:
            return  # already sent for this order and event
        rows = (
            sb.table("push_subscriptions")
            .select("id, endpoint, p256dh, auth")
            .eq("user_id", order.data["user_id"])
            .execute()
            .data
            or []
        )
        title, body = EVENT_TEXT[event]
        send_to_rows(sb, rows, {"title": title, "body": body, "url": "/account"})
    except Exception:
        logger.exception("order push failed for %s (%s)", order_id, event)
