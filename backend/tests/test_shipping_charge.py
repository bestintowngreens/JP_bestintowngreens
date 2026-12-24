"""Per-product delivery charge (products.shipping_charge), end to end.

Covers: validation on every write path that accepts it (admin JSON create,
admin JSON edit, admin CSV import, CSV export), persistence, the one-charge-
per-basket rule at order creation (order.shipping_fee, order.total and the
Razorpay amount), and the cart select that the frontend reads it from.

Uses the self-contained _next_fix_support harness (own fake DB, no shared
fixtures).
"""
import pytest

from tests._next_fix_support import bearer, client, db  # noqa: F401

CATEGORY = {"id": "cat-veg", "name": "Vegetables", "slug": "vegetables"}
CSV_HEAD = "title,category,mrp,sale_price,stock_total,shipping_charge"


@pytest.fixture
def world(db, monkeypatch):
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
    db.tokens["tok-admin"] = "admin-1"
    db.seed("admin_users", {"id": "admin-1"})
    db.seed("categories", CATEGORY)
    db.seed("addresses", {"id": "addr-alice", "user_id": "alice", "pincode": "641035", "lat": 11.0, "lng": 76.9})
    db.seed("products",
            _product("tomato", sale_price=100, shipping_charge=30),
            _product("onion", sale_price=100, shipping_charge=50),
            _product("rice", sale_price=200, shipping_charge=0))
    return db


def _product(pid, **kw):
    return {"id": pid, "title": pid.title(), "slug": pid, "is_active": True, "approval_status": "approved",
            "stock_remaining": 10, "stock_total": 10, "mrp": 300, "seller_id": None, "dispatch_hours": 0,
            "deleted_at": None, "pack_size": "1 kg", "unit_label": "kg", "shipping_charge": 0, **kw}


def _admin_json(client, body):
    return client.post("/api/admin/products", headers=bearer("tok-admin"), json=body)


def _base(**kw):
    return {"title": "Tomatoes 500 g", "category": "vegetables", "mrp": 60, "sale_price": 45,
            "stock_total": 5, **kw}


def _place(client, items, coupon=None):
    body = {"address_id": "addr-alice", "items": [{"product_id": p, "quantity": q} for p, q in items]}
    if coupon:
        body["coupon_code"] = coupon
    return client.post("/api/orders", headers=bearer("tok-alice"), json=body)


# ---------------------------------------------------------------- validation
class TestShippingValidation:
    def test_admin_create_persists_the_charge(self, client, world):
        r = _admin_json(client, _base(shipping_charge=25.5))
        assert r.status_code == 200, r.text
        assert world.one("products", id=r.json()["id"])["shipping_charge"] == 25.5

    def test_omitted_charge_defaults_to_zero(self, client, world):
        r = _admin_json(client, _base())
        assert r.status_code == 200, r.text
        assert world.one("products", id=r.json()["id"])["shipping_charge"] == 0

    @pytest.mark.parametrize("value", [0, 10000, "0", "10000", "12.5"])
    def test_bounds_and_plain_numbers_are_accepted(self, client, world, value):
        assert _admin_json(client, _base(shipping_charge=value, slug=f"p-{value}")).status_code == 200

    @pytest.mark.parametrize("value,fragment", [
        (-1, "cannot be negative"),
        ("-0.01", "cannot be negative"),
        (10000.01, "cannot exceed"),
        ("abc", "must be a plain number"),
        ("NaN", "finite"),
        ("inf", "finite"),
        ("1,000", "plain number"),
        (True, "must be a number"),
    ])
    def test_invalid_charge_is_rejected_and_nothing_is_saved(self, client, world, value, fragment):
        before = len(world.rows("products"))
        r = _admin_json(client, _base(shipping_charge=value))
        assert r.status_code == 400, r.text
        assert fragment in r.text
        assert len(world.rows("products")) == before

    def test_admin_edit_sets_and_validates_the_charge(self, client, world):
        pid = _admin_json(client, _base()).json()["id"]
        ok = client.patch(f"/api/admin/products/{pid}", headers=bearer("tok-admin"), json={"shipping_charge": 40})
        assert ok.status_code == 200, ok.text
        assert world.one("products", id=pid)["shipping_charge"] == 40
        bad = client.patch(f"/api/admin/products/{pid}", headers=bearer("tok-admin"), json={"shipping_charge": -5})
        assert bad.status_code == 400
        assert world.one("products", id=pid)["shipping_charge"] == 40

    def test_csv_import_reads_and_validates_the_charge(self, client, world):
        body = (f"{CSV_HEAD}\n"
                "Okra 250 g,vegetables,60,45,5,15\n"
                "Brinjal 250 g,vegetables,60,45,5,-3\n").encode()
        r = client.post("/api/admin/products/import", headers=bearer("tok-admin"),
                        files={"file": ("p.csv", body, "text/csv")}).json()
        assert r["created"] == 1 and r["failed"] == 1
        assert any("shipping_charge" in e and "negative" in e for e in r["errors"])
        okra = next(p for p in world.rows("products") if p["title"] == "Okra 250 g")
        assert okra["shipping_charge"] == 15

    def test_csv_export_includes_the_charge(self, client, world):
        text = client.get("/api/admin/products/export.csv", headers=bearer("tok-admin")).text
        header = text.splitlines()[0].split(",")
        assert "shipping_charge" in header
        tomato = next(line for line in text.splitlines() if line.startswith("Tomato,"))
        assert tomato.split(",")[header.index("shipping_charge")] == "30"


