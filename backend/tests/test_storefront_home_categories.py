"""Storefront read endpoints (GET /api/categories, GET /api/home, GET /api/products)
and the admin category / bestseller write endpoints.

Seed layout (ts(n) = n-th second of 2026-01-01; higher = newer):

  vegetables  show_on_home  sort 1   v01..v14 (ts 3..16, stock 10)
                                     vb1, vb2 bestsellers (ts 1, 2)
                                     vb0 bestseller, out of stock (ts 18)
                                     vp pending, not approved (ts 17)
  fruits      hidden on home sort 2  fb01..fb13 bestsellers (ts 20..32), fx (ts 33)
  groceries   is_active=false sort 3 g1 bestseller (ts 40) — must vanish everywhere
  snacks      show_on_home sort 4    no products — rail still present, empty
"""
import pytest

from tests.conftest import bearer

ADMIN = bearer("tok-admin")
MRP = 300


def ts(n):
    return f"2026-01-01T00:00:{n:02d}Z"


def cat(cid, slug, sort, **kw):
    return {"id": cid, "name": slug.title(), "slug": slug, "image_url": None,
            "tagline": f"{slug} tagline", "accent_color": "#F8CB46", "sort_order": sort,
            "is_active": True, "show_on_home": True, **kw}


def prod(pid, cat_id, cat_slug, n, *, bestseller=False, stock=10, approval="approved",
         dietary=None, active=True):
    """A product row shaped like PostgREST returns it (embedded category and images included)."""
    sale = 100 + n
    return {
        "id": pid, "slug": pid, "title": pid.upper(), "category_id": cat_id,
        "categories": {"slug": cat_slug, "name": cat_slug.title()},
        "product_images": [{"url": f"https://img.example/{pid}.jpg", "is_primary": True}],
        "is_active": active, "approval_status": approval, "deleted_at": None,
        "is_bestseller": bestseller, "stock_total": 10, "stock_remaining": stock,
        "mrp": MRP, "sale_price": sale,
        "discount_percent": round((MRP - sale) * 100 / MRP, 2),
        "dietary_tags": dietary or [], "created_at": ts(n),
    }


@pytest.fixture
def shop(fake_db):
    fake_db.tokens = {"tok-admin": "admin-1"}
    fake_db.seed("admin_users", {"id": "admin-1"})
    fake_db.tables["categories"] = []
    fake_db.tables["products"] = []
    fake_db.tables["product_images"] = []
    fake_db.seed("categories",
                 cat("c-veg", "vegetables", 1),
                 cat("c-fru", "fruits", 2, show_on_home=False),
                 cat("c-gro", "groceries", 3, is_active=False),
                 cat("c-snk", "snacks", 4))
    rows = []
    rows.append(prod("vb1", "c-veg", "vegetables", 1, bestseller=True))
    rows.append(prod("vb2", "c-veg", "vegetables", 2, bestseller=True))
    for i in range(1, 15):
        diet = ["vegan"] if 5 <= i <= 8 else None
        rows.append(prod(f"v{i:02d}", "c-veg", "vegetables", i + 2, dietary=diet))
    rows.append(prod("vp", "c-veg", "vegetables", 17, approval="pending"))
    rows.append(prod("vb0", "c-veg", "vegetables", 18, bestseller=True, stock=0))
    for i in range(1, 14):
        rows.append(prod(f"fb{i:02d}", "c-fru", "fruits", 19 + i, bestseller=True))
    rows.append(prod("fx", "c-fru", "fruits", 33))
    rows.append(prod("g1", "c-gro", "groceries", 40, bestseller=True))
    fake_db.seed("products", *rows)
    return fake_db


def ids(items):
    return [p["id"] for p in items]


# ---------------------------------------------------------------- /api/categories

class TestCategories:
    def test_lists_only_active_categories_in_sort_order(self, client, shop):
        r = client.get("/api/categories")
        assert r.status_code == 200
        assert [c["slug"] for c in r.json()] == ["vegetables", "fruits", "snacks"]

    def test_item_shape(self, client, shop):
        item = client.get("/api/categories").json()[0]
        assert set(item) == {"id", "name", "slug", "image_url", "tagline", "accent_color", "sort_order", "product_count"}
        assert item["tagline"] == "vegetables tagline" and item["accent_color"] == "#F8CB46"

    def test_product_count_counts_only_sellable_products(self, client, shop):
        counts = {c["slug"]: c["product_count"] for c in client.get("/api/categories").json()}
        # vegetables: 14 regular + vb1 + vb2 = 16. Excludes pending vp and out-of-stock vb0.
        assert counts == {"vegetables": 16, "fruits": 14, "snacks": 0}

    def test_hidden_category_detail_is_404(self, client, shop):
        assert client.get("/api/categories/groceries").status_code == 404
        assert client.get("/api/categories/nope").status_code == 404

    def test_category_detail_has_count(self, client, shop):
        r = client.get("/api/categories/vegetables")
        assert r.status_code == 200 and r.json()["product_count"] == 16


