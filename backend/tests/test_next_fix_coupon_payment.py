"""Next fixes / coupons + payment-status + payouts, API side.

The atomicity guarantees live in Postgres (migrations 028, 029) and are proven
against a real database in test_sql_atomicity_postgres.py. These tests pin the
application behaviour around them, using in-process twins of the SQL
functions: when a coupon use is claimed, released and confirmed, that a failed
claim rolls everything back, that a failed/forged payment never downgrades an
order, and that a duplicate payout is a no-op.
"""
import hashlib
import hmac
import json

import pytest

from tests._next_fix_support import _fresh_rate_limiter, bearer, client, db  # noqa: F401

RZP_SECRET = "fake_razorpay_secret"
WEBHOOK_SECRET = "fake_webhook_secret"
PAST = "2000-01-01T00:00:00+00:00"
FUTURE = "2099-01-01T00:00:00+00:00"


# ---------------------------------------------------------------- fakes
def install_coupon_rpcs(db):
    """In-process twins of claim/release/confirm_order_coupon (migration 028)."""
    def order(oid):
        return next(r for r in db.tables["orders"] if r["id"] == oid)

    def coupon(cid):
        return next(r for r in db.tables["coupons"] if r["id"] == cid)

    def claim(p):
        o = order(p["p_order_id"])
        if not o.get("coupon_id") or o.get("coupon_claimed"):
            return None
        c = coupon(o["coupon_id"])
        limit = c.get("usage_limit")
        if not c["is_active"] or (limit and c["times_used"] >= limit):
            raise Exception("COUPON_UNAVAILABLE")
        c["times_used"] += 1
        o["coupon_claimed"] = True

    def release(p):
        o = order(p["p_order_id"])
        if o.get("coupon_claimed"):
            o["coupon_claimed"] = False
            c = coupon(o["coupon_id"])
            c["times_used"] = max(c["times_used"] - 1, 0)

    def confirm(p):
        o = order(p["p_order_id"])
        if o.get("coupon_id") and not o.get("coupon_claimed"):
            coupon(o["coupon_id"])["times_used"] += 1
            o["coupon_claimed"] = True

    db.rpc_handlers.update(claim_order_coupon=claim, release_order_coupon=release, confirm_order_coupon=confirm)


def product(pid, **kw):
    return {"id": pid, "title": pid.upper(), "is_active": True, "approval_status": "approved",
            "stock_remaining": 10, "stock_total": 10, "sale_price": 100, "mrp": 120,
            "seller_id": None, **kw}


def coupon_row(limit=2, used=0, **kw):
    return {"id": "cpn-1", "code": "SAVE10", "discount_type": "flat", "discount_value": 10,
            "min_order_value": 0, "max_discount": None, "is_active": True, "valid_until": None,
            "usage_limit": limit, "times_used": used, **kw}


@pytest.fixture
def shop(db, monkeypatch):
    import app.routers.orders as orders

    created = []

    class _RzpOrder:
        def create(self, data):
            created.append(data)
            return {"id": "rzp_test_1", "amount": data["amount"], "currency": "INR"}

    class _Rzp:
        order = _RzpOrder()

    monkeypatch.setattr(orders.settings, "SERVICEABLE_PINCODES", "641035")
    monkeypatch.setattr(orders, "get_razorpay_client", lambda: _Rzp())
    monkeypatch.setattr(orders, "send_new_order_email", lambda *a, **k: None)
    monkeypatch.setattr(orders, "send_order_confirmation_email", lambda *a, **k: None)
    db.rzp_orders = created
    db.seed("products", product("cheap"))
    db.seed("addresses", {"id": "addr-alice", "user_id": "alice", "pincode": "641035", "lat": 11.0, "lng": 76.9})
    db.seed("coupons", coupon_row())
    install_coupon_rpcs(db)
    return db


def place(client, coupon="SAVE10"):
    body = {"address_id": "addr-alice", "items": [{"product_id": "cheap", "quantity": 1}]}
    if coupon:
        body["coupon_code"] = coupon
    return client.post("/api/orders", headers=bearer("tok-alice"), json=body)


def calls(db, name):
    return [p for n, p in db.rpc_calls if n == name]


