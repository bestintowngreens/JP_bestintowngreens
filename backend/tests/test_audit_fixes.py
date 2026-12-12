"""Regression tests for the security / logic audit.

Each class pins one finding so it cannot quietly come back. The seller-cannot-
declare-delivery rule itself is pinned by test_f2_delivery_confirmation.py and
test_security_fixes.py (they were failing before the fix).
"""
import pytest

from tests._next_fix_support import _fresh_rate_limiter, bearer, client, db  # noqa: F401
from tests.test_next_fix_coupon_payment import (  # noqa: F401
    PAST, calls, pending_order, place, product, shop, webhook,
)


# --------------------------------------------------------------- money maths
class TestPaise:
    @pytest.mark.parametrize("rupees,paise", [(19.99, 1999), (0.29, 29), (1799.0, 179900), (2547, 254700), (1.005, 101)])
    def test_rupees_convert_without_losing_a_paisa(self, rupees, paise):
        from app.routers.orders import _to_paise
        assert _to_paise(rupees) == paise

    def test_the_old_truncation_really_was_wrong(self):
        assert int(19.99 * 100) == 1998  # what int(total * 100) used to send to Razorpay

    def test_razorpay_is_opened_for_the_exact_total(self, client, shop):
        shop.tables["products"][0]["sale_price"] = 19.99
        r = place(client, coupon=None)
        assert r.status_code == 200, r.text
        assert shop.rzp_orders[-1]["amount"] == 1999


class TestCouponNeverExceedsTheGoods:
    def test_flat_coupon_is_capped_at_the_subtotal(self):
        from app.routers.orders import _calculate_coupon_discount
        flat = {"discount_type": "flat", "discount_value": 500, "min_order_value": 0}
        assert _calculate_coupon_discount(flat, 300.0) == 300.0
        assert _calculate_coupon_discount(flat, 800.0) == 500.0

    def test_cart_preview_agrees(self, client, db):
        db.seed("coupons", {"id": "c", "code": "BIG", "discount_type": "flat", "discount_value": 500,
                            "min_order_value": 0, "max_discount": None, "is_active": True,
                            "valid_until": None, "usage_limit": None, "times_used": 0})
        r = client.post("/api/coupons/validate", json={"code": "big", "subtotal": 300})
        assert r.status_code == 200 and r.json()["discount"] == 300


class TestSchedulerSecretComparison:
    def test_constant_time_helper(self):
        from app.routers.orders import _secret_matches
        assert _secret_matches("s3cret", "s3cret") is True
        assert _secret_matches("s3cret", "other") is False
        assert _secret_matches("anything", "") is False   # an unset secret never matches
        assert _secret_matches("", "") is False

    def test_release_endpoint_still_accepts_only_the_right_secret(self, client, shop):
        assert client.post("/api/orders/release-expired-reservations", headers={"X-Release-Secret": "nope"}).status_code == 401
        assert client.post("/api/orders/release-expired-reservations", headers={"X-Release-Secret": "fake_release_secret"}).status_code == 200


# --------------------------------------------------------------- order races
class TestWebhookRacingACancellation:
    def test_payment_captured_after_a_cancel_slips_in_is_recovered_not_dropped(self, client, shop, monkeypatch):
        pending_order(shop, order_items=[{"product_id": "cheap", "quantity": 1}])
        shop.rpc_handlers["reserve_stock_batch"] = lambda p: None
        shop.rpc_handlers["restore_stock_batch"] = lambda p: None
        real_table, seen = shop.table, {"orders": 0}

        def table(name):
            if name == "orders":
                seen["orders"] += 1
                if seen["orders"] == 2:  # 1 = webhook reads the order, 2 = its paid-update
                    row = next(r for r in shop.tables["orders"] if r["id"] == "order-1")
                    row["status"] = "cancelled"  # the customer cancelled in between
            return real_table(name)

        monkeypatch.setattr(shop, "table", table)
        r = webhook(client, "payment.captured")
        assert r.status_code == 200
        assert r.json().get("recovered_after_expiry") is True, r.text
        order = shop.one("orders", id="order-1")
        assert order["status"] == "paid" and order["payment_status"] == "paid"


class TestCancelUnknownOrder:
    def test_cancelling_an_order_that_does_not_exist_is_a_404_not_a_500(self, client, shop):
        assert client.post("/api/orders/nope/cancel", headers=bearer("tok-alice")).status_code == 404