# ---------------------------------------------------------------- /api/home

class TestHome:
    def test_top_level_shape(self, client, shop):
        body = client.get("/api/home").json()
        assert set(body) == {"categories", "bestsellers", "rails"}

    def test_categories_are_active_and_ordered(self, client, shop):
        body = client.get("/api/home").json()
        assert [c["slug"] for c in body["categories"]] == ["vegetables", "fruits", "snacks"]

    def test_bestsellers_capped_at_12_newest_first_and_sellable_only(self, client, shop):
        best = ids(client.get("/api/home").json()["bestsellers"])
        # eligible: vb1, vb2, fb01..fb13 (vb0 out of stock, g1 in a hidden category)
        assert best == [f"fb{i:02d}" for i in range(13, 1, -1)]

    def test_rails_only_for_show_on_home_categories(self, client, shop):
        rails = client.get("/api/home").json()["rails"]
        assert [r["category"]["slug"] for r in rails] == ["vegetables", "snacks"]

    def test_rail_is_bestseller_first_then_newest_capped_at_12(self, client, shop):
        veg = client.get("/api/home").json()["rails"][0]
        expected = ["vb2", "vb1"] + [f"v{i:02d}" for i in range(14, 4, -1)]
        assert ids(veg["products"]) == expected
        assert len(veg["products"]) == 12

    def test_empty_rail_is_still_returned(self, client, shop):
        snacks = client.get("/api/home").json()["rails"][1]
        assert snacks["category"]["slug"] == "snacks" and snacks["products"] == []

    def test_category_payload_carries_count(self, client, shop):
        veg = client.get("/api/home").json()["rails"][0]["category"]
        assert veg["product_count"] == 16 and veg["tagline"] == "vegetables tagline"

    def test_internal_columns_are_not_returned(self, client, shop):
        body = client.get("/api/home").json()
        for p in body["bestsellers"] + body["rails"][0]["products"]:
            assert "category_id" not in p and "created_at" not in p
            assert p["product_images"][0]["url"].startswith("https://")

    def test_pending_and_hidden_products_never_appear(self, client, shop):
        body = client.get("/api/home").json()
        everywhere = set(ids(body["bestsellers"]))
        for rail in body["rails"]:
            everywhere |= set(ids(rail["products"]))
        assert not everywhere & {"vp", "vb0", "g1"}


# ---------------------------------------------------------------- /api/products

