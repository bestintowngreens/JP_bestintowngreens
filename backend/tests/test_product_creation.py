"""Product-creation unification tests: five-path consistency, canonical
validation, seller ownership, defaults, duplicates/retries.

One products row is one sellable pack size, so "Tomatoes 500 g" and
"Tomatoes 1 kg" are two separate products with their own price and stock."""
import math

import pytest
from fastapi.testclient import TestClient

from app.core.product_pipeline import prepare_product, create_from_raw
from app.core.product_schema import ActorContext, NO_RETURNS_POLICY_TEXT, ProductInputError
from app.core.roles import require_admin, require_seller

SELLER = {"id": "seller-1", "user_id": "u-1", "business_name": "Acme Ltd", "display_name": "Acme", "status": "approved"}
OTHER_SELLER_ID = "seller-2"
ADMIN = ActorContext.admin("admin-1")
SELLER_ACTOR = ActorContext.seller(SELLER)

IMG1, IMG2 = "https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg"


@pytest.fixture
def client(fake_db):
    from app.main import app
    app.dependency_overrides[require_admin] = lambda: "admin-1"
    app.dependency_overrides[require_seller] = lambda: SELLER
    yield TestClient(app)
    app.dependency_overrides.clear()


def form_payload(db, **over):
    """Exactly what the React forms send."""
    p = {
        "title": "Tomatoes 500 g", "slug": "tomatoes-500g", "description": "Breezy",
        "category_id": db.category["id"], "unit_label": "g", "pack_size": "500 g",
        "mrp": 60, "sale_price": 45, "stock_total": 30, "dispatch_hours": 12,
        "is_returnable": False, "image_urls": [IMG1, IMG2],
    }
    p.update(over)
    return p


def product_columns(db, slug):
    row = next(r for r in db.rows("products") if r["slug"] == slug)
    ignore = {"id", "seller_id", "seller_name", "approval_status", "is_active", "submitted_by_seller", "submitted_at", "created_at"}
    core = {k: v for k, v in row.items() if k not in ignore}
    images = [i["url"] for i in sorted((i for i in db.rows("product_images") if i["product_id"] == row["id"]), key=lambda i: i["sort_order"])]
    return {**core, "images": images}, row


CSV_HEAD = "title,description,category,unit_label,pack_size,slug,mrp,sale_price,is_returnable,dispatch_hours,stock_total,image_urls\n"
CSV_ROW = f"Tomatoes 500 g,Breezy,vegetables,g,500 g,tomatoes-500g,60,45,false,12,30,{IMG1}|{IMG2}\n"


class TestFiveCreationPaths:
    def test_same_logical_product_gives_same_stored_product(self, client, fake_db):
        db = fake_db
        # 1 admin form
        assert client.post("/api/admin/products", json=form_payload(db, slug="p-admin-form")).status_code == 200
        # 2 seller form
        r = client.post("/api/seller/products", json={"proposed_data": form_payload(db, slug="p-seller-form")})
        assert r.status_code == 201, r.text
        # 3 admin csv / 4 seller csv
        csv_bytes = (CSV_HEAD + CSV_ROW.replace("tomatoes-500g", "p-admin-csv")).encode()
        assert client.post("/api/admin/products/import", files={"file": ("a.csv", csv_bytes, "text/csv")}).json()["created"] == 1
        csv_bytes = (CSV_HEAD + CSV_ROW.replace("tomatoes-500g", "p-seller-csv")).encode()
        assert client.post("/api/seller/products/import", files={"file": ("a.csv", csv_bytes, "text/csv")}).json()["created"] == 1
        # 5 direct API: legacy / CSV-style spellings and string values, straight to the JSON endpoint
        api = {"title": "Tomatoes 500 g", "slug": "p-api", "description": "Breezy", "category_slug": "vegetables",
               "unit_label": "g", "pack_size": "500 g", "mrp": "60.00", "sale_price": "45", "returnable": "FALSE",
               "stock_total": "30", "dispatch_hours": "12", "image_url": f"{IMG1}|{IMG2}"}
        assert client.post("/api/admin/products", json=api).status_code == 200

        slugs = ("p-admin-form", "p-seller-form", "p-admin-csv", "p-seller-csv", "p-api")
        results = [product_columns(db, s)[0] for s in slugs]
        for res in results:
            res["slug"] = "X"
        assert all(r == results[0] for r in results), results
        assert results[0]["stock_remaining"] == 30 and results[0]["images"] == [IMG1, IMG2]
        assert results[0]["mrp"] == 60 and results[0]["sale_price"] == 45

    def test_canonical_output_identical_for_all_actors(self, fake_db):
        raw = form_payload(fake_db)
        a, ea = prepare_product(raw, ADMIN)
        s, es = prepare_product(raw, SELLER_ACTOR)
        assert not ea and not es and a.comparable() == s.comparable()

    def test_actor_differences_are_only_workflow_and_ownership(self, client, fake_db):
        client.post("/api/admin/products", json=form_payload(fake_db, slug="adm"))
        client.post("/api/seller/products", json={"proposed_data": form_payload(fake_db, slug="sel")})
        adm = next(r for r in fake_db.rows("products") if r["slug"] == "adm")
        sel = next(r for r in fake_db.rows("products") if r["slug"] == "sel")
        assert (adm["seller_id"], adm["approval_status"], adm["is_active"]) == (None, "approved", True)
        assert (sel["seller_id"], sel["approval_status"], sel["is_active"], sel["seller_name"]) == ("seller-1", "pending", False, "Acme")
        assert len(fake_db.rows("product_change_requests")) == 1


