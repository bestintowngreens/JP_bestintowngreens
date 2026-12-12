"""F-2 fix: a seller can no longer mark an item 'delivered'.

'delivered' (which queues the seller's payout for admin approval) is set only
by the customer confirming receipt, or by a signed courier webhook. Both go
through app/core/delivery.py::mark_item_delivered.
"""
import hashlib
import hmac
import json

import pytest

from tests._next_fix_support import _fresh_rate_limiter, bearer, client, db  # noqa: F401

COURIER_SECRET = "fake_courier_secret"


@pytest.fixture(autouse=True)
def _courier_secret(monkeypatch):
    from app.core.config import settings
    monkeypatch.setattr(settings, "COURIER_WEBHOOK_SECRET", COURIER_SECRET, raising=False)


@pytest.fixture
def shop(db):
    db.tokens["tok-admin"] = "admin-1"
    db.seed("admin_users", {"id": "admin-1"})
    db.seed("sellers",
            {"id": "s-1", "user_id": "user-s1", "status": "approved", "commission_rate": 10},
            {"id": "s-2", "user_id": "user-s2", "status": "approved", "commission_rate": 20})
    db.seed("orders",
            {"id": "o-1", "user_id": "alice", "status": "shipped", "payment_status": "paid"},
            {"id": "o-cancelled", "user_id": "alice", "status": "cancelled", "payment_status": "paid"},
            {"id": "o-unpaid", "user_id": "alice", "status": "pending", "payment_status": "pending"})
    db.seed("order_items",
            {"id": "oi-shipped", "order_id": "o-1", "products": {"seller_id": "s-1"}, "price_snapshot": 100,
             "quantity": 2, "seller_fulfillment_status": "shipped", "tracking_number": "TRK1",
             "courier_name": "BlueDart"},
            {"id": "oi-packed", "order_id": "o-1", "products": {"seller_id": "s-1"}, "price_snapshot": 50,
             "quantity": 1, "seller_fulfillment_status": "packed"},
            {"id": "oi-pending", "order_id": "o-1", "products": {"seller_id": "s-1"}, "price_snapshot": 50,
             "quantity": 1, "seller_fulfillment_status": "pending"},
            {"id": "oi-cancelled", "order_id": "o-cancelled", "products": {"seller_id": "s-1"},
             "price_snapshot": 100, "quantity": 1, "seller_fulfillment_status": "shipped"},
            {"id": "oi-unpaid", "order_id": "o-unpaid", "products": {"seller_id": "s-1"},
             "price_snapshot": 100, "quantity": 1, "seller_fulfillment_status": "shipped"})
    return db


def confirm(client, item_id, token="tok-alice"):
    return client.post(f"/api/orders/items/{item_id}/confirm-delivery", headers=bearer(token))


def seller_fulfill(client, item_id, status, token="tok-seller1", **extra):
    return client.put(f"/api/seller/orders/{item_id}/fulfill", headers=bearer(token), json={"status": status, **extra})


def handoff(client, item_id, token="tok-admin"):
    return client.post(f"/api/admin/order-items/{item_id}/mark-shipped", headers=bearer(token))


def courier(client, payload, secret=COURIER_SECRET, signature=None):
    body = json.dumps(payload).encode()
    sig = signature if signature is not None else hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return client.post("/api/orders/webhooks/courier", content=body,
                       headers={"X-Courier-Signature": sig, "Content-Type": "application/json"})