def sign(rp_order, pay):
    return hmac.new(RZP_SECRET.encode(), f"{rp_order}|{pay}".encode(), hashlib.sha256).hexdigest()


def used(db):
    return db.one("coupons", id="cpn-1")["times_used"]


def pending_order(db, oid="order-1", **kw):
    row = {"id": oid, "user_id": "alice", "status": "pending", "payment_status": "pending",
           "razorpay_order_id": "rzp_1", "coupon_id": "cpn-1", "coupon_claimed": True,
           "reserved_until": FUTURE, "total": 90, "order_items": [], **kw}
    db.seed("orders", row)
    return row


# ---------------------------------------------------------------- create_order
class TestClaimAtCheckout:
    def test_coupon_use_is_claimed_atomically_for_the_new_order(self, client, shop):
        r = place(client)
        assert r.status_code == 200, r.text
        order = shop.rows("orders")[0]
        assert calls(shop, "claim_order_coupon") == [{"p_order_id": order["id"]}]
        assert order["coupon_claimed"] is True and used(shop) == 1

    def test_two_checkouts_cannot_both_take_the_last_use(self, client, shop, monkeypatch):
        shop.tables["coupons"][0]["usage_limit"] = 1
        # Both pass the early friendly check (as they would when racing)...
        import app.routers.orders as orders
        monkeypatch.setattr(orders, "_get_active_coupon", lambda sb, code: dict(shop.tables["coupons"][0], times_used=0))
        first, second = place(client), place(client)
        # ...but only one can claim.
        assert (first.status_code, second.status_code) == (200, 400)
        assert "usage limit" in second.json()["detail"]
        assert used(shop) == 1

    def test_failed_claim_rolls_back_stock_and_cancels_the_order_without_charging(self, client, shop, monkeypatch):
        shop.tables["coupons"][0]["usage_limit"] = 1
        import app.routers.orders as orders
        monkeypatch.setattr(orders, "_get_active_coupon", lambda sb, code: dict(shop.tables["coupons"][0], times_used=0))
        assert place(client).status_code == 200
        shop.rzp_orders.clear()
        shop.rpc_calls.clear()
        r = place(client)
        assert r.status_code == 400
        assert [n for n, _ in shop.rpc_calls] == ["reserve_stock_batch", "claim_order_coupon", "restore_stock_batch"]
        loser = shop.rows("orders")[-1]
        assert loser["status"] == "cancelled" and loser["reserved_until"] is None
        assert shop.rzp_orders == []                      # no Razorpay order was ever created

    def test_unexpected_claim_error_also_rolls_back_and_is_a_500_not_a_charge(self, client, shop):
        shop.rpc_handlers["claim_order_coupon"] = lambda p: (_ for _ in ()).throw(Exception("function does not exist"))
        r = place(client)
        assert r.status_code == 500
        assert calls(shop, "restore_stock_batch") and shop.rows("orders")[0]["status"] == "cancelled"
        assert shop.rzp_orders == []

    def test_order_without_a_coupon_never_touches_coupon_functions(self, client, shop):
        assert place(client, coupon=None).status_code == 200
        assert not calls(shop, "claim_order_coupon")

    def test_razorpay_outage_releases_the_claim(self, client, shop, monkeypatch):
        import app.routers.orders as orders

        class _Down:
            class order:
                @staticmethod
                def create(data):
                    raise Exception("razorpay down")

        monkeypatch.setattr(orders, "get_razorpay_client", lambda: _Down())
        assert place(client).status_code == 502
        assert used(shop) == 0                             # slot given back
        assert shop.rows("orders")[0]["coupon_claimed"] is False


