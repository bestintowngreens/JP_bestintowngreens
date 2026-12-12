"""Batch 1 / Items 8, 9, 10 — cart quantity, PDP visibility, and the guard
that neither bypasses the stock-reservation system.

One products row is one sellable pack size, so the cart is keyed on
product_id alone (unique(user_id, product_id))."""
import pytest

from tests.conftest import bearer

H = bearer("tok-u")


def product(pid, slug, **kw):
    return {"id": pid, "slug": slug, "title": slug.title(), "is_active": True, "approval_status": "approved",
            "stock_remaining": 10, "stock_total": 10, "sale_price": 500, "mrp": 600, **kw}


@pytest.fixture
def shop(fake_db):
    fake_db.tokens = {"tok-u": "user-1"}
    fake_db.seed("products",
                 product("p1", "tomatoes-500g", stock_remaining=5, stock_total=5),
                 product("p2", "onions-1kg"),
                 product("p-off", "hidden", is_active=False),
                 product("p-pend", "pending", approval_status="pending"),
                 product("p-rej", "rejected", approval_status="rejected"),
                 product("p-rev", "revise", approval_status="needs_revision"),
                 product("p-plain", "milk-1l"))
    return fake_db


def add(client, product_id, quantity=1):
    return client.post("/api/cart", headers=H, json={"product_id": product_id, "quantity": quantity})


def qty(db, **where):
    row = db.one("cart_items", user_id="user-1", **where)
    return row["quantity"] if row else None


class TestCartQuantity:
    def test_existing_two_plus_one_is_three(self, client, shop):
        shop.seed("cart_items", {"id": "c1", "user_id": "user-1", "product_id": "p-plain", "quantity": 2})
        assert add(client, "p-plain", 1).status_code == 200
        assert qty(shop, product_id="p-plain") == 3
        assert len(shop.rows("cart_items")) == 1

    def test_first_add_creates_the_line(self, client, shop):
        assert add(client, "p1", 2).status_code == 200
        assert qty(shop, product_id="p1") == 2

    def test_repeated_adds_accumulate(self, client, shop):
        for _ in range(3):
            assert add(client, "p1", 1).status_code == 200
        assert qty(shop, product_id="p1") == 3

    def test_final_quantity_over_stock_is_rejected_and_unchanged(self, client, shop):
        shop.seed("cart_items", {"id": "c1", "user_id": "user-1", "product_id": "p1", "quantity": 4})
        r = add(client, "p1", 2)                        # 4 + 2 > 5
        assert r.status_code == 400 and "left in stock" in r.text
        assert qty(shop, product_id="p1") == 4

    def test_exactly_the_available_stock_is_allowed(self, client, shop):
        assert add(client, "p1", 5).status_code == 200
        assert qty(shop, product_id="p1") == 5

    def test_request_larger_than_stock_is_rejected(self, client, shop):
        assert add(client, "p1", 6).status_code == 400
        assert add(client, "p-plain", 11).status_code == 400
        assert shop.rows("cart_items") == []

    def test_out_of_stock_product_is_rejected(self, client, shop):
        shop.tables["products"][0]["stock_remaining"] = 0
        assert add(client, "p1", 1).status_code == 400

    def test_zero_or_negative_quantity_is_rejected(self, client, shop):
        assert add(client, "p1", 0).status_code == 422
        assert add(client, "p1", -1).status_code == 422

    def test_unknown_product_is_rejected(self, client, shop):
        assert add(client, "nope", 1).status_code == 404
        assert shop.rows("cart_items") == []

    def test_carts_are_per_user(self, client, shop):
        shop.tokens["tok-v"] = "user-2"
        shop.seed("cart_items", {"id": "c9", "user_id": "user-2", "product_id": "p1", "quantity": 4})
        assert add(client, "p1", 1).status_code == 200
        assert qty(shop, product_id="p1") == 1
        assert shop.one("cart_items", user_id="user-2")["quantity"] == 4

    def test_unauthenticated_add_is_rejected(self, client, shop):
        r = client.post("/api/cart", json={"product_id": "p1", "quantity": 1})
        assert r.status_code in (401, 422) and shop.rows("cart_items") == []