# ------------------------------------------------------- seller side
class TestSellerCannotDeliver:
    @pytest.mark.parametrize("item", ["oi-shipped", "oi-packed", "oi-pending", "oi-cancelled", "oi-unpaid"])
    def test_delivered_is_refused_for_every_item_state(self, client, shop, item):
        r = seller_fulfill(client, item, "delivered")
        assert r.status_code == 403, r.text
        assert shop.one("order_items", id=item)["seller_fulfillment_status"] != "delivered"
        assert shop.writes("order_items") == [] and shop.writes("seller_payouts") == []

    def test_seller_packs_then_platform_hands_to_delivery(self, client, shop):
        assert seller_fulfill(client, "oi-pending", "packed").status_code == 200
        assert seller_fulfill(client, "oi-pending", "shipped").status_code == 403
        assert seller_fulfill(client, "oi-pending", "delivered").status_code == 403
        assert shop.one("order_items", id="oi-pending")["seller_fulfillment_status"] == "packed"
        assert handoff(client, "oi-pending").status_code == 200
        assert shop.one("order_items", id="oi-pending")["seller_fulfillment_status"] == "shipped"
        assert shop.rows("seller_payouts") == []

    def test_seller_can_pack_but_only_platform_can_ship(self, client, shop):
        assert seller_fulfill(client, "oi-packed", "packed").status_code == 200
        assert seller_fulfill(client, "oi-packed", "shipped", tracking_number="  T9  ", courier_name="DTDC").status_code == 403
        assert handoff(client, "oi-packed").status_code == 200
        row = shop.one("order_items", id="oi-packed")
        assert row["seller_fulfillment_status"] == "shipped"

    def test_seller_cannot_rewind_a_delivered_item(self, client, shop):
        assert confirm(client, "oi-shipped").status_code == 200
        assert seller_fulfill(client, "oi-shipped", "packed").status_code == 409
        assert seller_fulfill(client, "oi-shipped", "shipped").status_code == 403
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "delivered"

    def test_seller_write_is_a_noop_if_delivery_lands_between_read_and_write(self, client, shop, monkeypatch):
        """Customer confirms after the seller's read but before the seller's write."""
        real_table = shop.table
        state = {"done": False}

        def table(name):
            q = real_table(name)
            if name == "orders" and not state["done"]:
                state["done"] = True
                for r in shop.tables["order_items"]:
                    if r["id"] == "oi-shipped":
                        r["seller_fulfillment_status"] = "delivered"
            return q

        monkeypatch.setattr(shop, "table", table)
        seller_fulfill(client, "oi-shipped", "packed")
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "delivered"


class TestPlatformDeliveryHandoff:
    def test_admin_can_hand_item_to_delivery_after_seller_packs(self, client, shop):
        assert seller_fulfill(client, "oi-packed", "packed").status_code == 200
        response = handoff(client, "oi-packed")
        assert response.status_code == 200, response.text
        assert shop.one("order_items", id="oi-packed")["seller_fulfillment_status"] == "shipped"

    def test_admin_cannot_handoff_partner_item_before_it_is_packed(self, client, shop):
        response = handoff(client, "oi-pending")
        assert response.status_code == 409
        assert shop.one("order_items", id="oi-pending")["seller_fulfillment_status"] == "pending"


