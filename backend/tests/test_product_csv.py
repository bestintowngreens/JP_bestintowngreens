"""CSV unification tests: one template, one parser, identical Admin/Seller
behaviour, row/column errors, security and limits."""
import csv
import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.product_csv import build_template_csv, csv_safe_cell, parse_csv
from app.core.product_schema import COLUMNS, CSV_HEADERS, CSV_MAX_ROWS
from app.core.roles import require_admin, require_seller

SELLER = {"id": "seller-1", "user_id": "u-1", "business_name": "Acme", "display_name": None, "status": "approved"}
HEAD = "title,category,mrp,sale_price,stock_total"


@pytest.fixture
def client(fake_db):
    from app.main import app
    app.dependency_overrides[require_admin] = lambda: "admin-1"
    app.dependency_overrides[require_seller] = lambda: SELLER
    yield TestClient(app)
    app.dependency_overrides.clear()


def up(client, who, text):
    data = text.encode() if isinstance(text, str) else text
    return client.post(f"/api/{who}/products/import", files={"file": ("p.csv", data, "text/csv")})


class TestTemplate:
    def test_admin_and_seller_templates_are_identical(self, client):
        a = client.get("/api/admin/products/import-template.csv")
        s = client.get("/api/seller/products/import-template.csv")
        assert a.status_code == s.status_code == 200
        assert a.text == s.text == build_template_csv()

    def test_template_headers_are_canonical_and_ordered(self):
        rows = list(csv.reader(io.StringIO(build_template_csv())))
        assert tuple(rows[0]) == CSV_HEADERS == tuple(c.name for c in COLUMNS)
        legacy = {a for c in COLUMNS for a in c.aliases}
        assert not legacy & set(rows[0])
        assert all(len(r) == len(rows[0]) for r in rows)

    def test_template_has_no_fashion_or_variant_columns(self):
        headers = set(next(csv.reader(io.StringIO(build_template_csv()))))
        assert not headers & {"sizes", "product_types", "return_window_days", "material", "care_instructions"}

    def test_template_imports_cleanly_for_both_actors(self, client, fake_db):
        # The template's two example rows reference the "Vegetables" category
        # (seeded by conftest.fake_db) — no extra seeding is needed here.
        for who in ("admin", "seller"):
            body = build_template_csv().replace("tomatoes-500g", f"t-{who}").replace("onions-1kg", f"o-{who}")
            r = up(client, who, body).json()
            assert r["created"] == 2, r

    def test_every_column_is_documented_in_csv_format_md(self):
        doc = (Path(__file__).resolve().parents[2] / "md" / "CSV_FORMAT.md").read_text()
        positions = [doc.index(f"| `{c.name}` |") for c in COLUMNS]
        assert positions == sorted(positions)
        assert "Admin and Seller CSV imports use the same CSV format." in doc


ROW = "Tomatoes 500 g,vegetables,60,45,10"


class TestIdenticalAdminSellerBehaviour:
    @pytest.mark.parametrize("row", [
        "Ok,vegetables,100,50,1", "A,vegetables,-5,50,1", "A,vegetables,100,500,1", "A,vegetables,abc,50,1",
        "A,vegetables,100,50,-1", "A,nowhere,100,50,1", "A,vegetables,NaN,50,1", "A,vegetables,100,Infinity,1",
    ])
    def test_same_row_same_verdict_and_messages(self, client, fake_db, row):
        outs = {}
        for who in ("admin", "seller"):
            fake_db.tables["products"] = []
            r = up(client, who, f"{HEAD}\n{row}\n").json()
            outs[who] = ([x["success"] for x in r["results"]], [x.get("errors") for x in r["results"]])
        assert outs["admin"] == outs["seller"]

    def test_same_row_same_product_data(self, client, fake_db):
        text = "title,category,mrp,sale_price,stock_total,image_urls,brand,slug\n" \
               "Tomatoes 500 g,vegetables,60,45,30,https://a.com/1.jpg|https://a.com/2.jpg,Acme,tomatoes-{}\n"
        stored = []
        for who in ("admin", "seller"):
            assert up(client, who, text.format(who)).json()["created"] == 1
            row = next(r for r in fake_db.rows("products") if r["slug"] == f"tomatoes-{who}")
            pid = row["id"]
            data = {k: v for k, v in row.items() if k not in ("id", "slug", "seller_id", "seller_name", "approval_status", "is_active", "submitted_by_seller", "submitted_at")}
            imgs = [i["url"] for i in fake_db.rows("product_images") if i["product_id"] == pid]
            stored.append((data, imgs))
        assert stored[0] == stored[1]
        assert stored[0][0]["stock_total"] == 30 and stored[0][1] == ["https://a.com/1.jpg", "https://a.com/2.jpg"]

    def test_ownership_is_the_only_difference(self, client, fake_db):
        up(client, "admin", f"{HEAD},slug\n{ROW},a\n")
        up(client, "seller", f"{HEAD},slug\n{ROW},s\n")
        a = next(r for r in fake_db.rows("products") if r["slug"] == "a")
        s = next(r for r in fake_db.rows("products") if r["slug"] == "s")
        assert a["seller_id"] is None and s["seller_id"] == "seller-1"
        assert a["approval_status"] == "approved" and s["approval_status"] == "pending"


