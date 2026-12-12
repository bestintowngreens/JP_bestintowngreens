"""Batch 1 / Items 1 + 2 — seller change-request classification.

The client-supplied `change_type` must never decide auto-approval; only the
server's own diff of current-vs-proposed may.
"""
import pytest

from app.core.product_changes import classify_product_edit
from tests.conftest import bearer

CURRENT = {
    "id": "prod-1", "seller_id": "seller-1", "title": "Tomatoes 500 g", "description": "Fresh",
    "mrp": 60, "sale_price": 45, "stock_total": 10,
    "stock_remaining": 10, "approval_status": "approved", "is_active": True,
    "brand": "Test Brand", "sku": "S1", "pack_size": "500 g", "dispatch_hours": 12,
}


@pytest.fixture
def seller_world(fake_db):
    fake_db.tokens = {"tok-seller": "user-s", "tok-other": "user-o"}
    fake_db.seed("sellers",
                 {"id": "seller-1", "user_id": "user-s", "status": "approved", "email": "s@x.com"},
                 {"id": "seller-2", "user_id": "user-o", "status": "approved", "email": "o@x.com"})
    fake_db.seed("products", dict(CURRENT))
    return fake_db


def put(client, proposed, change_type="price_change", token="tok-seller", pid="prod-1"):
    return client.put(f"/api/seller/products/{pid}", headers=bearer(token),
                      json={"change_type": change_type, "proposed_data": proposed})


def live_price(db):
    return db.one("products", id="prod-1")["sale_price"]


# ---------------------------------------------------------------- endpoint
class TestClientChangeTypeIsIgnored:
    def test_price_change_claim_plus_title_change_requires_moderation(self, client, seller_world):
        r = put(client, {"sale_price": 40, "title": "New title"})
        assert r.status_code == 200 and r.json()["auto_approved"] is False
        assert live_price(seller_world) == 45           # nothing applied
        assert seller_world.one("products", id="prod-1")["title"] == "Tomatoes 500 g"
        req = seller_world.rows("product_change_requests")[0]
        assert req["status"] == "pending" and req["change_type"] == "edit"

    def test_price_change_claim_plus_dispatch_change_requires_moderation(self, client, seller_world):
        r = put(client, {"sale_price": 40, "dispatch_hours": 48})
        assert r.status_code == 200 and r.json()["auto_approved"] is False
        assert seller_world.one("products", id="prod-1")["dispatch_hours"] == 12
        assert live_price(seller_world) == 45

    def test_the_exact_example_from_the_brief(self, client, seller_world):
        r = put(client, {"sale_price": 40, "dispatch_hours": 24, "title": "New title"})
        assert r.status_code == 200
        assert set(r.json()["changed_fields"]) == {"sale_price", "dispatch_hours", "title"}
        assert r.json()["auto_approved"] is False
        assert live_price(seller_world) == 45

    def test_price_change_claim_with_multiple_fields_requires_moderation(self, client, seller_world):
        r = put(client, {"sale_price": 40, "title": "T", "stock_remaining": 9999, "brand": "X"})
        assert r.json()["auto_approved"] is False
        live = seller_world.one("products", id="prod-1")
        assert (live["sale_price"], live["stock_remaining"], live["brand"]) == (45, 10, "Test Brand")

    def test_protected_field_never_slips_through_a_price_change(self, client, seller_world):
        r = put(client, {"sale_price": 40, "stock_remaining": 500})
        assert r.json()["auto_approved"] is False
        assert seller_world.one("products", id="prod-1")["stock_remaining"] == 10

    def test_unknown_or_non_editable_keys_force_moderation(self, client, seller_world):
        for extra in ({"is_active": True}, {"approval_status": "approved"}, {"seller_id": "seller-2"},
                      {"rating": 5}, {"shipping_charge": 150}):
            r = put(client, {"sale_price": 40, **extra})
            assert r.json()["auto_approved"] is False, extra
        assert live_price(seller_world) == 45

    def test_legitimate_lower_sale_price_only_is_auto_approved(self, client, seller_world):
        r = put(client, {"sale_price": 40})
        assert r.status_code == 200 and r.json()["auto_approved"] is True
        live = seller_world.one("products", id="prod-1")
        assert live["sale_price"] == 40
        assert (live["title"], live["dispatch_hours"], live["stock_remaining"]) == ("Tomatoes 500 g", 12, 10)
        assert seller_world.rows("product_change_requests")[0]["status"] == "approved"

    def test_auto_approval_does_not_depend_on_the_client_label(self, client, seller_world):
        # The label is ignored in BOTH directions: an honest price-only edit
        # labelled "edit" is still recognised as a price drop.
        r = put(client, {"sale_price": 40}, change_type="edit")
        assert r.json()["auto_approved"] is True and live_price(seller_world) == 40

    def test_full_form_resubmission_with_only_lower_price_is_auto_approved(self, client, seller_world):
        # The seller UI resends every field; unchanged ones must not count.
        r = put(client, {"title": "Tomatoes 500 g", "mrp": 60, "sale_price": 40, "dispatch_hours": 12,
                         "stock_total": 10, "description": "Fresh"})
        assert r.json()["auto_approved"] is True and live_price(seller_world) == 40

    def test_price_increase_is_not_auto_approved(self, client, seller_world):
        r = put(client, {"sale_price": 55})
        assert r.json()["auto_approved"] is False and live_price(seller_world) == 45

    def test_sale_price_above_mrp_is_rejected(self, client, seller_world):
        assert put(client, {"sale_price": 500}).status_code == 400

    def test_price_drop_on_unapproved_product_needs_moderation(self, client, seller_world):
        seller_world.tables["products"][0]["approval_status"] = "pending"
        r = put(client, {"sale_price": 40})
        assert r.json()["auto_approved"] is False and live_price(seller_world) == 45

    def test_concurrent_price_change_falls_back_to_moderation(self, client, seller_world, monkeypatch):
        import tests.fakes as fakes
        orig, state = fakes.FakeQuery.execute, {"done": False}

        def racy(self):
            # The real concurrency guard lives in moderation_decide_change_
            # request()'s own version check (see app/core/moderation.py). The
            # race has to be injected at the last point this request touches
            # the DB before that atomic call: the new change-request row.
            if self.table == "product_change_requests" and self.op == "insert" and not state["done"]:
                state["done"] = True
                row = self.db.tables["products"][0]
                row["sale_price"] = 44  # someone else's edit landed first...
                row["version"] = row.get("version", 1) + 1  # ...and bumped the version
            return orig(self)

        monkeypatch.setattr(fakes.FakeQuery, "execute", racy)
        r = put(client, {"sale_price": 40})
        assert r.json()["auto_approved"] is False
        assert live_price(seller_world) == 44

    def test_cannot_edit_another_sellers_product(self, client, seller_world):
        assert put(client, {"sale_price": 40}, token="tok-other").status_code == 404
        assert live_price(seller_world) == 45

    def test_non_object_proposed_data_is_rejected(self, client, seller_world):
        r = client.put("/api/seller/products/prod-1", headers=bearer("tok-seller"),
                       json={"change_type": "price_change", "proposed_data": "x"})
        assert r.status_code == 400

    def test_related_table_changes_require_moderation(self, client, seller_world):
        # Full http(s) URLs: image_urls rejects bare local-looking filenames
        # (see product_validation.check_image_urls), so the fixture has to
        # look like real, stored image URLs.
        seller_world.seed("product_images", {"product_id": "prod-1", "url": "https://cdn.jpsbestintowngreens.vercel.app/a.jpg", "sort_order": 0})
        # unchanged related data + lower price -> still price-only
        ok = put(client, {"sale_price": 41, "image_urls": ["https://cdn.jpsbestintowngreens.vercel.app/a.jpg"]})
        assert ok.json()["auto_approved"] is True
        seller_world.tables["products"][0]["sale_price"] = 45
        for changed in ({"image_urls": ["https://cdn.jpsbestintowngreens.vercel.app/evil.jpg"]},):
            r = put(client, {"sale_price": 41, **changed})
            assert r.json()["auto_approved"] is False, changed