# ----------------------------------------------------- customer confirms
class TestCustomerConfirmsDelivery:
    def test_owner_confirms_shipped_item_and_payout_is_queued(self, client, shop):
        r = confirm(client, "oi-shipped")
        assert r.status_code == 200 and r.json() == {"delivered": True, "already_confirmed": False}
        item = shop.one("order_items", id="oi-shipped")
        assert item["seller_fulfillment_status"] == "delivered" and item["delivered_at"]
        (payout,) = shop.rows("seller_payouts")
        assert payout["order_item_id"] == "oi-shipped" and payout["status"] == "pending"
        assert (payout["amount"], payout["commission_amount"], payout["net_amount"]) == (200, 20, 180)

    def test_confirming_twice_is_harmless(self, client, shop):
        assert confirm(client, "oi-shipped").status_code == 200
        r = confirm(client, "oi-shipped")
        assert r.status_code == 200 and r.json()["already_confirmed"] is True
        assert len(shop.rows("seller_payouts")) == 1

    def test_someone_elses_item_is_a_404_and_writes_nothing(self, client, shop):
        assert confirm(client, "oi-shipped", token="tok-mallory").status_code == 404
        assert shop.writes("order_items") == [] and shop.writes("seller_payouts") == []

    def test_seller_cannot_confirm_delivery_of_their_own_item(self, client, shop):
        # tok-seller1 is a different user from the order's customer.
        assert confirm(client, "oi-shipped", token="tok-seller1").status_code == 404
        assert shop.rows("seller_payouts") == []

    def test_unknown_item_is_a_404(self, client, shop):
        assert confirm(client, "nope").status_code == 404

    def test_requires_login(self, client, shop):
        assert client.post("/api/orders/items/oi-shipped/confirm-delivery").status_code in (401, 403, 422)  # 422 = missing Authorization header, as on every authed route
        assert shop.rows("seller_payouts") == []

    @pytest.mark.parametrize("item", ["oi-packed", "oi-pending"])
    def test_an_unshipped_item_cannot_be_confirmed(self, client, shop, item):
        r = confirm(client, item)
        assert r.status_code == 409, r.text
        assert shop.one("order_items", id=item)["seller_fulfillment_status"] != "delivered"
        assert shop.rows("seller_payouts") == []

    @pytest.mark.parametrize("item", ["oi-cancelled", "oi-unpaid"])
    def test_a_dead_or_unpaid_order_cannot_produce_a_payout(self, client, shop, item):
        assert confirm(client, item).status_code == 409
        assert shop.rows("seller_payouts") == []
        assert shop.one("order_items", id=item)["seller_fulfillment_status"] == "shipped"

    def test_a_failed_payout_insert_leaves_the_item_shipped_so_it_can_be_retried(self, client, shop, monkeypatch):
        real_table = shop.table

        def table(name):
            q = real_table(name)
            if name == "seller_payouts":
                real_execute = q.execute

                def execute():
                    if q.op == "insert":
                        raise Exception("connection reset")
                    return real_execute()
                q.execute = execute
            return q

        monkeypatch.setattr(shop, "table", table)
        with pytest.raises(Exception, match="connection reset"):
            confirm(client, "oi-shipped")
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "shipped"

    def test_order_status_rolls_up_only_when_every_item_is_delivered(self, client, shop):
        shop.seed("orders", {"id": "o-2", "user_id": "alice", "status": "shipped", "payment_status": "paid"})
        shop.seed("order_items",
                  {"id": "a", "order_id": "o-2", "products": {"seller_id": "s-1"}, "price_snapshot": 10, "quantity": 1,
                   "seller_fulfillment_status": "shipped"},
                  {"id": "b", "order_id": "o-2", "products": {"seller_id": "s-2"}, "price_snapshot": 10, "quantity": 1,
                   "seller_fulfillment_status": "shipped"})
        assert confirm(client, "a").status_code == 200
        assert shop.one("orders", id="o-2")["status"] == "shipped"
        assert confirm(client, "b").status_code == 200
        order = shop.one("orders", id="o-2")
        assert order["status"] == "delivered" and order["delivered_at"]

    def test_commission_uses_the_owning_sellers_rate(self, client, shop):
        shop.seed("orders", {"id": "o-3", "user_id": "alice", "status": "shipped", "payment_status": "paid"})
        shop.seed("order_items", {"id": "c", "order_id": "o-3", "products": {"seller_id": "s-2"}, "price_snapshot": 100,
                                  "quantity": 1, "seller_fulfillment_status": "shipped"})
        assert confirm(client, "c").status_code == 200
        (payout,) = shop.rows("seller_payouts")
        assert payout["seller_id"] == "s-2" and payout["net_amount"] == 80


