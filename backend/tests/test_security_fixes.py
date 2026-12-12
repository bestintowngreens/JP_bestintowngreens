"""Security fixes:

1. create_order: the delivery address must belong to the authenticated customer
2. create_order: stock and price are read from the product the line names
3. seller fulfillment: an order must be paid (and still live) before its items
   can be marked packed / shipped (F-2: "delivered" is no longer seller-settable)

(The fourth fix, hardening the is_admin() SQL function, lives in Postgres and is
covered by supabase/024_secure_is_admin.sql's verification queries.)

Self-contained on purpose: it builds its own stateful fake DB from
tests/fakes.py, so it doesn't depend on any shared `fake_db` fixture. Every
"rejected" test asserts that nothing was written and no stock was reserved.
"""
import sys

import pytest
from fastapi.testclient import TestClient

from tests.fakes import FakeQuery, FakeSupabase


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


# ------------------------------------------------------------------ fake DB
class _OrderNumberQuery(FakeQuery):
    """The real DB fills orders.order_number with a trigger (migration 014);
    the generic fake doesn't, and create_order reads it back."""

    def execute(self):
        if self.table == "orders" and self.op == "insert":
            self.payload = {**self.payload, "order_number": "PRZN-TEST-1"}
        return super().execute()


class Db(FakeSupabase):
    def table(self, name):
        return _OrderNumberQuery(self, name)


@pytest.fixture
def db(monkeypatch):
    import app.main  # noqa: F401  (imports every router module)
    import app.core.supabase_client as supabase_client_mod
    import app.routers.orders as orders_mod

    monkeypatch.setattr(orders_mod.settings, "SERVICEABLE_PINCODES", "641035")
    database = Db()
    monkeypatch.setattr(supabase_client_mod, "get_supabase", lambda: database)
    for name, mod in list(sys.modules.items()):
        if name.startswith("app.") and mod is not None and hasattr(mod, "get_supabase"):
            monkeypatch.setattr(mod, "get_supabase", lambda: database)
    database.tokens = {
        "tok-alice": "alice",
        "tok-mallory": "mallory",
        "tok-seller1": "user-s1",
        "tok-seller2": "user-s2",
    }
    return database


@pytest.fixture
def client(db):
    from app.main import app

    return TestClient(app)


# ------------------------------------------------------------------ checkout
def product(pid, **kw):
    return {"id": pid, "title": pid.upper(), "is_active": True, "approval_status": "approved",
            "stock_remaining": 10, "stock_total": 10, "sale_price": 100, "mrp": 120,
            "seller_id": None, **kw}


@pytest.fixture
def shop(db, monkeypatch):
    import app.routers.orders as orders

    class _RzpOrder:
        def create(self, data):
            return {"id": "rzp_test_1", "amount": data["amount"], "currency": "INR"}

    class _Rzp:
        order = _RzpOrder()

    monkeypatch.setattr(orders, "get_razorpay_client", lambda: _Rzp())

    db.seed("products",
            product("cheap", sale_price=100, stock_remaining=5, stock_total=5),
            product("pricey", sale_price=9000),
            product("plain"),
            product("sold-out", stock_remaining=0, stock_total=0))
    db.seed("addresses",
            {"id": "addr-alice", "user_id": "alice", "pincode": "641035"},
            {"id": "addr-mallory", "user_id": "mallory", "pincode": "641035"})
    return db


def place(client, token="tok-alice", address_id="addr-alice", items=None):
    items = items if items is not None else [{"product_id": "cheap", "quantity": 1}]
    return client.post("/api/orders", headers=bearer(token), json={"address_id": address_id, "items": items})


def nothing_happened(db):
    """No stock reserved and no order rows created."""
    assert db.rpc_calls == []
    assert db.writes("orders") == []
    assert db.writes("order_items") == []
    assert db.writes("products") == []


class TestAddressBelongsToCustomer:
    def test_own_address_is_accepted_and_stored(self, client, shop):
        r = place(client)
        assert r.status_code == 200, r.text
        order = shop.rows("orders")[0]
        assert order["address_id"] == "addr-alice" and order["user_id"] == "alice"

    def test_another_customers_address_is_rejected(self, client, shop):
        r = place(client, address_id="addr-mallory")          # alice uses mallory's address
        assert r.status_code == 400
        nothing_happened(shop)

    def test_unknown_address_is_rejected(self, client, shop):
        r = place(client, address_id="addr-does-not-exist")
        assert r.status_code == 400
        nothing_happened(shop)

    def test_other_users_address_looks_exactly_like_a_missing_one(self, client, shop):
        theirs = place(client, address_id="addr-mallory")
        missing = place(client, address_id="addr-does-not-exist")
        assert (theirs.status_code, theirs.json()) == (missing.status_code, missing.json())

    def test_the_ownership_check_uses_the_authenticated_user_not_the_body(self, client, shop):
        # mallory legitimately owns addr-mallory, alice's address is refused for her
        assert place(client, token="tok-mallory", address_id="addr-mallory").status_code == 200
        assert place(client, token="tok-mallory", address_id="addr-alice").status_code == 400

    def test_address_is_checked_before_any_stock_is_reserved(self, client, shop):
        shop.rpc_handlers["reserve_stock_batch"] = lambda p: (_ for _ in ()).throw(AssertionError("must not reserve"))
        assert place(client, address_id="addr-mallory").status_code == 400

    def test_invalid_token_is_rejected(self, client, shop):
        r = place(client, token="tok-forged")
        assert r.status_code == 401
        nothing_happened(shop)