# ---------------------------------------------------------------- lifecycle
class TestReleaseOnCancelAndExpiry:
    def test_cancelling_an_unpaid_order_releases_its_coupon_use(self, client, shop):
        pending_order(shop)
        shop.tables["coupons"][0]["times_used"] = 1
        r = client.post("/api/orders/order-1/cancel", headers=bearer("tok-alice"))
        assert r.status_code == 200
        assert used(shop) == 0

    def test_cancelling_twice_releases_only_once(self, client, shop):
        pending_order(shop)
        shop.tables["coupons"][0]["times_used"] = 1
        client.post("/api/orders/order-1/cancel", headers=bearer("tok-alice"))
        client.post("/api/orders/order-1/cancel", headers=bearer("tok-alice"))
        assert used(shop) == 0                             # never goes negative / double-frees

    def test_cancelling_a_paid_order_keeps_the_coupon_redeemed(self, client, shop):
        pending_order(shop, status="paid", payment_status="paid")
        shop.tables["coupons"][0]["times_used"] = 1
        assert client.post("/api/orders/order-1/cancel", headers=bearer("tok-alice")).status_code == 200
        assert used(shop) == 1
        assert not calls(shop, "release_order_coupon")

    def sweep(self, client):
        return client.post("/api/orders/release-expired-reservations", headers={"X-Release-Secret": "fake_release_secret"})

    def test_expired_unpaid_order_releases_its_coupon(self, client, shop):
        pending_order(shop, reserved_until=PAST)
        shop.tables["coupons"][0]["times_used"] = 1
        assert self.sweep(client).json() == {"released_orders": 1}
        assert used(shop) == 0

    def test_unexpired_order_keeps_its_claim(self, client, shop):
        pending_order(shop)
        shop.tables["coupons"][0]["times_used"] = 1
        assert self.sweep(client).json() == {"released_orders": 0}
        assert used(shop) == 1

    def test_abandoned_failed_payment_releases_stock_and_coupon(self, client, shop):
        # Used to free only the coupon and leave the stock reserved for ever, so
        # a failed, abandoned payment locked inventory until the customer
        # cancelled by hand. It now gets the same release as any expired order.
        item = {"product_id": "cheap", "quantity": 2}
        pending_order(shop, payment_status="failed", reserved_until=PAST, order_items=[item])
        shop.tables["coupons"][0]["times_used"] = 1
        assert self.sweep(client).json() == {"released_orders": 1}
        assert used(shop) == 0
        assert calls(shop, "restore_stock_batch") == [
            {"p_items": [{"product_id": "cheap", "qty": 2}]}
        ]
        assert shop.one("orders", id="order-1")["status"] == "cancelled"


# ---------------------------------------------------------------- finalize on payment
def verify(client, order="order-1", rp="rzp_1", pay="pay_1", sig=None):
    return client.post("/api/orders/verify-payment", headers=bearer("tok-alice"), json={
        "order_id": order, "razorpay_order_id": rp, "razorpay_payment_id": pay,
        "razorpay_signature": sig if sig is not None else sign(rp, pay)})


class TestFinalizeOnPayment:
    def test_paying_confirms_the_coupon_and_records_one_redemption(self, client, shop):
        pending_order(shop)
        shop.tables["coupons"][0]["times_used"] = 1
        assert verify(client).status_code == 200
        assert calls(shop, "confirm_order_coupon") == [{"p_order_id": "order-1"}]
        assert used(shop) == 1                             # claim already counted: no double count
        assert len(shop.rows("coupon_redemptions")) == 1

    def test_legacy_or_released_order_is_counted_when_it_is_paid(self, client, shop):
        pending_order(shop, coupon_claimed=False)          # created before 028 / claim was released
        assert verify(client).status_code == 200
        assert used(shop) == 1

    def test_coupon_bookkeeping_failure_never_fails_a_paid_order(self, client, shop):
        pending_order(shop)
        shop.rpc_handlers["confirm_order_coupon"] = lambda p: (_ for _ in ()).throw(Exception("boom"))
        r = verify(client)
        assert r.status_code == 200
        assert shop.one("orders", id="order-1")["payment_status"] == "paid"

    def test_no_read_modify_write_of_times_used_remains(self, client, shop):
        pending_order(shop)
        verify(client)
        assert shop.writes("coupons") == []               # only the database function changes the counter