# ------------------------------------------------------ courier webhook
class TestCourierWebhook:
    def test_disabled_without_a_secret(self, client, shop, monkeypatch):
        from app.core.config import settings
        monkeypatch.setattr(settings, "COURIER_WEBHOOK_SECRET", "", raising=False)
        assert courier(client, {"tracking_number": "TRK1", "status": "delivered"}, signature="x").status_code == 503
        assert shop.rows("seller_payouts") == []

    def test_bad_signature_is_rejected(self, client, shop):
        r = courier(client, {"tracking_number": "TRK1", "status": "delivered"}, signature="deadbeef")
        assert r.status_code == 400
        assert shop.rows("seller_payouts") == []
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "shipped"

    def test_signature_from_the_wrong_secret_is_rejected(self, client, shop):
        assert courier(client, {"tracking_number": "TRK1", "status": "delivered"}, secret="other").status_code == 400

    def test_signed_delivery_marks_item_delivered_and_queues_payout(self, client, shop):
        r = courier(client, {"tracking_number": "TRK1", "status": "delivered", "courier_name": "bluedart"})
        assert r.status_code == 200 and r.json() == {"status": "ok", "delivered": 1, "skipped": 0}
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "delivered"
        assert len(shop.rows("seller_payouts")) == 1

    def test_replayed_event_creates_no_second_payout(self, client, shop):
        payload = {"tracking_number": "TRK1", "status": "delivered"}
        courier(client, payload)
        r = courier(client, payload)
        assert r.status_code == 200 and r.json()["status"] == "ignored"
        assert len(shop.rows("seller_payouts")) == 1

    def test_non_delivery_events_are_ignored(self, client, shop):
        r = courier(client, {"tracking_number": "TRK1", "status": "in_transit"})
        assert r.json()["status"] == "ignored"
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "shipped"

    def test_unknown_tracking_number_is_acknowledged_not_an_error(self, client, shop):
        r = courier(client, {"tracking_number": "NOPE", "status": "delivered"})
        assert r.status_code == 200 and r.json()["status"] == "ignored"

    def test_missing_tracking_number_is_a_400(self, client, shop):
        assert courier(client, {"status": "delivered"}).status_code == 400

    def test_only_shipped_items_are_delivered(self, client, shop):
        shop.seed("order_items", {"id": "oi-x", "order_id": "o-1", "products": {"seller_id": "s-1"},
                                  "price_snapshot": 1, "quantity": 1, "seller_fulfillment_status": "packed",
                                  "tracking_number": "TRK-PACKED"})
        assert courier(client, {"tracking_number": "TRK-PACKED", "status": "delivered"}).json()["status"] == "ignored"
        assert shop.one("order_items", id="oi-x")["seller_fulfillment_status"] == "packed"

    def test_courier_name_mismatch_is_not_delivered(self, client, shop):
        r = courier(client, {"tracking_number": "TRK1", "status": "delivered", "courier_name": "DTDC"})
        assert r.json()["status"] == "ignored"
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "shipped"

    def test_a_tracking_number_copied_by_another_seller_is_ambiguous_and_delivers_nothing(self, client, shop):
        """Seller 2 types seller 1's real tracking number on their own shipped item,
        hoping the courier's 'delivered' event pays them out too."""
        shop.seed("orders", {"id": "o-9", "user_id": "bob", "status": "shipped", "payment_status": "paid"})
        shop.seed("order_items", {"id": "oi-copy", "order_id": "o-9", "products": {"seller_id": "s-2"},
                                  "price_snapshot": 999, "quantity": 1, "seller_fulfillment_status": "shipped",
                                  "tracking_number": "TRK1"})
        r = courier(client, {"tracking_number": "TRK1", "status": "delivered"})
        assert r.status_code == 200 and r.json()["status"] == "ambiguous"
        assert shop.rows("seller_payouts") == []
        assert shop.one("order_items", id="oi-copy")["seller_fulfillment_status"] == "shipped"
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "shipped"

    def test_one_parcel_covering_two_items_of_the_same_order_delivers_both(self, client, shop):
        shop.seed("order_items", {"id": "oi-second", "order_id": "o-1", "products": {"seller_id": "s-1"},
                                  "price_snapshot": 30, "quantity": 1, "seller_fulfillment_status": "shipped",
                                  "tracking_number": "TRK1", "courier_name": "BlueDart"})
        r = courier(client, {"tracking_number": "TRK1", "status": "delivered"})
        assert r.json() == {"status": "ok", "delivered": 2, "skipped": 0}
        assert len(shop.rows("seller_payouts")) == 2

    def test_cancelled_order_is_skipped_not_paid(self, client, shop):
        shop.tables["order_items"] = [r for r in shop.tables["order_items"] if r["id"] != "oi-shipped"]
        shop.seed("order_items", {"id": "oi-dead", "order_id": "o-cancelled", "products": {"seller_id": "s-1"},
                                  "price_snapshot": 1, "quantity": 1, "seller_fulfillment_status": "shipped",
                                  "tracking_number": "TRK-DEAD"})
        r = courier(client, {"tracking_number": "TRK-DEAD", "status": "delivered"})
        assert r.status_code == 200 and r.json() == {"status": "ok", "delivered": 0, "skipped": 1}
        assert shop.rows("seller_payouts") == []


# ------------------------------------------------------ auto-confirm sweep
def sweep(client, secret="fake_release_secret"):
    return client.post("/api/orders/sweep-stale-shipments", headers={"X-Release-Secret": secret})


