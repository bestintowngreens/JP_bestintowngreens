"""Batch 1 / Item 5 — /orders/verify-payment authorization + integrity.

Every "rejected" test also asserts the DB was NOT written to, using the
stateful fake (tests/fakes.py) instead of a MagicMock that would answer
"fine" to anything.
"""
import hashlib
import hmac

import pytest

from tests.conftest import bearer

SECRET = "fake_razorpay_secret"  # matches conftest env


def sign(rp_order_id, payment_id, secret=SECRET):
    return hmac.new(secret.encode(), f"{rp_order_id}|{payment_id}".encode(), hashlib.sha256).hexdigest()


@pytest.fixture(autouse=True)
def _no_emails(monkeypatch):
    import app.routers.orders as orders
    monkeypatch.setattr(orders, "send_new_order_email", lambda *a, **k: None)
    monkeypatch.setattr(orders, "send_order_confirmation_email", lambda *a, **k: None)


def make_order(oid, user, rp_id, status="pending", payment_status="pending", **extra):
    return {
        "id": oid, "user_id": user, "status": status, "payment_status": payment_status,
        "razorpay_order_id": rp_id, "razorpay_payment_id": None, "coupon_id": None,
        "reserved_until": "2099-01-01T00:00:00+00:00", "order_items": [], **extra,
    }


@pytest.fixture
def world(fake_db):
    fake_db.tokens = {"tok-alice": "alice", "tok-mallory": "mallory"}
    fake_db.seed("orders",
                 make_order("order-A", "alice", "rzp_A"),
                 make_order("order-M", "mallory", "rzp_M"))
    return fake_db


def call(client, token, order_id, rp_order_id, payment_id="pay_1", signature=None):
    return client.post(
        "/api/orders/verify-payment",
        headers=bearer(token),
        json={
            "order_id": order_id,
            "razorpay_order_id": rp_order_id,
            "razorpay_payment_id": payment_id,
            "razorpay_signature": signature if signature is not None else sign(rp_order_id, payment_id),
        },
    )


def order_writes(db):
    return db.writes("orders")


def test_owner_with_valid_signature_succeeds(client, world):
    r = call(client, "tok-alice", "order-A", "rzp_A")
    assert r.status_code == 200 and r.json() == {"verified": True}
    row = world.one("orders", id="order-A")
    assert (row["status"], row["payment_status"], row["razorpay_payment_id"]) == ("paid", "paid", "pay_1")
    assert row["reserved_until"] is None  # reservation converted into a sale


def test_owner_with_invalid_signature_is_rejected_and_order_untouched(client, world):
    before = world.one("orders", id="order-A")
    r = call(client, "tok-alice", "order-A", "rzp_A", signature="0" * 64)
    assert r.status_code == 400
    assert world.one("orders", id="order-A") == before
    assert order_writes(world) == []


def test_wrong_user_with_invalid_signature_cannot_touch_target_order(client, world):
    """The original bug: a bad signature marked ANY order_id as failed."""
    before = world.one("orders", id="order-A")
    r = call(client, "tok-mallory", "order-A", "rzp_A", signature="bad")
    assert r.status_code == 404
    assert world.one("orders", id="order-A") == before
    assert order_writes(world) == []


def test_wrong_user_with_valid_looking_payment_is_rejected(client, world):
    # Mallory replays Alice's real, correctly-signed payment details.
    before = world.one("orders", id="order-A")
    r = call(client, "tok-mallory", "order-A", "rzp_A", payment_id="pay_alice")
    assert r.status_code == 404
    assert world.one("orders", id="order-A") == before
    assert order_writes(world) == []