# ---------------------------------------------------------------- order total
class TestOrderShipping:
    def test_basket_pays_the_highest_charge_once_not_the_sum(self, client, world):
        r = _place(client, [("tomato", 1), ("onion", 1)])  # charges 30 and 50
        assert r.status_code == 200, r.text
        order = world.rows("orders")[0]
        assert order["subtotal"] == 200
        assert order["shipping_fee"] == 50
        assert order["total"] == 250
        assert world.rzp_orders[0]["amount"] == 25000  # Razorpay gets the same paise

    def test_quantity_does_not_multiply_the_charge(self, client, world):
        _place(client, [("tomato", 3)])
        order = world.rows("orders")[0]
        assert order["shipping_fee"] == 30
        assert order["total"] == 330

    def test_zero_charge_products_ship_free(self, client, world):
        _place(client, [("rice", 1)])
        order = world.rows("orders")[0]
        assert order["shipping_fee"] == 0 and order["total"] == 200

    def test_a_coupon_does_not_discount_the_delivery_charge(self, client, world):
        world.seed("coupons", {"id": "cpn-1", "code": "SAVE10", "discount_type": "flat", "discount_value": 10,
                               "min_order_value": 0, "max_discount": None, "is_active": True,
                               "valid_until": None, "usage_limit": None, "times_used": 0})
        _place(client, [("onion", 1)], coupon="SAVE10")
        order = world.rows("orders")[0]
        assert order["discount"] == 10
        assert order["shipping_fee"] == 50
        assert order["total"] == 140  # 100 - 10 + 50

    def test_cart_reads_the_charge_from_products(self, client, world, monkeypatch):
        from tests.fakes import FakeQuery

        seen = []
        original = FakeQuery.select

        def spy(self, cols="*", count=None):
            if self.table == "cart_items":
                seen.append(cols)
            return original(self, cols, count)

        monkeypatch.setattr(FakeQuery, "select", spy)
        client.get("/api/cart", headers=bearer("tok-alice"))
        assert seen and "shipping_charge" in seen[0]


# ---------------------------------------------------------------- admin cancel
def _order(db, oid="order-1", **kw):
    row = {"id": oid, "user_id": "alice", "status": "paid", "payment_status": "paid",
           "reserved_until": None, "total": 200, "subtotal": 200, "discount": 0, "shipping_fee": 0,
           "order_items": [{"product_id": "tomato", "quantity": 2}], **kw}
    db.seed("orders", row)
    return row


def _restores(db):
    return [p for n, p in db.rpc_calls if n == "restore_stock_batch"]


ADMIN_CANCEL = {"status": "cancelled"}


class TestAdminCancelRestoresStockOnce:
    def test_admin_cancel_of_a_paid_order_restores_its_stock_once(self, client, world):
        _order(world)
        r = client.patch("/api/admin/orders/order-1", headers=bearer("tok-admin"), json=ADMIN_CANCEL)
        assert r.status_code == 200, r.text
        assert world.one("orders", id="order-1")["status"] == "cancelled"
        assert _restores(world) == [{"p_items": [{"product_id": "tomato", "qty": 2}]}]

    def test_double_admin_cancel_does_not_restore_twice(self, client, world):
        _order(world)
        first = client.patch("/api/admin/orders/order-1", headers=bearer("tok-admin"), json=ADMIN_CANCEL)
        second = client.patch("/api/admin/orders/order-1", headers=bearer("tok-admin"), json=ADMIN_CANCEL)
        assert first.status_code == 200
        assert second.status_code == 400  # cancelled -> cancelled is not a legal transition
        assert len(_restores(world)) == 1

    def test_customer_then_admin_cancel_restores_only_once(self, client, world):
        _order(world, status="pending", payment_status="pending")
        assert client.post("/api/orders/order-1/cancel", headers=bearer("tok-alice")).status_code == 200
        r = client.patch("/api/admin/orders/order-1", headers=bearer("tok-admin"), json=ADMIN_CANCEL)
        assert r.status_code == 400
        assert len(_restores(world)) == 1

    @pytest.mark.parametrize("status", ["pending", "paid", "processing"])
    def test_admin_cancel_restores_from_every_cancellable_status(self, client, world, status):
        _order(world, status=status)
        assert client.patch("/api/admin/orders/order-1", headers=bearer("tok-admin"), json=ADMIN_CANCEL).status_code == 200
        assert len(_restores(world)) == 1

    def test_non_cancel_status_change_does_not_touch_stock(self, client, world):
        _order(world, status="paid")
        r = client.patch("/api/admin/orders/order-1", headers=bearer("tok-admin"), json={"status": "processing"})
        assert r.status_code == 200
        assert _restores(world) == []

    def test_a_status_that_changed_under_the_admin_is_refused_without_a_restore(self, client, world, monkeypatch):
        # Another request moves the order on between this request's read and
        # its write. The compare-and-swap then matches nothing: 409, no restore.
        from tests.fakes import FakeQuery

        _order(world, status="paid")
        original_update = FakeQuery.update

        def concurrent_update(self, payload):
            if self.table == "orders" and payload.get("status") == "cancelled":
                world.tables["orders"][0]["status"] = "processing"
            return original_update(self, payload)

        monkeypatch.setattr(FakeQuery, "update", concurrent_update)
        r = client.patch("/api/admin/orders/order-1", headers=bearer("tok-admin"), json=ADMIN_CANCEL)
        assert r.status_code == 409
        assert _restores(world) == []