class TestAutoConfirmSweep:
    def test_requires_the_release_secret(self, client, shop):
        assert sweep(client, secret="wrong").status_code == 401
        assert shop.rows("seller_payouts") == []

    def test_a_recently_shipped_item_is_left_alone(self, client, shop, monkeypatch):
        from app.core.config import settings
        monkeypatch.setattr(settings, "AUTO_CONFIRM_DELIVERY_DAYS", 14, raising=False)
        r = sweep(client)
        assert r.status_code == 200 and r.json() == {"status": "ok", "confirmed": 0, "skipped": 0}
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "shipped"
        assert shop.rows("seller_payouts") == []

    def test_a_long_stale_shipped_item_is_auto_confirmed_and_paid_out(self, client, shop, monkeypatch):
        import datetime as dt
        from app.core.config import settings
        monkeypatch.setattr(settings, "AUTO_CONFIRM_DELIVERY_DAYS", 14, raising=False)
        old = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=20)).isoformat()
        next(r for r in shop.tables["order_items"] if r["id"] == "oi-shipped")["shipped_at"] = old
        r = sweep(client)
        assert r.status_code == 200 and r.json() == {"status": "ok", "confirmed": 1, "skipped": 0}
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "delivered"
        assert len(shop.rows("seller_payouts")) == 1

    def test_disabled_when_the_setting_is_zero(self, client, shop, monkeypatch):
        import datetime as dt
        from app.core.config import settings
        monkeypatch.setattr(settings, "AUTO_CONFIRM_DELIVERY_DAYS", 0, raising=False)
        old = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=999)).isoformat()
        shop.one("order_items", id="oi-shipped")["shipped_at"] = old
        r = sweep(client)
        assert r.status_code == 200 and r.json() == {"status": "disabled", "confirmed": 0, "skipped": 0}
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "shipped"

    def test_a_stale_item_on_a_cancelled_order_is_skipped_not_paid(self, client, shop, monkeypatch):
        import datetime as dt
        from app.core.config import settings
        monkeypatch.setattr(settings, "AUTO_CONFIRM_DELIVERY_DAYS", 14, raising=False)
        old = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=20)).isoformat()
        next(r for r in shop.tables["order_items"] if r["id"] == "oi-cancelled")["shipped_at"] = old
        next(r for r in shop.tables["order_items"] if r["id"] == "oi-shipped")["shipped_at"] = old
        r = sweep(client)
        assert r.status_code == 200 and r.json() == {"status": "ok", "confirmed": 1, "skipped": 1}
        assert shop.one("order_items", id="oi-cancelled")["seller_fulfillment_status"] == "shipped"
        assert len(shop.rows("seller_payouts")) == 1

    def test_re_running_the_sweep_creates_no_second_payout(self, client, shop, monkeypatch):
        import datetime as dt
        from app.core.config import settings
        monkeypatch.setattr(settings, "AUTO_CONFIRM_DELIVERY_DAYS", 14, raising=False)
        old = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=20)).isoformat()
        next(r for r in shop.tables["order_items"] if r["id"] == "oi-shipped")["shipped_at"] = old
        sweep(client)
        r = sweep(client)
        assert r.json() == {"status": "ok", "confirmed": 0, "skipped": 0}
        assert len(shop.rows("seller_payouts")) == 1


# ------------------------------------------------------ admin manual override
class TestAdminManualDelivery:
    def override(self, client, item_id, token="tok-admin"):
        return client.post(f"/api/admin/order-items/{item_id}/mark-delivered", headers=bearer(token))

    def test_admin_can_mark_a_shipped_item_delivered(self, client, shop):
        r = self.override(client, "oi-shipped")
        assert r.status_code == 200 and r.json() == {"delivered": True, "already_confirmed": False}
        assert shop.one("order_items", id="oi-shipped")["seller_fulfillment_status"] == "delivered"
        assert len(shop.rows("seller_payouts")) == 1

    def test_non_admin_is_refused(self, client, shop):
        r = self.override(client, "oi-shipped", token="tok-alice")
        assert r.status_code == 403
        assert shop.rows("seller_payouts") == []

    def test_admin_cannot_deliver_an_unshipped_item(self, client, shop):
        assert self.override(client, "oi-packed").status_code == 409
        assert shop.rows("seller_payouts") == []

    def test_admin_cannot_deliver_an_item_on_an_unpaid_or_cancelled_order(self, client, shop):
        assert self.override(client, "oi-unpaid").status_code == 409
        assert self.override(client, "oi-cancelled").status_code == 409
        assert shop.rows("seller_payouts") == []

    def test_calling_twice_is_harmless(self, client, shop):
        self.override(client, "oi-shipped")
        r = self.override(client, "oi-shipped")
        assert r.json()["already_confirmed"] is True
        assert len(shop.rows("seller_payouts")) == 1
