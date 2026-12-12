"""Tests for the four follow-up fixes after the security audit:

  1. admin_sellers.request_product_revision no longer crashes (undefined `sb`)
     and a static check guards against that whole class of mistake.
  2. (conftest fixtures restored - covered by the suite running at all.)
  3. release_expired_reservations also releases FAILED-payment orders once
     their hold has passed, without ever cancelling an order that got paid.
  4. POST /api/orders is rate limited, and one account can only hold a bounded
     amount of stock with unpaid orders.
"""
import ast
import pathlib

import pytest

from tests._next_fix_support import _fresh_rate_limiter, bearer, client, db  # noqa: F401
from tests.test_next_fix_coupon_payment import (  # noqa: F401
    FUTURE, PAST, calls, pending_order, place, product, shop,
)


# ============================================================ 1. revision endpoint
REVISION_URL = "/api/admin/sellers/products/requests/{rid}/request-revision"


@pytest.fixture
def admin(client, db):
    from app.core.roles import require_admin
    from app.main import app

    # moderation_decide_change_request() re-verifies the actor against
    # admin_users itself (see app/core/moderation.py) rather than trusting
    # that require_admin() already checked it — that's the whole point of
    # the double-check — so bypassing the dependency here isn't enough on
    # its own; the fake DB needs the same admin_users row a real approval
    # would have.
    db.seed("admin_users", {"id": "admin-1"})
    app.dependency_overrides[require_admin] = lambda: "admin-1"
    yield
    app.dependency_overrides.pop(require_admin, None)


def seed_request(db, change_type="new", status="pending"):
    db.seed("products", {"id": "prod-1", "title": "T", "approval_status": "pending", "is_active": False})
    db.seed("product_change_requests", {
        "id": "req-1", "product_id": "prod-1", "seller_id": "s1",
        "change_type": change_type, "status": status, "proposed_data": {},
    })


class TestRequestRevision:
    def test_sends_a_new_listing_back_and_keeps_it_unpublished(self, client, db, admin):
        seed_request(db)
        r = client.put(REVISION_URL.format(rid="req-1"), params={"admin_notes": "Photo is blurry"})
        assert r.status_code == 200, r.text
        req = db.one("product_change_requests", id="req-1")
        assert req["status"] == "needs_revision" and req["admin_notes"] == "Photo is blurry"
        prod = db.one("products", id="prod-1")
        assert prod["approval_status"] == "needs_revision" and prod["is_active"] is False

    def test_blank_note_is_rejected(self, client, db, admin):
        seed_request(db)
        assert client.put(REVISION_URL.format(rid="req-1"), params={"admin_notes": "  "}).status_code == 400
        assert db.one("product_change_requests", id="req-1")["status"] == "pending"

    def test_an_already_reviewed_request_conflicts(self, client, db, admin):
        seed_request(db, status="approved")
        assert client.put(REVISION_URL.format(rid="req-1"), params={"admin_notes": "x"}).status_code == 409

    def test_unknown_request_is_404(self, client, db, admin):
        assert client.put(REVISION_URL.format(rid="nope"), params={"admin_notes": "x"}).status_code == 404


def test_no_undefined_names_anywhere_in_app():
    """request_product_revision shipped with `sb` never defined, which only fails
    at call time. pyflakes finds that whole class of bug statically."""
    pyflakes_api = pytest.importorskip("pyflakes.api")
    from pyflakes.reporter import Reporter
    import io

    problems = []
    for path in sorted(pathlib.Path(__file__).resolve().parent.parent.joinpath("app").rglob("*.py")):
        out = io.StringIO()
        pyflakes_api.check(path.read_text(), str(path), Reporter(out, out))
        problems += [line for line in out.getvalue().splitlines() if "undefined name" in line]
    assert not problems, "\n".join(problems)