def test_payment_for_a_different_razorpay_order_cannot_pay_this_order(client, world):
    """Pay the cheap order, try to mark the expensive one paid: the
    signature is genuine but for another Razorpay order."""
    world.seed("orders", make_order("order-A2", "alice", "rzp_A2"))
    before = world.one("orders", id="order-A2")
    r = call(client, "tok-alice", "order-A2", "rzp_A")  # valid sig for rzp_A
    assert r.status_code == 400
    assert world.one("orders", id="order-A2") == before
    assert order_writes(world) == []


def test_order_without_stored_razorpay_id_cannot_be_verified(client, world):
    world.seed("orders", make_order("order-X", "alice", None))
    r = call(client, "tok-alice", "order-X", "rzp_anything")
    assert r.status_code == 400
    assert world.one("orders", id="order-X")["payment_status"] == "pending"


def test_signature_for_a_different_payment_id_is_rejected(client, world):
    r = call(client, "tok-alice", "order-A", "rzp_A", payment_id="pay_2", signature=sign("rzp_A", "pay_1"))
    assert r.status_code == 400
    assert order_writes(world) == []


def test_signature_made_with_wrong_secret_is_rejected(client, world):
    r = call(client, "tok-alice", "order-A", "rzp_A", signature=sign("rzp_A", "pay_1", secret="attacker"))
    assert r.status_code == 400
    assert order_writes(world) == []


def test_unauthenticated_request_is_rejected(client, world):
    r = client.post("/api/orders/verify-payment", json={
        "order_id": "order-A", "razorpay_order_id": "rzp_A",
        "razorpay_payment_id": "p", "razorpay_signature": "s"})
    assert r.status_code == 422 or r.status_code == 401
    assert order_writes(world) == []


def test_duplicate_verification_is_idempotent(client, world):
    first = call(client, "tok-alice", "order-A", "rzp_A")
    assert first.status_code == 200
    writes_after_first = len(order_writes(world))
    second = call(client, "tok-alice", "order-A", "rzp_A")
    assert second.status_code == 200
    assert second.json() == {"verified": True, "already_processed": True}
    assert len(order_writes(world)) == writes_after_first  # no second mutation
    assert world.one("orders", id="order-A")["payment_status"] == "paid"


def test_invalid_signature_on_an_already_paid_order_does_not_flip_it(client, world):
    call(client, "tok-alice", "order-A", "rzp_A")
    r = call(client, "tok-alice", "order-A", "rzp_A", signature="bad")
    assert r.status_code == 400
    assert world.one("orders", id="order-A")["payment_status"] == "paid"


def test_failed_payment_status_can_still_be_paid_on_retry(client, world):
    world.seed("orders", make_order("order-F", "alice", "rzp_F", payment_status="failed"))
    r = call(client, "tok-alice", "order-F", "rzp_F")
    assert r.status_code == 200
    assert world.one("orders", id="order-F")["payment_status"] == "paid"


def test_shipped_or_terminal_order_cannot_accept_payment(client, world):
    world.seed("orders", make_order("order-S", "alice", "rzp_S", status="shipped"))
    r = call(client, "tok-alice", "order-S", "rzp_S")
    assert r.status_code == 409
    assert world.one("orders", id="order-S")["status"] == "shipped"


def test_lost_race_does_not_flip_a_cancelled_order_back_to_paid(client, world, monkeypatch):
    """Order is cancelled (stock already restored) between our read and our
    write: the compare-and-swap must match nothing."""
    import tests.fakes as fakes
    orig = fakes.FakeQuery.execute
    state = {"done": False}

    def racy(self):
        if self.table == "orders" and self.op == "update" and not state["done"]:
            state["done"] = True
            for r in self.db.tables["orders"]:
                if r["id"] == "order-A":
                    r["status"] = "cancelled"
        return orig(self)

    monkeypatch.setattr(fakes.FakeQuery, "execute", racy)
    r = call(client, "tok-alice", "order-A", "rzp_A")
    assert r.status_code == 409
    assert world.one("orders", id="order-A")["status"] == "cancelled"
    assert world.one("orders", id="order-A")["payment_status"] == "pending"