class TestProductParams:
    def test_relevance_is_the_default_bestsellers_first(self, client, shop):
        items = client.get("/api/products").json()["items"]
        assert ids(items[:3]) == ["g1", "fb13", "fb12"]
        assert all(p["is_bestseller"] for p in items[:3])

    def test_newest_sort(self, client, shop):
        items = client.get("/api/products", params={"sort": "newest"}).json()["items"]
        assert ids(items[:3]) == ["g1", "fx", "fb13"]

    def test_price_asc_and_desc(self, client, shop):
        asc = ids(client.get("/api/products", params={"sort": "price_asc", "category": "vegetables"}).json()["items"])
        desc = ids(client.get("/api/products", params={"sort": "price_desc", "category": "vegetables"}).json()["items"])
        assert asc == ["vb1", "vb2"] + [f"v{i:02d}" for i in range(1, 15)] + ["vb0"]
        assert desc == list(reversed(asc))

    def test_discount_desc_matches_cheapest_first_at_equal_mrp(self, client, shop):
        disc = ids(client.get("/api/products", params={"sort": "discount_desc", "category": "vegetables"}).json()["items"])
        asc = ids(client.get("/api/products", params={"sort": "price_asc", "category": "vegetables"}).json()["items"])
        assert disc == asc

    def test_unknown_sort_is_400(self, client, shop):
        r = client.get("/api/products", params={"sort": "rating"})
        assert r.status_code == 400 and "sort" in r.json()["detail"]

    def test_category_filter(self, client, shop):
        items = client.get("/api/products", params={"category": "fruits"}).json()["items"]
        assert all(p["categories"]["slug"] == "fruits" for p in items)
        assert len(items) == 14

    def test_bad_category_slug_is_400(self, client, shop):
        assert client.get("/api/products", params={"category": "Veg!"}).status_code == 400

    def test_in_stock_excludes_zero_stock(self, client, shop):
        with_all = client.get("/api/products", params={"category": "vegetables"}).json()["total"]
        in_stock = client.get("/api/products", params={"category": "vegetables", "in_stock": "true"}).json()
        assert with_all == 17 and in_stock["total"] == 16
        assert "vb0" not in ids(in_stock["items"])

    def test_dietary_matches_any_listed_tag(self, client, shop):
        vegan = client.get("/api/products", params={"dietary": "vegan"}).json()
        assert sorted(ids(vegan["items"])) == ["v05", "v06", "v07", "v08"]
        both = client.get("/api/products", params={"dietary": "veg,vegan"}).json()
        assert sorted(ids(both["items"])) == ["v05", "v06", "v07", "v08"]

    def test_dietary_is_validated_and_case_insensitive(self, client, shop):
        ok = client.get("/api/products", params={"dietary": " VEGAN "})
        assert ok.status_code == 200 and ok.json()["total"] == 4
        bad = client.get("/api/products", params={"dietary": "vegan,keto"})
        assert bad.status_code == 400 and "dietary" in bad.json()["detail"]

    def test_price_range(self, client, shop):
        r = client.get("/api/products", params={"category": "vegetables", "min_price": 105, "max_price": 108,
                                                "sort": "price_asc"})
        assert ids(r.json()["items"]) == ["v03", "v04", "v05", "v06"]

    @pytest.mark.parametrize("params", [
        {"min_price": -1},
        {"max_price": -0.01},
        {"min_price": 50, "max_price": 10},
        {"min_price": "nan"},
        {"min_discount": -1},
        {"min_discount": 101},
        {"limit": 0},
        {"limit": 101},
        {"offset": -1},
    ])
    def test_out_of_range_values_are_400(self, client, shop, params):
        r = client.get("/api/products", params=params)
        assert r.status_code == 400, r.text

    def test_min_discount_filters(self, client, shop):
        r = client.get("/api/products", params={"category": "vegetables", "min_discount": 60})
        assert r.json()["total"] == 0 or all(p["discount_percent"] >= 60 for p in r.json()["items"])
        all_items = client.get("/api/products", params={"category": "vegetables"}).json()["items"]
        big = client.get("/api/products", params={"category": "vegetables", "min_discount": 50}).json()["items"]
        assert ids(big) == [p["id"] for p in all_items if p["discount_percent"] >= 50]

    def test_paging_and_total(self, client, shop):
        full = ids(client.get("/api/products", params={"category": "vegetables", "sort": "price_asc"}).json()["items"])
        page = client.get("/api/products", params={"category": "vegetables", "sort": "price_asc",
                                                   "limit": 5, "offset": 5}).json()
        assert ids(page["items"]) == full[5:10]
        assert page["total"] == 17 and page["limit"] == 5 and page["offset"] == 5

    def test_response_envelope(self, client, shop):
        body = client.get("/api/products").json()
        assert set(body) == {"items", "total", "limit", "offset"}
        assert body["limit"] == 24 and body["offset"] == 0

    def test_flash_deals_endpoint_is_gone(self, client, shop):
        assert client.get("/api/products/flash-deals").status_code == 404


# ---------------------------------------------------------------- admin writes