class TestSellerOwnership:
    def test_seller_cannot_assign_another_seller_via_form(self, client, fake_db):
        r = client.post("/api/seller/products", json={"proposed_data": form_payload(fake_db, seller_id=OTHER_SELLER_ID, seller_name="Evil")})
        assert r.status_code == 201
        row = fake_db.rows("products")[0]
        assert row["seller_id"] == "seller-1" and row["seller_name"] == "Acme"

    def test_seller_cannot_assign_another_seller_via_bulk_api(self, client, fake_db):
        items = [form_payload(fake_db, slug="b1", seller_id=OTHER_SELLER_ID)]
        assert client.post("/api/seller/products/bulk", json={"items": items}).json()["created"] == 1
        assert fake_db.rows("products")[0]["seller_id"] == "seller-1"

    def test_seller_cannot_assign_via_csv_column(self, client, fake_db):
        content = ("seller_id," + CSV_HEAD + f"{OTHER_SELLER_ID}," + CSV_ROW).encode()
        r = client.post("/api/seller/products/import", files={"file": ("a.csv", content, "text/csv")})
        assert r.status_code == 400 and "ownership" in r.json()["detail"]
        assert fake_db.rows("products") == []

    def test_seller_cannot_set_admin_only_fields(self, client, fake_db):
        r = client.post("/api/seller/products", json={"proposed_data": form_payload(fake_db, is_flash_deal=True)})
        assert r.status_code == 400 and "admin" in r.json()["detail"]
        r = client.post("/api/seller/products", json={"proposed_data": form_payload(fake_db, collection_ids=[fake_db.collection["id"]])})
        assert r.status_code == 400

    def test_admin_can_set_flash_deal_and_collections(self, client, fake_db):
        r = client.post("/api/admin/products", json=form_payload(fake_db, is_flash_deal=True,
                        flash_deal_ends_at="2030-01-01T10:00:00Z", collection_ids=[fake_db.collection["id"]]))
        assert r.status_code == 200
        row = fake_db.rows("products")[0]
        assert row["is_flash_deal"] and row["flash_deal_ends_at"] == "2030-01-01T10:00:00Z"
        assert len(fake_db.rows("collection_products")) == 1

    def test_seller_edit_path_cannot_smuggle_ownership_or_flash(self, client, fake_db):
        client.post("/api/seller/products", json={"proposed_data": form_payload(fake_db)})
        pid = fake_db.rows("products")[0]["id"]
        fake_db.tables["products"][0]["approval_status"] = "approved"
        r = client.put(f"/api/seller/products/{pid}", json={"change_type": "price_change",
                       "proposed_data": {"sale_price": 40, "seller_name": "Evil", "is_flash_deal": True, "stock_total": 9999}})
        assert r.status_code == 200
        # seller_name/is_flash_deal are admin-only: bundling them with an
        # otherwise-auto-approvable price drop forces the WHOLE edit to
        # moderation rather than silently applying the legitimate parts —
        # see test_batch1_seller_changes.py's TestClientChangeTypeIsIgnored,
        # which is what actually specifies this all-or-nothing behaviour.
        assert r.json()["auto_approved"] is False
        row = fake_db.rows("products")[0]
        assert row["sale_price"] == 45 and row["seller_name"] == "Acme" and not row["is_flash_deal"] and row["stock_total"] == 30
        # And even queued for admin review, the smuggled fields never made
        # it into the stored request — an admin approving this later still
        # can't be tricked into writing them.
        req = fake_db.rows("product_change_requests")[-1]
        assert "seller_name" not in req["proposed_data"] and "is_flash_deal" not in req["proposed_data"]