class TestAliasesAndParsing:
    def test_legacy_admin_and_seller_headers_still_import(self, client, fake_db):
        admin_legacy = "title,slug,category_slug,description,mrp,sale_price,stock_total,is_flash_deal,dispatch_hours,image_url\n" \
                       "Old,old-one,vegetables,d,100,90,5,false,24,https://a.com/x.jpg\n"
        seller_legacy = "title,description,category,mrp,sale_price,stock_total,dispatch_hours,returnable,image_urls\n" \
                        "Old2,d,Vegetables,100,90,5,24,yes,https://a.com/y.jpg\n"
        assert up(client, "admin", admin_legacy).json()["created"] == 1
        assert up(client, "seller", seller_legacy).json()["created"] == 1

    def test_header_spacing_case_and_bom(self, client, fake_db):
        r = up(client, "admin", "\ufeffTitle, Category ,MRP,Sale Price,Stock Total\nX,vegetables,10,5,1\n")
        assert r.json()["created"] == 1

    @pytest.mark.parametrize("value,ok", [("true", True), ("FALSE", True), ("Yes", True), ("0", True), ("maybe", False), ("2", False), ("tru", False)])
    def test_boolean_values(self, client, fake_db, value, ok):
        r = up(client, "admin", f"{HEAD},is_returnable\nA,vegetables,100,50,1,{value}\n").json()
        assert (r["created"] == 1) is ok

    def test_removed_columns_are_unknown_headers(self, client):
        # Pack sizes are separate products now; shipping_charge is a real column (see test_shipping_charge.py).
        for col in ("sizes", "product_types", "return_window_days", "material", "care_instructions"):
            r = up(client, "admin", f"{HEAD},{col}\n{ROW},x\n").json()
            assert f"Unknown column '{col}'" in r["detail"], col

    def test_image_rules(self, client):
        for bad in ("C:\\a.jpg", "/etc/passwd", "photo.jpg", "javascript:alert(1)"):
            r = up(client, "admin", f"{HEAD},image_urls\nA,vegetables,100,50,3,{bad}\n").json()
            assert r["created"] == 0, bad
        r = up(client, "admin", f"{HEAD},image_urls\nA,vegetables,100,50,3,\n").json()
        assert r["created"] == 1


class TestErrorReporting:
    def test_row_and_column_errors(self, client):
        text = f"{HEAD}\nGood,vegetables,100,50,1\nBad,vegetables,100,500,1\n"
        r = up(client, "seller", text).json()
        assert r["created"] == 1 and r["failed"] == 1
        bad = r["results"][1]
        assert bad["row"] == 3 and not bad["success"]
        fields = {e["field"] for e in bad["errors"]}
        assert "sale_price" in fields
        assert any(s.startswith("Row 3 · sale_price") for s in r["errors"])
        assert "Traceback" not in str(r)

    def test_repeated_title_and_repeated_import(self, client, fake_db):
        r = up(client, "admin", f"{HEAD}\n{ROW}\n{ROW}\n").json()
        assert r["created"] == 1 and "repeated" in r["results"][1]["error"]
        r2 = up(client, "admin", f"{HEAD}\n{ROW}\n").json()  # whole file re-uploaded
        assert r2["created"] == 0 and "already in use" in r2["results"][0]["error"]
        assert len(fake_db.rows("products")) == 1