class TestAdminCategories:
    def test_create_applies_defaults(self, client, shop):
        r = client.post("/api/admin/categories", headers=ADMIN, json={"name": "Dairy Treats"})
        assert r.status_code == 201
        row = r.json()
        assert row["slug"] == "dairy-treats" and row["accent_color"] == "#F8CB46"
        assert row["is_active"] is True and row["show_on_home"] is True
        assert "parent_id" not in row

    def test_create_stores_tagline_colour_and_flags(self, client, shop):
        r = client.post("/api/admin/categories", headers=ADMIN, json={
            "name": "Sweets", "tagline": "Sugar rush", "accent_color": "#aabbcc", "sort_order": 7,
            "show_on_home": False})
        row = r.json()
        assert row["tagline"] == "Sugar rush" and row["accent_color"] == "#AABBCC"
        assert row["sort_order"] == 7 and row["show_on_home"] is False

    @pytest.mark.parametrize("payload, needle", [
        ({"name": "   "}, "can't be empty"),
        ({"name": "x" * 61}, "60 characters"),
        ({"name": "Sweets", "accent_color": "red"}, "accent_color"),
        ({"name": "Sweets", "accent_color": "#FFF"}, "accent_color"),
        ({"name": "Sweets", "tagline": "y" * 81}, "80 characters"),
        ({"name": "Sweets", "tagline": "two\nlines"}, "single line"),
        ({"name": "Sweets", "image_url": "ftp://x/y.png"}, "http"),
        ({"name": "Sweets", "sort_order": -1}, "sort_order"),
    ])
    def test_invalid_category_is_400(self, client, shop, payload, needle):
        r = client.post("/api/admin/categories", headers=ADMIN, json=payload)
        assert r.status_code == 400 and needle in r.json()["detail"]
        assert all(c["name"] != "Sweets" for c in shop.rows("categories"))

    def test_non_boolean_flag_is_schema_422(self, client, shop):
        r = client.post("/api/admin/categories", headers=ADMIN, json={"name": "Sweets", "is_active": "yes please"})
        assert r.status_code == 422

    def test_create_same_slug_returns_existing(self, client, shop):
        r = client.post("/api/admin/categories", headers=ADMIN, json={"name": "Vegetables", "tagline": "ignored"})
        assert r.status_code == 201 and r.json()["slug"] == "vegetables"
        assert sum(c["slug"] == "vegetables" for c in shop.rows("categories")) == 1

    def test_partial_update_changes_only_supplied_fields(self, client, shop):
        cid = shop.one("categories", slug="fruits")["id"]
        r = client.patch(f"/api/admin/categories/{cid}", headers=ADMIN, json={"tagline": "Juicy", "is_active": False})
        assert r.status_code == 200
        row = shop.one("categories", id=cid)
        assert row["tagline"] == "Juicy" and row["is_active"] is False
        assert row["slug"] == "fruits" and row["show_on_home"] is False

    def test_rename_changes_slug(self, client, shop):
        cid = shop.one("categories", slug="snacks")["id"]
        assert client.patch(f"/api/admin/categories/{cid}", headers=ADMIN, json={"name": "Munchies"}).status_code == 200
        assert shop.one("categories", id=cid)["slug"] == "munchies"

    def test_rename_to_existing_name_is_409(self, client, shop):
        cid = shop.one("categories", slug="snacks")["id"]
        r = client.patch(f"/api/admin/categories/{cid}", headers=ADMIN, json={"name": "Vegetables"})
        assert r.status_code == 409

    def test_empty_update_is_400_and_unknown_id_404(self, client, shop):
        cid = shop.one("categories", slug="snacks")["id"]
        assert client.patch(f"/api/admin/categories/{cid}", headers=ADMIN, json={}).status_code == 400
        assert client.patch("/api/admin/categories/nope", headers=ADMIN, json={"tagline": "x"}).status_code == 404

    def test_invalid_patch_value_is_400(self, client, shop):
        cid = shop.one("categories", slug="snacks")["id"]
        r = client.patch(f"/api/admin/categories/{cid}", headers=ADMIN, json={"accent_color": "gold"})
        assert r.status_code == 400

    def test_admin_listing_includes_hidden_categories(self, client, shop):
        slugs = {c["slug"] for c in client.get("/api/admin/categories", headers=ADMIN).json()}
        assert {"groceries", "vegetables"} <= slugs

    def test_customer_cannot_write_categories(self, client, shop):
        shop.tokens["tok-cust"] = "cust-1"
        r = client.post("/api/admin/categories", headers=bearer("tok-cust"), json={"name": "Hack"})
        assert r.status_code in (401, 403)


class TestBestsellerToggle:
    def test_sets_and_clears_the_flag(self, client, shop):
        r = client.patch("/api/admin/products/fx/bestseller", headers=ADMIN, json={"is_bestseller": True})
        assert r.status_code == 200 and r.json() == {"id": "fx", "is_bestseller": True}
        assert shop.one("products", id="fx")["is_bestseller"] is True
        client.patch("/api/admin/products/fx/bestseller", headers=ADMIN, json={"is_bestseller": False})
        assert shop.one("products", id="fx")["is_bestseller"] is False

    def test_promoted_product_shows_in_home_bestsellers(self, client, shop):
        client.patch("/api/admin/products/fx/bestseller", headers=ADMIN, json={"is_bestseller": True})
        best = ids(client.get("/api/home").json()["bestsellers"])
        assert best[0] == "fx"

    def test_unknown_product_is_404(self, client, shop):
        r = client.patch("/api/admin/products/nope/bestseller", headers=ADMIN, json={"is_bestseller": True})
        assert r.status_code == 404

    def test_non_boolean_is_rejected(self, client, shop):
        r = client.patch("/api/admin/products/fx/bestseller", headers=ADMIN, json={"is_bestseller": "maybe"})
        assert r.status_code == 422