class TestLineIsAProduct:
    """Each order line names one product (one pack size). Its price and stock
    come from that product row, never from anything the client sends."""

    def test_matching_line_is_reserved_against_that_product(self, client, shop):
        r = place(client)
        assert r.status_code == 200, r.text
        (name, params), = shop.rpc_calls
        assert name == "reserve_stock_batch"
        assert params["p_items"] == [{"product_id": "cheap", "qty": 1}]
        item = shop.rows("order_items")[0]
        assert item["product_id"] == "cheap"

    def test_unknown_product_is_rejected(self, client, shop):
        r = place(client, items=[{"product_id": "nope", "quantity": 1}])
        assert r.status_code == 400
        nothing_happened(shop)

    def test_one_bad_line_rejects_the_whole_order(self, client, shop):
        r = place(client, items=[
            {"product_id": "cheap", "quantity": 1},          # fine
            {"product_id": "nope", "quantity": 1},           # unknown
        ])
        assert r.status_code == 400
        nothing_happened(shop)

    def test_out_of_stock_product_is_rejected(self, client, shop):
        r = place(client, items=[{"product_id": "sold-out", "quantity": 1}])
        assert r.status_code == 400 and "Insufficient stock" in r.text
        nothing_happened(shop)

    def test_quantity_over_stock_is_rejected(self, client, shop):
        r = place(client, items=[{"product_id": "cheap", "quantity": 6}])
        assert r.status_code == 400
        nothing_happened(shop)

    def test_plain_product_order_works(self, client, shop):
        r = place(client, items=[{"product_id": "plain", "quantity": 2}])
        assert r.status_code == 200, r.text
        assert shop.rpc_calls[0][1]["p_items"] == [{"product_id": "plain", "qty": 2}]

    def test_price_comes_from_the_product_row(self, client, shop):
        r = place(client, items=[{"product_id": "pricey", "quantity": 1}])
        assert r.status_code == 200, r.text
        assert shop.rows("orders")[0]["subtotal"] == 9000

    def test_database_level_rejection_is_a_clean_400(self, client, shop):
        # If Postgres refuses the reservation (OUT_OF_STOCK from reserve_stock_batch),
        # that must be a normal 400, not a 500.
        def refuse(params):
            raise Exception("OUT_OF_STOCK:cheap")

        shop.rpc_handlers["reserve_stock_batch"] = refuse
        r = place(client)
        assert r.status_code == 400 and "sold out" in r.text
        assert shop.rows("orders") == []


# ------------------------------------------------------------- fulfillment
@pytest.fixture
def fulfil(db):
    db.seed("sellers",
            {"id": "seller-1", "user_id": "user-s1", "status": "approved", "commission_rate": 10},
            {"id": "seller-2", "user_id": "user-s2", "status": "approved", "commission_rate": 10})

    def order(oid, status, payment_status):
        db.seed("orders", {"id": oid, "user_id": "alice", "status": status, "payment_status": payment_status})
        # `products` is the PostgREST embed the route selects (products!inner(seller_id))
        db.seed("order_items", {"id": f"item-{oid}", "order_id": oid, "quantity": 2, "price_snapshot": 500,
                                "seller_fulfillment_status": "pending", "products": {"seller_id": "seller-1"}})

    order("o-paid", "paid", "paid")
    order("o-processing", "processing", "paid")
    order("o-pending", "pending", "pending")
    order("o-failed", "pending", "failed")
    order("o-inconsistent", "paid", "pending")      # status says paid, payment record says otherwise
    order("o-cancelled", "cancelled", "paid")       # paid, then cancelled (refund requested)
    order("o-refunded", "refunded", "paid")
    return db


def fulfill(client, item_id, status, token="tok-seller1", **extra):
    return client.put(f"/api/seller/orders/{item_id}/fulfill", headers=bearer(token),
                      json={"status": status, **extra})