class TestFileLevelSafety:
    def test_unknown_and_missing_and_duplicate_columns(self, client):
        assert "Unknown column 'colour'" in up(client, "admin", f"{HEAD},colour\n{ROW},x\n").json()["detail"]
        assert "Missing required" in up(client, "admin", "title,category\nA,b\n").json()["detail"]
        assert "appears twice" in up(client, "admin", f"{HEAD},returnable,is_returnable\n{ROW},1,1\n").json()["detail"]

    def test_empty_binary_bad_encoding_no_rows(self, client):
        assert up(client, "seller", b"").status_code == 400
        assert up(client, "seller", b"a,b\x00c\n").status_code == 400
        assert up(client, "seller", "title\n".encode("utf-16")).status_code == 400
        assert up(client, "seller", b"\xff\xfe\xfa").status_code == 400
        assert "no product rows" in up(client, "seller", HEAD + "\n").json()["detail"]

    def test_malformed_csv(self, client):
        r = up(client, "admin", f'{HEAD}\n"unterminated,x,1,1,1\n')
        assert r.status_code == 400
        r = up(client, "admin", f"{HEAD}\n{ROW},extra,cells\n").json()
        assert "more values" in r["results"][0]["error"]

    def test_size_and_row_limits(self, client, monkeypatch):
        import app.core.product_csv as pc
        monkeypatch.setattr(pc, "CSV_MAX_BYTES", 100)
        assert up(client, "admin", HEAD + "\n" + ROW * 50).status_code == 413
        monkeypatch.undo()
        many = HEAD + "\n" + "\n".join(f"P{i},vegetables,10,5,1" for i in range(CSV_MAX_ROWS + 1))
        assert up(client, "admin", many).status_code == 400
        assert up(client, "admin", b"a,b\n" + b"1" * 5_000_000).status_code == 413

    def test_wrong_extension(self, client):
        r = client.post("/api/admin/products/import", files={"file": ("p.xlsx", HEAD.encode(), "text/csv")})
        assert r.status_code == 400

    def test_formula_cells_rejected_on_import(self, client):
        for bad in ("=1+1", "@SUM(A1)"):
            r = up(client, "admin", f'{HEAD}\n"{bad}",vegetables,10,5,1\n').json()
            assert r["created"] == 0 and "formula" in r["results"][0]["error"]

    def test_row_numbers_are_spreadsheet_rows_with_blank_lines(self, client):
        r = up(client, "admin", f"{HEAD}\n\nA,vegetables,-1,-1,1\n").json()
        assert r["results"][0]["row"] == 3


class TestExport:
    def test_export_uses_canonical_headers_and_neutralises_formulas(self, client, fake_db):
        up(client, "admin", f"{HEAD},slug,image_urls\n+Cool Tee,vegetables,100,50,3,cool,https://a.com/1.jpg\n")
        r = client.get("/api/admin/products/export.csv")
        assert r.status_code == 200
        rows = list(csv.reader(io.StringIO(r.text)))
        assert tuple(rows[0]) == CSV_HEADERS
        assert rows[1][0] == "'+Cool Tee"
        assert csv_safe_cell("=x") == "'=x" and csv_safe_cell("-1") == "'-1" and csv_safe_cell("ok") == "ok"

    def test_export_reimports(self, client, fake_db):
        up(client, "admin", f"{HEAD},slug,image_urls,unit_label,pack_size\nTomatoes 500 g,vegetables,60,45,10,tomatoes-500g,https://a.com/1.jpg,kg,500 g\n")
        exported = client.get("/api/admin/products/export.csv").text
        fake_db.tables["products"] = []
        assert up(client, "admin", exported).json()["created"] == 1


def test_parse_csv_direct():
    parsed = parse_csv(f"{HEAD}\n{ROW}\n".encode())
    assert parsed.rows[0].number == 2 and parsed.rows[0].values["title"] == "Tomatoes 500 g"
