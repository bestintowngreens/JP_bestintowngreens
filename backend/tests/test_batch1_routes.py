"""Batch 1 / Item 7 — static routes must not be shadowed by dynamic ones."""
import importlib.util
import re
from pathlib import Path

import pytest
from starlette.routing import Match

from tests.conftest import bearer

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "check_route_shadowing.py"


def _load_scanner():
    spec = importlib.util.spec_from_file_location("check_route_shadowing", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_ast_scan_finds_no_shadowed_routes():
    assert _load_scanner().scan() == []


def test_ast_scanner_actually_detects_shadowing(tmp_path):
    """Guards against the scanner silently passing: feed it the old order."""
    scanner = _load_scanner()
    app = tmp_path / "app"
    (app / "routers").mkdir(parents=True)
    (app / "main.py").write_text(
        "from app.routers import demo\napp.include_router(demo.router, prefix='/api/d')\n")
    (app / "routers" / "demo.py").write_text(
        "router = APIRouter()\n"
        "@router.get('/items/{item_id}')\ndef a(item_id): ...\n"
        "@router.get('/items/export.csv')\ndef b(): ...\n"
        "@router.post('/items/import')\ndef c(): ...\n")
    scanner.APP = app
    found = scanner.scan()
    assert len(found) == 1 and "/api/d/items/export.csv" in found[0]


def test_runtime_route_table_has_no_shadowed_static_routes():
    """Second, independent check on the REAL app: for every static route the
    first route Starlette would try that fully matches is that very route."""
    import app.main as main
    problems = []
    for route in main.app.routes:
        path = getattr(route, "path", "")
        methods = getattr(route, "methods", None)
        if not methods or "{" in path:
            continue
        for method in methods - {"HEAD", "OPTIONS"}:
            scope = {"type": "http", "path": path, "method": method, "root_path": ""}
            for candidate in main.app.routes:
                if candidate is route:
                    break
                if getattr(candidate, "methods", None) and method in candidate.methods \
                        and candidate.matches(scope)[0] == Match.FULL:
                    problems.append(f"{method} {path} captured by {candidate.path}")
                    break
    assert problems == []


@pytest.fixture
def admin(fake_db):
    fake_db.tokens = {"tok-admin": "admin-1"}
    fake_db.seed("admin_users", {"id": "admin-1"})
    return fake_db


def test_admin_products_export_csv_runs_the_export_endpoint(client, admin):
    admin.seed("products", {"id": "p1", "title": "Tomatoes 500 g", "slug": "tomatoes-500g", "mrp": 1999,
                            "sale_price": 1499, "stock_total": 10, "stock_remaining": 9,
                            "is_flash_deal": False, "dispatch_hours": 24, "categories": {"slug": "vegetables"}})
    r = client.get("/api/admin/products/export.csv", headers=bearer("tok-admin"))
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("text/csv")
    assert "products.csv" in r.headers["content-disposition"]
    # Batch 1.5 unified export.csv onto the canonical column order (see
    # md/PRODUCT_CREATION_CHANGELOG.md) — same test intent (the export
    # endpoint runs and returns a real CSV), updated header shape.
    assert r.text.splitlines()[0].startswith("title,description,category")
    assert "Tomatoes 500 g" in r.text


def test_dynamic_product_route_still_works(client, admin):
    admin.seed("products", {"id": "p1", "title": "Tomatoes 500 g", "slug": "tomatoes-500g"})
    r = client.get("/api/admin/products/p1", headers=bearer("tok-admin"))
    assert r.status_code == 200 and r.json()["id"] == "p1"


def test_admin_sellers_commissions_runs_the_commission_endpoint(client, admin):
    r = client.get("/api/admin/sellers/commissions", headers=bearer("tok-admin"))
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) >= {"default_rate", "min_rate", "max_rate"}   # not a seller row / 404


def test_seller_detail_route_still_works(client, admin):
    import uuid
    sid = str(uuid.uuid4())
    admin.seed("sellers", {"id": sid, "status": "pending", "user_id": None, "business_name": "Biz"})
    r = client.get(f"/api/admin/sellers/{sid}", headers=bearer("tok-admin"))
    assert r.status_code == 200 and r.json()["id"] == sid


def test_export_requires_admin(client, fake_db):
    fake_db.tokens = {"tok-user": "u1"}
    assert client.get("/api/admin/products/export.csv", headers=bearer("tok-user")).status_code == 403
    assert client.get("/api/admin/sellers/commissions", headers=bearer("tok-user")).status_code == 403