# --------------------------------------------------------------- email safety
class TestEmailsEscapeTypedText:
    @pytest.fixture
    def sent(self, monkeypatch):
        import app.core.notifications as n
        out = []
        monkeypatch.setattr(n, "_send_brevo_email", lambda to, name, subject, html: out.append(html))
        return out

    EVIL = "<a href='http://evil.example'>Track here</a>"

    def test_shipped_email_cannot_carry_a_seller_typed_link(self, sent):
        from app.core.notifications import send_order_shipped_email
        send_order_shipped_email("c@x.in", {"id": "1", "order_number": "N1"}, self.EVIL, "<b>DHL</b>")
        assert "<a href" not in sent[0] and "<b>" not in sent[0] and "&lt;a href" in sent[0]

    def test_seller_and_admin_emails_escape_names_and_notes(self, sent):
        import app.core.notifications as n
        n.send_seller_rejected_email("s@x.in", "<script>x</script>", "<img src=x onerror=1>")
        n.send_seller_info_requested_email("s@x.in", "<i>Biz</i>", "<u>note</u>", ["<b>PAN</b>"])
        n.send_admin_alert_email("subject", "<img src=x>")
        n.send_new_order_email({"id": "1", "total": 10}, [{"title_snapshot": "<b>T</b>", "quantity": 1, "price_snapshot": 10}])
        joined = "".join(sent)
        for raw in ("<script>", "<img", "<i>", "<u>", "<b>PAN", "<b>T</b>"):
            assert raw not in joined


# --------------------------------------------------------------- search input
class TestSuggestCannotInjectFilters:
    def test_filter_syntax_is_stripped_before_it_reaches_the_or_clause(self, client, monkeypatch):
        import app.routers.products as products
        seen = []

        class Q:
            def __getattr__(self, name):
                def call(*a, **k):
                    if name == "or_":
                        seen.append(a[0])
                    return self
                return call

            def execute(self):
                class R:
                    data = []
                return R()

        class SB:
            def table(self, _):
                return Q()

        monkeypatch.setattr(products, "get_supabase", lambda: SB())
        client.get("/api/products/suggest", params={"q": "x%,id.not.is.null,title.ilike.(a*)"})
        assert len(seen) == 1
        import re
        parts = seen[0].split(",")
        # exactly the two intended conditions; nothing from the input can be a filter of its own
        assert len(parts) == 2
        assert all(re.fullmatch(r'(title|brand)\.ilike\.[^,()*"%_]*%', part) for part in parts), seen[0]

    def test_input_made_only_of_syntax_returns_nothing(self, client):
        assert client.get("/api/products/suggest", params={"q": ",(),%"}).json() == {"suggestions": []}


# --------------------------------------------------------------- seller input
class TestSellerFulfilmentInput:
    @pytest.fixture
    def world(self, db):
        db.seed("sellers", {"id": "s-1", "user_id": "user-s1", "status": "approved", "commission_rate": 10})
        db.seed("orders", {"id": "o-1", "user_id": "alice", "status": "paid", "payment_status": "paid"})
        db.seed("order_items", {"id": "oi-1", "order_id": "o-1", "products": {"seller_id": "s-1"},
                                "price_snapshot": 100, "quantity": 1, "seller_fulfillment_status": "pending"})
        return db

    def ship(self, client, **extra):
        return client.put("/api/seller/orders/oi-1/fulfill", headers=bearer("tok-seller1"), json={"status": "shipped", **extra})

    def test_tracking_must_be_short_text(self, client, world):
        assert self.ship(client, tracking_number="T" * 101).status_code == 400
        assert self.ship(client, tracking_number={"a": 1}).status_code == 400
        assert self.ship(client, courier_name=["x"]).status_code == 400
        assert world.one("order_items", id="oi-1")["seller_fulfillment_status"] == "pending"

    def test_an_item_with_no_status_yet_can_still_be_packed(self, client, world):
        world.tables["order_items"][0]["seller_fulfillment_status"] = None   # the column is nullable
        assert self.ship(client).status_code == 200
        assert world.one("order_items", id="oi-1")["seller_fulfillment_status"] == "shipped"

    def test_a_clean_shipment_still_works(self, client, world):
        assert self.ship(client, tracking_number="  AB123 ", courier_name="DTDC").status_code == 200
        assert world.one("order_items", id="oi-1")["tracking_number"] == "AB123"
        assert world.rows("seller_payouts") == []   # shipping never queues a payout