BAD = [
    ("negative price", dict(sale_price=-5), "sale_price must be greater than 0"),
    ("zero mrp", dict(mrp=0), "mrp must be greater than 0"),
    ("sale above mrp", dict(sale_price=5000), "cannot be higher than mrp"),
    ("nan price", dict(mrp="NaN"), "finite"),
    ("inf price", dict(sale_price="Infinity"), "finite"),
    ("garbage price", dict(mrp="12abc"), "plain number"),
    ("huge price", dict(mrp="1" + "0" * 12), "cannot exceed"),
    ("bad boolean", dict(is_returnable="maybe"), "true or false"),
    ("bad stock", dict(stock_total="ten"), "whole number"),
    ("negative stock", dict(stock_total=-1), "negative"),
    ("fractional stock", dict(stock_total=1.5), "whole number"),
    ("local image path", dict(image_urls=["C:\\pics\\a.jpg"]), "local file paths"),
    ("file url", dict(image_urls=["file:///etc/passwd"]), "http(s)"),
    ("formula title", dict(title="=HYPERLINK(\"x\")"), "formula"),
    ("markup in title", dict(title="<b>Tomatoes</b>"), "cannot contain"),
    ("missing category", dict(category_id=None), "category is required"),
    ("unknown category id", dict(category_id="00000000-0000-0000-0000-000000000000"), "does not exist"),
]


@pytest.mark.parametrize("label,override,expected", BAD, ids=[b[0] for b in BAD])
@pytest.mark.parametrize("actor", [ADMIN, SELLER_ACTOR], ids=["admin", "seller"])
def test_canonical_validation_identical_for_every_actor(fake_db, actor, label, override, expected):
    raw = form_payload(fake_db, **override)
    if "category_id" in override and override["category_id"] is None:
        raw.pop("category_id")
    _, errors = prepare_product(raw, actor)
    assert any(expected in e.message for e in errors), [e.message for e in errors]


@pytest.mark.parametrize("path", ["/api/admin/products", "/api/seller/products"])
def test_endpoints_reject_invalid_data_and_write_nothing(client, fake_db, path):
    body = form_payload(fake_db, sale_price=-3)
    r = client.post(path, json=body if "admin" in path else {"proposed_data": body})
    assert r.status_code == 400 and "sale_price must be greater than 0" in r.json()["detail"]
    assert r.json()["errors"][0]["field"] == "sale_price"
    assert fake_db.rows("products") == []


class TestNormalizationAndDefaults:
    def test_defaults_are_common(self, fake_db):
        raw = {"title": "Milk 1 L", "category_id": fake_db.category["id"], "mrp": 10, "sale_price": 9, "stock_total": 1}
        a, _ = prepare_product(raw, ADMIN)
        s, _ = prepare_product(raw, SELLER_ACTOR)
        for p in (a, s):
            assert (p.is_returnable, p.dispatch_hours, p.cod_available, p.country_of_origin) == (False, 0, True, "India")
            assert p.slug == "milk-1-l" and not p.is_flash_deal
            assert p.return_policy == NO_RETURNS_POLICY_TEXT

    def test_non_returnable_rule_is_common(self, fake_db):
        raw = form_payload(fake_db, is_returnable=False, return_policy="ignored")
        for actor in (ADMIN, SELLER_ACTOR):
            p, errors = prepare_product(raw, actor)
            assert not errors and p.return_policy == NO_RETURNS_POLICY_TEXT

    def test_returnable_keeps_its_policy_note(self, fake_db):
        p, errors = prepare_product(form_payload(fake_db, is_returnable=True, return_policy="Replace if damaged"), ADMIN)
        assert not errors and p.is_returnable and p.return_policy == "Replace if damaged"

    def test_slug_rules(self, fake_db):
        for given, expect in (("  My Slug!! ", "my-slug"), ("ÜBER Dress", "ber-dress"), (None, "tomatoes-500-g")):
            p, e = prepare_product(form_payload(fake_db, slug=given), ADMIN)
            assert p.slug == expect and not e
        _, errors = prepare_product(form_payload(fake_db, title="日本語", slug=None), ADMIN)
        assert any("slug" in e.message for e in errors)

    def test_stock_total_is_required(self, fake_db):
        _, errors = prepare_product(form_payload(fake_db, stock_total=None), ADMIN)
        assert any(e.field == "stock_total" and "required" in e.message for e in errors)

    def test_flash_end_ignored_when_not_flash(self, fake_db):
        p, _ = prepare_product(form_payload(fake_db, is_flash_deal=False, flash_deal_ends_at="2030-01-01"), ADMIN)
        assert p.flash_deal_ends_at is None

    def test_naive_datetime_read_as_ist(self, fake_db):
        p, _ = prepare_product(form_payload(fake_db, is_flash_deal=True, flash_deal_ends_at="2030-01-01 05:30"), ADMIN)
        assert p.flash_deal_ends_at == "2030-01-01T00:00:00Z"

    def test_conflicting_alias_is_reported(self, fake_db):
        _, errors = prepare_product(form_payload(fake_db, category=fake_db.other_category["slug"]), ADMIN)
        assert any("different categories" in e.message for e in errors)


