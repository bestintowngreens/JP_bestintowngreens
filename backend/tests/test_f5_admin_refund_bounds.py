"""F-5 fix: PATCH /api/admin/orders/{id} must not accept a refund_amount
outside [0, order.total], and must not accept refund_status="refunded"
without a razorpay_refund_id on file or supplied in the same request.

Previously both fields were written straight through with no validation
at all — see JP's Best in Town_Production_Audit.md finding F-5.
"""
import pytest
from tests.conftest import bearer


@pytest.fixture
def admin(fake_db):
    fake_db.tokens = {"tok-admin": "admin-1"}
    fake_db.seed("admin_users", {"id": "admin-1"})
    return fake_db


def _seed_order(admin, **overrides):
    order = {
        "id": "order-1", "status": "delivered", "total": 1000.0,
        "refund_status": "none", "refund_amount": None, "razorpay_refund_id": None,
    }
    order.update(overrides)
    admin.seed("orders", order)
    return order


def test_refund_amount_above_total_is_rejected(client, admin):
    _seed_order(admin)
    r = client.patch("/api/admin/orders/order-1", json={"refund_amount": 5000}, headers=bearer("tok-admin"))
    assert r.status_code == 400, r.text
    assert "refund_amount" in r.text


def test_negative_refund_amount_is_rejected(client, admin):
    _seed_order(admin)
    r = client.patch("/api/admin/orders/order-1", json={"refund_amount": -1}, headers=bearer("tok-admin"))
    assert r.status_code == 400, r.text


def test_refund_amount_within_total_is_accepted(client, admin):
    _seed_order(admin)
    r = client.patch("/api/admin/orders/order-1", json={"refund_amount": 500}, headers=bearer("tok-admin"))
    assert r.status_code == 200, r.text


def test_marking_refunded_without_any_refund_id_is_rejected(client, admin):
    _seed_order(admin)
    r = client.patch("/api/admin/orders/order-1", json={"refund_status": "refunded"}, headers=bearer("tok-admin"))
    assert r.status_code == 400, r.text
    assert "razorpay_refund_id" in r.text


def test_marking_refunded_with_id_supplied_in_request_is_accepted(client, admin):
    _seed_order(admin)
    r = client.patch(
        "/api/admin/orders/order-1",
        json={"refund_status": "refunded", "razorpay_refund_id": "rfnd_abc123"},
        headers=bearer("tok-admin"),
    )
    assert r.status_code == 200, r.text
    assert admin.one("orders", id="order-1")["razorpay_refund_id"] == "rfnd_abc123"


def test_marking_refunded_with_id_already_on_file_is_accepted(client, admin):
    _seed_order(admin, razorpay_refund_id="rfnd_existing")
    r = client.patch("/api/admin/orders/order-1", json={"refund_status": "refunded"}, headers=bearer("tok-admin"))
    assert r.status_code == 200, r.text


def test_non_refund_fields_still_update_without_a_refund_id(client, admin):
    """Ordinary tracking/carrier updates shouldn't be affected by the new checks."""
    _seed_order(admin)
    r = client.patch("/api/admin/orders/order-1", json={"tracking_number": "TRK123"}, headers=bearer("tok-admin"))
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("raw", ["NaN", "Infinity", "-Infinity"])
def test_non_finite_refund_amount_is_rejected(client, admin, raw):
    """NaN compares False against every bound, so it would slip past a plain
    `< 0 or > total` check and reach the database."""
    _seed_order(admin)
    r = client.patch("/api/admin/orders/order-1", content=f'{{"refund_amount": {raw}}}',
                     headers={**bearer("tok-admin"), "Content-Type": "application/json"})
    assert r.status_code in (400, 422), r.text
    assert admin.one("orders", id="order-1")["refund_amount"] is None