# --------------------------------------------------------------- returns / reviews
class TestReturnsHardening:
    def seed(self, db, delivered_at):
        db.seed("order_items", {
            "id": "oi-1", "product_id": "p",
            "orders": {"id": "o-1", "user_id": "alice", "status": "delivered", "delivered_at": delivered_at},
            "products": {"is_returnable": True, "title": "Tee"}})

    def ask(self, client, **kw):
        return client.post("/api/returns", headers=bearer("tok-alice"),
                           json={"order_item_id": "oi-1", "type": "return", "reason": "Too small", **kw})

    def test_unmeasurable_window_is_refused_instead_of_open_forever(self, client, db):
        self.seed(db, None)
        r = self.ask(client)
        assert r.status_code == 400 and "delivery date" in r.json()["detail"]
        assert db.rows("return_requests") == []

    def test_free_text_is_bounded(self, client, db):
        self.seed(db, "2099-01-01T00:00:00+00:00")
        assert self.ask(client, details="x" * 2001).status_code == 422
        assert client.post("/api/returns", headers=bearer("tok-alice"),
                           json={"order_item_id": "oi-1", "type": "return", "reason": "r" * 201}).status_code == 422

    def test_unknown_item_is_a_404_not_a_500(self, client, db):
        assert self.ask(client).status_code == 404


class TestReviewsHardening:
    def test_review_text_is_bounded(self, client, db):
        db.seed("products", {"id": "p"})
        r = client.post("/api/reviews", headers=bearer("tok-alice"), json={"product_id": "p", "rating": 5, "body": "x" * 3001})
        assert r.status_code == 422

    def test_a_refunded_or_cancelled_order_is_not_a_verified_purchase(self):
        from app.routers import reviews

        class Q:
            def __init__(self, rows): self.rows = rows
            def __getattr__(self, name): return lambda *a, **k: self
            def execute(self):
                class R: pass
                r = R(); r.data = self.rows; return r

        class SB:
            def __init__(self, rows): self.rows = rows
            def table(self, _): return Q(self.rows)

        mk = lambda oid, st: {"id": oid, "orders": {"user_id": "u", "payment_status": "paid", "status": st}}
        assert reviews._has_paid_purchase(SB([mk("a", "refunded"), mk("b", "cancelled")]), "u", "p") is None
        assert reviews._has_paid_purchase(SB([mk("a", "cancelled"), mk("b", "delivered")]), "u", "p") == "b"


# --------------------------------------------------------------- error leaks
class TestLoginErrorsDoNotLeakInternals:
    def test_email_failure_is_generic(self, client, monkeypatch):
        import app.routers.auth as auth
        secret = "https://api.brevo.com/v3/smtp/email 401 key=SECRET123"
        monkeypatch.setattr(auth, "send_otp_email", lambda *a, **k: (_ for _ in ()).throw(RuntimeError(secret)))

        class Tbl:
            def __getattr__(self, n): return lambda *a, **k: self
            def execute(self):
                class R: data = [{"id": "pl-1"}]
                return R()

        class SB:
            def table(self, _): return Tbl()

        with pytest.raises(Exception) as exc:
            auth._hold_session_and_send_otp(SB(), "u", "a@b.in", "acc", "ref", login_type="customer")
        assert getattr(exc.value, "status_code", None) == 502
        assert "SECRET123" not in str(exc.value.detail) and "brevo" not in str(exc.value.detail).lower()


# --------------------------------------------------------------- account lookup
class TestAccountExistenceLookup:
    """GoTrue's admin-users endpoint ignores ?email= / ?phone=, so the old
    check returned 'exists' for everyone and the duplicate-account guard never ran."""

    def test_answers_from_the_database_function(self, db):
        import app.routers.auth as auth
        db.rpc_handlers["auth_identity_exists"] = lambda p: p.get("p_email") == "known@x.in"
        assert auth._auth_identity_exists(email="known@x.in") is True
        assert auth._auth_identity_exists(email="new@x.in") is False
        assert auth._email_has_account("new@x.in") is False
        assert db.rpc_calls[-1] == ("auth_identity_exists", {"p_email": "new@x.in", "p_phone": None})

    def test_fails_safe_when_the_function_is_missing(self, db):
        import app.routers.auth as auth

        def boom(_):
            raise RuntimeError("function public.auth_identity_exists does not exist")

        db.rpc_handlers["auth_identity_exists"] = boom
        assert auth._auth_identity_exists(email="a@b.in") is True   # as before the migration: never a regression

    def test_check_contact_now_detects_a_conflicting_profile(self, client, db):
        db.rpc_handlers["auth_identity_exists"] = lambda p: False                    # nobody's login owns this phone...
        db.rpc_handlers["profile_phone_exists"] = lambda p: True                     # ...but another profile holds it
        r = client.post("/api/auth/check-contact", json={"type": "phone", "value": "+919876543210"})
        assert r.status_code == 200 and r.json() == {"conflict": True, "existing_identity": False}

    def test_check_contact_new_person_is_clear(self, client, db):
        db.rpc_handlers["auth_identity_exists"] = lambda p: False
        db.rpc_handlers["profile_phone_exists"] = lambda p: False
        r = client.post("/api/auth/check-contact", json={"type": "phone", "value": "+919876543210"})
        assert r.json() == {"conflict": False, "existing_identity": False}