class TestCartVisibility:
    @pytest.mark.parametrize("pid", ["p-off", "p-pend", "p-rej", "p-rev"])
    def test_hidden_products_cannot_be_added(self, client, shop, pid):
        r = add(client, pid, 1)
        assert r.status_code == 404
        assert shop.rows("cart_items") == []

    def test_cannot_grow_a_line_for_a_product_that_was_hidden_afterwards(self, client, shop):
        shop.seed("cart_items", {"id": "c1", "user_id": "user-1", "product_id": "p-off", "quantity": 1})
        assert client.patch("/api/cart/c1?quantity=3", headers=H).status_code == 404
        assert qty(shop, product_id="p-off") == 1

    def test_can_still_shrink_a_line_for_a_hidden_product(self, client, shop):
        shop.seed("cart_items", {"id": "c1", "user_id": "user-1", "product_id": "p-off", "quantity": 3})
        assert client.patch("/api/cart/c1?quantity=1", headers=H).status_code == 200
        assert qty(shop, product_id="p-off") == 1

    def test_patch_growth_respects_stock(self, client, shop):
        shop.seed("cart_items", {"id": "c1", "user_id": "user-1", "product_id": "p1", "quantity": 1})
        assert client.patch("/api/cart/c1?quantity=6", headers=H).status_code == 400
        assert client.patch("/api/cart/c1?quantity=5", headers=H).status_code == 200
        assert qty(shop, product_id="p1") == 5

    def test_patch_cannot_touch_another_users_line(self, client, shop):
        shop.seed("cart_items", {"id": "c7", "user_id": "user-2", "product_id": "p1", "quantity": 1})
        assert client.patch("/api/cart/c7?quantity=2", headers=H).status_code == 404


class TestPublicProductPage:
    def test_active_approved_product_is_accessible(self, client, shop):
        r = client.get("/api/products/tomatoes-500g")
        assert r.status_code == 200 and r.json()["id"] == "p1"

    @pytest.mark.parametrize("slug", ["hidden", "pending", "rejected", "revise", "does-not-exist"])
    def test_hidden_or_missing_products_are_404(self, client, shop, slug):
        assert client.get(f"/api/products/{slug}").status_code == 404

    def test_hidden_and_missing_are_indistinguishable(self, client, shop):
        a, b = client.get("/api/products/hidden"), client.get("/api/products/does-not-exist")
        assert (a.status_code, a.json()) == (b.status_code, b.json())

    def test_reactivating_a_product_makes_it_visible_again(self, client, shop):
        shop.tables["products"][2]["is_active"] = True   # p-off
        assert client.get("/api/products/hidden").status_code == 200

    def test_listing_uses_the_same_rule(self, client, shop):
        r = client.get("/api/products")
        assert r.status_code == 200, r.text
        slugs = {p["slug"] for p in (r.json()["items"] if isinstance(r.json(), dict) and "items" in r.json() else r.json())}
        assert slugs == {"tomatoes-500g", "onions-1kg", "milk-1l"}

    def test_collections_do_not_leak_hidden_products(self, client, shop):
        shop.seed("collections", {"id": "col1", "slug": "new", "is_active": True})
        shop.seed("collection_products",
                  {"collection_id": "col1", "sort_order": 1, "products": product("p1", "tomatoes-500g")},
                  {"collection_id": "col1", "sort_order": 2, "products": product("p-off", "hidden", is_active=False)},
                  {"collection_id": "col1", "sort_order": 3, "products": product("p-pend", "pending", approval_status="pending")})
        r = client.get("/api/collections/new/products")
        assert r.status_code == 200 and [p["slug"] for p in r.json()] == ["tomatoes-500g"]


class TestCheckoutDoesNotBypassVisibilityOrReservation:
    def _order(self, client, product_id, qty_=1):
        return client.post("/api/orders", headers=H, json={
            "address_id": "addr-1", "items": [{"product_id": product_id, "quantity": qty_}]})

    def test_hidden_product_cannot_be_ordered_directly(self, client, shop):
        shop.seed("addresses", {"id": "addr-1", "user_id": "user-1"})
        shop.rpc_handlers["reserve_stock_batch"] = lambda p: (_ for _ in ()).throw(AssertionError("must not reserve"))
        for pid in ("p-off", "p-pend", "p-rej"):
            r = self._order(client, pid)
            assert r.status_code == 400 and "no longer available" in r.text
        assert shop.rpc_calls == [] and shop.rows("orders") == []

    def test_cart_operations_never_write_stock_or_call_reservation_rpcs(self, client, shop):
        add(client, "p1", 2)
        add(client, "p1", 1)
        client.patch("/api/cart/" + shop.rows("cart_items")[0]["id"] + "?quantity=1", headers=H)
        assert shop.rpc_calls == []
        assert shop.writes("products") == []