class TestDuplicatesAndRetries:
    def test_duplicate_slug_rejected_and_no_second_product(self, client, fake_db):
        assert client.post("/api/admin/products", json=form_payload(fake_db)).status_code == 200
        r = client.post("/api/admin/products", json=form_payload(fake_db))  # API retry
        assert r.status_code == 400 and "already in use" in r.json()["detail"]
        assert len(fake_db.rows("products")) == 1

    def test_duplicate_slug_across_actors(self, client, fake_db):
        client.post("/api/admin/products", json=form_payload(fake_db))
        r = client.post("/api/seller/products", json={"proposed_data": form_payload(fake_db)})
        assert r.status_code == 400 and len(fake_db.rows("products")) == 1

    def test_failure_midway_rolls_back_so_retry_works(self, fake_db):
        fake_db.fail_on["product_images"] = Exception("connection reset")
        with pytest.raises(Exception):
            create_from_raw(form_payload(fake_db), ADMIN)
        assert fake_db.rows("products") == [] and fake_db.rows("product_images") == []
        del fake_db.fail_on["product_images"]
        assert create_from_raw(form_payload(fake_db), ADMIN).slug == "tomatoes-500g"

    def test_db_unique_race_becomes_clean_error(self, fake_db):
        fake_db.seed("products", {"slug": "tomatoes-500g"})
        with pytest.raises(ProductInputError):
            create_from_raw(form_payload(fake_db), ADMIN)

    def test_each_pack_size_is_its_own_product(self, fake_db):
        create_from_raw(form_payload(fake_db), ADMIN)
        create_from_raw(form_payload(fake_db, title="Tomatoes 1 kg", slug="tomatoes-1kg", pack_size="1 kg",
                                     mrp=110, sale_price=95, stock_total=12), ADMIN)
        rows = {r["slug"]: r for r in fake_db.rows("products")}
        assert set(rows) == {"tomatoes-500g", "tomatoes-1kg"}
        assert (rows["tomatoes-500g"]["sale_price"], rows["tomatoes-500g"]["stock_total"]) == (45, 30)
        assert (rows["tomatoes-1kg"]["sale_price"], rows["tomatoes-1kg"]["stock_total"]) == (95, 12)


def test_legacy_wrappers_use_canonical_rules():
    from fastapi import HTTPException
    from app.core.product_fields import validate_product_pricing
    with pytest.raises(HTTPException):
        validate_product_pricing(math.nan, 5)
    with pytest.raises(HTTPException):
        validate_product_pricing(10, 50)
    validate_product_pricing(100, 50)


@pytest.mark.parametrize("actor", [ADMIN, SELLER_ACTOR], ids=["admin", "seller"])
def test_stock_boundaries_are_accepted(fake_db, actor):
    p, errors = prepare_product(form_payload(fake_db, stock_total=1_000_000), actor)
    assert not errors and p.stock_total == 1_000_000
    _, errors = prepare_product(form_payload(fake_db, stock_total=1_000_001), actor)
    assert any(e.field == "stock_total" for e in errors)