# ---------------------------------------------------------------- payment status
def webhook(client, event, rp_order="rzp_1", pay="pay_9"):
    # Real Razorpay events always carry the amount (paise) and currency. The test order's total is 90 rupees.
    entity = {"order_id": rp_order, "id": pay, "amount": 9000, "currency": "INR"}
    body = json.dumps({"event": event, "payload": {"payment": {"entity": entity}}}).encode()
    sig = hmac.new(WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()
    return client.post("/api/orders/webhooks/razorpay", content=body,
                       headers={"X-Razorpay-Signature": sig, "Content-Type": "application/json"})


class TestPaymentStatusIsNotDowngraded:
    def test_invalid_signature_leaves_the_order_completely_untouched(self, client, shop):
        pending_order(shop)
        before = shop.one("orders", id="order-1")
        assert verify(client, sig="deadbeef").status_code == 400
        assert shop.one("orders", id="order-1") == before
        assert shop.writes("orders") == []

    def test_invalid_signature_on_a_paid_order_does_not_flip_it(self, client, shop):
        pending_order(shop, status="paid", payment_status="paid")
        assert verify(client, sig="deadbeef").status_code == 400
        assert shop.one("orders", id="order-1")["payment_status"] == "paid"

    def test_late_payment_failed_event_cannot_flip_a_paid_order(self, client, shop):
        pending_order(shop, status="paid", payment_status="paid")
        assert webhook(client, "payment.failed").status_code == 200
        assert shop.one("orders", id="order-1")["payment_status"] == "paid"

    def test_payment_failed_event_still_marks_a_pending_order_failed(self, client, shop):
        pending_order(shop)
        assert webhook(client, "payment.failed").status_code == 200
        assert shop.one("orders", id="order-1")["payment_status"] == "failed"

    def test_duplicate_failed_event_is_harmless(self, client, shop):
        pending_order(shop, payment_status="failed")
        assert webhook(client, "payment.failed").status_code == 200
        assert shop.one("orders", id="order-1")["payment_status"] == "failed"

    def test_captured_event_for_an_unknown_order_is_acknowledged_not_a_500(self, client, shop):
        r = webhook(client, "payment.captured", rp_order="rzp_unknown")
        assert r.status_code == 200 and r.json()["status"] == "ignored"


# ---------------------------------------------------------------- payouts
class TestDuplicatePayoutIsANoop:
    def setup_delivery(self, db):
        db.seed("sellers", {"id": "s-1", "user_id": "user-s1", "status": "approved", "commission_rate": 10})
        db.seed("orders", {"id": "o-1", "status": "shipped", "payment_status": "paid", "user_id": "alice"})
        db.seed("order_items", {"id": "oi-1", "order_id": "o-1", "products": {"seller_id": "s-1"},
                                "price_snapshot": 100, "quantity": 2, "seller_fulfillment_status": "shipped"})

    def deliver(self, client):
        # F-2: delivery is confirmed by the customer, not the seller.
        return client.post("/api/orders/items/oi-1/confirm-delivery", headers=bearer("tok-alice"))

    def test_normal_delivery_creates_one_payout(self, client, db):
        self.setup_delivery(db)
        assert self.deliver(client).status_code == 200
        payouts = db.rows("seller_payouts")
        assert len(payouts) == 1 and payouts[0]["order_item_id"] == "oi-1" and payouts[0]["net_amount"] == 180

    def test_losing_the_race_to_the_unique_constraint_is_swallowed(self, client, db, monkeypatch):
        """Two requests pass the existence check together; the database's UNIQUE
        constraint (029) rejects the second insert. That must not surface as a 500
        and must not create a second payout."""
        self.setup_delivery(db)
        real_table = db.table

        def table(name):
            q = real_table(name)
            if name == "seller_payouts":
                real_execute = q.execute

                def execute():
                    if q.op == "insert":
                        raise Exception('duplicate key value violates unique constraint "seller_payouts_order_item_id_key"')
                    return real_execute()
                q.execute = execute
            return q

        monkeypatch.setattr(db, "table", table)
        r = self.deliver(client)
        assert r.status_code == 200
        assert db.rows("seller_payouts") == []
        assert db.one("order_items", id="oi-1")["seller_fulfillment_status"] == "delivered"

    def test_other_database_errors_are_not_swallowed(self, client, db, monkeypatch):
        self.setup_delivery(db)
        real_table = db.table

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

        monkeypatch.setattr(db, "table", table)
        with pytest.raises(Exception, match="connection reset"):
            self.deliver(client)