def untouched(db, item_id):
    assert db.one("order_items", id=item_id)["seller_fulfillment_status"] == "pending"
    assert db.writes("order_items") == []
    assert db.writes("seller_payouts") == []


class TestSellerNeedsAPaidOrder:
    @pytest.mark.parametrize("oid", ["o-pending", "o-failed", "o-inconsistent"])
    @pytest.mark.parametrize("status", ["packed", "shipped"])
    def test_unpaid_order_cannot_be_fulfilled(self, client, fulfil, oid, status):
        r = fulfill(client, f"item-{oid}", status)
        assert r.status_code == 409, r.text
        assert "paid" in r.json()["detail"].lower()
        untouched(fulfil, f"item-{oid}")

    @pytest.mark.parametrize("oid", ["o-cancelled", "o-refunded"])
    @pytest.mark.parametrize("status", ["packed", "shipped"])
    def test_cancelled_or_refunded_order_cannot_be_fulfilled(self, client, fulfil, oid, status):
        r = fulfill(client, f"item-{oid}", status)
        assert r.status_code == 409, r.text
        untouched(fulfil, f"item-{oid}")

    def test_seller_cannot_mark_delivered_even_on_a_paid_order(self, client, fulfil):
        """F-2: 'delivered' (which queues the payout) is never seller-settable."""
        assert fulfill(client, "item-o-paid", "delivered").status_code == 403
        assert fulfill(client, "item-o-pending", "delivered").status_code == 403
        untouched(fulfil, "item-o-paid")
        assert fulfil.rows("seller_payouts") == []

    def test_paid_order_can_be_packed_then_shipped_then_customer_confirms_delivery(self, client, fulfil):
        assert fulfill(client, "item-o-paid", "packed").status_code == 200
        assert fulfill(client, "item-o-paid", "shipped", tracking_number="T1", courier_name="BlueDart").status_code == 200
        item = fulfil.one("order_items", id="item-o-paid")
        assert item["seller_fulfillment_status"] == "shipped" and item["tracking_number"] == "T1"
        assert fulfill(client, "item-o-paid", "delivered").status_code == 403
        assert fulfil.one("order_items", id="item-o-paid")["seller_fulfillment_status"] == "shipped"
        r = client.post("/api/orders/items/item-o-paid/confirm-delivery", headers=bearer("tok-alice"))
        assert r.status_code == 200, r.text
        assert fulfil.one("order_items", id="item-o-paid")["seller_fulfillment_status"] == "delivered"

    def test_delivery_of_a_paid_order_creates_exactly_one_payout(self, client, fulfil):
        assert fulfill(client, "item-o-paid", "shipped").status_code == 200
        url = "/api/orders/items/item-o-paid/confirm-delivery"
        assert client.post(url, headers=bearer("tok-alice")).status_code == 200
        assert client.post(url, headers=bearer("tok-alice")).status_code == 200     # double click
        payouts = fulfil.rows("seller_payouts")
        assert len(payouts) == 1
        assert (payouts[0]["amount"], payouts[0]["commission_amount"], payouts[0]["net_amount"]) == (1000, 100, 900)

    def test_order_rollup_still_advances_for_a_paid_order(self, client, fulfil):
        assert fulfill(client, "item-o-processing", "shipped").status_code == 200
        assert fulfil.one("orders", id="o-processing")["status"] == "shipped"

    def test_unpaid_order_status_is_never_advanced(self, client, fulfil):
        fulfill(client, "item-o-pending", "shipped")
        assert fulfil.one("orders", id="o-pending")["status"] == "pending"

    def test_a_seller_still_cannot_touch_another_sellers_item(self, client, fulfil):
        r = fulfill(client, "item-o-paid", "shipped", token="tok-seller2")
        assert r.status_code == 404
        untouched(fulfil, "item-o-paid")

    def test_invalid_status_is_still_rejected(self, client, fulfil):
        assert fulfill(client, "item-o-paid", "teleported").status_code == 400
        untouched(fulfil, "item-o-paid")

    def test_item_whose_order_is_missing_is_a_404_not_a_500(self, client, fulfil):
        fulfil.seed("order_items", {"id": "orphan", "order_id": "ghost", "quantity": 1, "price_snapshot": 1,
                                    "seller_fulfillment_status": "pending", "products": {"seller_id": "seller-1"}})
        assert fulfill(client, "orphan", "packed").status_code == 404
        assert fulfil.writes("order_items") == []

    def test_item_with_no_order_is_a_404_not_a_500(self, client, fulfil):
        fulfil.seed("order_items", {"id": "loose", "order_id": None, "quantity": 1, "price_snapshot": 1,
                                    "seller_fulfillment_status": "pending", "products": {"seller_id": "seller-1"}})
        assert fulfill(client, "loose", "packed").status_code == 404
        assert fulfil.writes("order_items") == []