# ------------------------------------- admin approval re-validates images
class TestApprovalRevalidates:
    def _queue(self, db, proposed):
        db.tokens["tok-admin"] = "admin-1"
        db.seed("admin_users", {"id": "admin-1"})
        db.seed("product_change_requests", {"id": "req-1", "product_id": "prod-1", "seller_id": "seller-1",
                                            "change_type": "edit", "status": "pending", "proposed_data": proposed})

    def test_request_with_a_local_file_path_cannot_be_approved(self, client, seller_world):
        self._queue(seller_world, {"image_urls": ["/home/seller/photo.jpg"], "title": "Sneaky"})
        r = client.put("/api/admin/sellers/products/requests/req-1/approve", headers=bearer("tok-admin"))
        assert r.status_code == 400
        live = seller_world.one("products", id="prod-1")
        assert live["title"] == "Tomatoes 500 g"
        assert seller_world.one("product_change_requests", id="req-1")["status"] == "pending"

    def test_in_range_request_is_still_approved(self, client, seller_world):
        self._queue(seller_world, {"dispatch_hours": 24, "title": "Fine"})
        r = client.put("/api/admin/sellers/products/requests/req-1/approve", headers=bearer("tok-admin"))
        assert r.status_code == 200, r.text
        assert seller_world.one("products", id="prod-1")["dispatch_hours"] == 24

    def test_unknown_request_is_404_not_500(self, client, seller_world):
        seller_world.tokens["tok-admin"] = "admin-1"
        seller_world.seed("admin_users", {"id": "admin-1"})
        r = client.put("/api/admin/sellers/products/requests/nope/approve", headers=bearer("tok-admin"))
        assert r.status_code == 404


# ------------------------------------------------------------- pure function
class TestClassifierUnit:
    def test_nothing_changed_is_not_auto_approvable(self):
        c = classify_product_edit(CURRENT, {"title": "Tomatoes 500 g", "sale_price": 45})
        assert c.changed_fields == set() and not c.auto_approvable

    def test_numeric_representations_compare_by_value(self):
        c = classify_product_edit({**CURRENT, "sale_price": "45.00"}, {"sale_price": 45, "mrp": "60"})
        assert c.changed_fields == set()

    def test_none_and_empty_string_are_equivalent(self):
        c = classify_product_edit({**CURRENT, "description": None}, {"description": ""})
        assert c.changed_fields == set()

    @pytest.mark.parametrize("new", [0, -5, float("nan"), float("inf"), "abc", True])
    def test_bad_prices_are_never_auto_approvable(self, new):
        assert not classify_product_edit(CURRENT, {"sale_price": new}).auto_approvable

    def test_price_must_stay_at_or_below_mrp(self):
        assert not classify_product_edit({**CURRENT, "mrp": 40}, {"sale_price": 50}).auto_approvable