# ============================================================ 3. failed-payment release
class TestFailedPaymentRelease:
    def sweep(self, client):
        return client.post("/api/orders/release-expired-reservations",
                           headers={"X-Release-Secret": "fake_release_secret"})

    ITEM = {"product_id": "cheap", "quantity": 2}

    def test_expired_failed_order_is_cancelled_and_its_stock_restored(self, client, shop):
        pending_order(shop, payment_status="failed", reserved_until=PAST, order_items=[self.ITEM])
        assert self.sweep(client).json() == {"released_orders": 1}
        assert shop.one("orders", id="order-1")["status"] == "cancelled"
        assert len(calls(shop, "restore_stock_batch")) == 1

    def test_failed_order_still_inside_its_hold_is_left_for_a_retry(self, client, shop):
        pending_order(shop, payment_status="failed", reserved_until=FUTURE, order_items=[self.ITEM])
        assert self.sweep(client).json() == {"released_orders": 0}
        assert shop.one("orders", id="order-1")["status"] == "pending"
        assert not calls(shop, "restore_stock_batch")

    def test_a_paid_order_is_never_released(self, client, shop):
        pending_order(shop, status="paid", payment_status="paid", reserved_until=PAST, order_items=[self.ITEM])
        assert self.sweep(client).json() == {"released_orders": 0}
        assert shop.one("orders", id="order-1")["status"] == "paid"
        assert not calls(shop, "restore_stock_batch")

    def test_a_payment_landing_mid_release_is_not_cancelled_and_its_stock_is_not_returned(self, client, shop, monkeypatch):
        """The release job cancels FIRST and restores stock only if it really
        cancelled an unpaid order. A payment that lands between the claim and the
        cancel must leave the order paid AND must not put its units back on sale."""
        pending_order(shop, reserved_until=PAST, order_items=[self.ITEM])
        real_table = shop.table
        seen = {"orders": 0}

        def table(name):
            if name == "orders":
                seen["orders"] += 1
                if seen["orders"] == 3:  # 1 = list expired, 2 = claim, 3 = the cancel
                    row = next(r for r in shop.tables["orders"] if r["id"] == "order-1")
                    row["status"], row["payment_status"] = "paid", "paid"
            return real_table(name)

        monkeypatch.setattr(shop, "table", table)
        assert self.sweep(client).json() == {"released_orders": 0}
        assert shop.one("orders", id="order-1")["status"] == "paid"      # not clobbered
        assert not calls(shop, "restore_stock_batch")                    # and no phantom stock


# ============================================================ 4. checkout limits
def open_order(db, oid, **kw):
    return pending_order(db, oid=oid, coupon_id=None, coupon_claimed=False, **kw)


def order_rows(db):
    return [o for o in db.rows("orders") if o["id"].startswith("order-") is False or o["id"] == "order-1"]


class TestCheckoutRateLimit:
    def test_eleventh_checkout_attempt_in_a_minute_is_throttled(self, client, shop):
        headers = bearer("tok-alice")
        body = {"address_id": "addr-alice", "items": []}
        codes = [client.post("/api/orders", headers=headers, json=body).status_code for _ in range(11)]
        assert codes[:10] == [400] * 10 and codes[10] == 429


class TestOpenOrderCap:
    def test_a_customer_at_the_cap_cannot_reserve_more_stock(self, client, shop):
        for n in range(3):
            open_order(shop, f"o{n}", reserved_until=FUTURE)
        r = place(client, coupon=None)
        assert r.status_code == 429 and "unpaid orders" in r.json()["detail"]
        assert not calls(shop, "reserve_stock_batch")
        assert len(shop.rows("orders")) == 3

    def test_failed_payments_still_holding_stock_count_towards_the_cap(self, client, shop):
        open_order(shop, "o0", reserved_until=FUTURE)
        open_order(shop, "o1", reserved_until=FUTURE, payment_status="failed")
        open_order(shop, "o2", reserved_until=FUTURE, payment_status="failed")
        assert place(client, coupon=None).status_code == 429

    def test_below_the_cap_checkout_works(self, client, shop):
        open_order(shop, "o0", reserved_until=FUTURE)
        open_order(shop, "o1", reserved_until=FUTURE)
        assert place(client, coupon=None).status_code == 200

    def test_expired_paid_and_other_customers_orders_do_not_count(self, client, shop):
        open_order(shop, "o0", reserved_until=PAST)                                   # hold already over
        open_order(shop, "o1", reserved_until=FUTURE, status="paid", payment_status="paid")
        open_order(shop, "o2", reserved_until=FUTURE, user_id="mallory")
        open_order(shop, "o3", reserved_until=FUTURE, user_id="mallory")
        open_order(shop, "o4", reserved_until=FUTURE, user_id="mallory")
        assert place(client, coupon=None).status_code == 200

    def test_cap_can_be_switched_off(self, client, shop, monkeypatch):
        from app.core.config import settings
        monkeypatch.setattr(settings, "MAX_OPEN_PENDING_ORDERS", 0)
        for n in range(5):
            open_order(shop, f"o{n}", reserved_until=FUTURE)
        assert place(client, coupon=None).status_code == 200


class TestOrderSizeLimits:
    def order(self, client, items):
        return client.post("/api/orders", headers=bearer("tok-alice"),
                           json={"address_id": "addr-alice", "items": items})

    def test_too_many_lines_is_refused_before_any_side_effect(self, client, shop):
        items = [{"product_id": f"p{n}", "quantity": 1} for n in range(26)]
        r = self.order(client, items)
        assert r.status_code == 400 and "at most 25" in r.json()["detail"]
        assert not calls(shop, "reserve_stock_batch") and not shop.rows("orders")

    def test_more_than_ten_of_one_item_is_refused(self, client, shop):
        r = self.order(client, [{"product_id": "cheap", "quantity": 11}])
        assert r.status_code == 400 and "at most 10" in r.json()["detail"]
        assert not calls(shop, "reserve_stock_batch")

    def test_splitting_a_quantity_over_duplicate_lines_does_not_dodge_the_cap(self, client, shop):
        r = self.order(client, [{"product_id": "cheap", "quantity": 6}, {"product_id": "cheap", "quantity": 5}])
        assert r.status_code == 400

    def test_exactly_the_maximum_is_allowed(self, client, shop):
        assert self.order(client, [{"product_id": "cheap", "quantity": 10}]).status_code == 200


# ============================================================ 4b. cart honours the same per-line cap
class TestCartLineCap:
    @pytest.fixture(autouse=True)
    def _big_product(self, db):
        db.seed("products", product("big", stock_remaining=50, stock_total=50))

    def add(self, client, qty):
        return client.post("/api/cart", headers=bearer("tok-alice"), json={"product_id": "big", "quantity": qty})

    def test_adding_more_than_the_cap_at_once_is_refused(self, client):
        r = self.add(client, 11)
        assert r.status_code == 400 and "at most 10" in r.json()["detail"]

    def test_the_cap_applies_to_the_running_total_of_a_line(self, client):
        assert self.add(client, 6).status_code == 200
        r = self.add(client, 5)
        assert r.status_code == 400 and "at most 10" in r.json()["detail"]

    def test_growing_a_line_past_the_cap_is_refused_but_shrinking_is_not(self, client, db):
        assert self.add(client, 10).status_code == 200
        item_id = db.rows("cart_items")[0]["id"]
        assert client.patch(f"/api/cart/{item_id}", headers=bearer("tok-alice"), params={"quantity": 11}).status_code == 400
        # a line that predates the cap (or was edited directly) can always be reduced
        db.tables["cart_items"][0]["quantity"] = 12
        assert client.patch(f"/api/cart/{item_id}", headers=bearer("tok-alice"), params={"quantity": 8}).status_code == 200
