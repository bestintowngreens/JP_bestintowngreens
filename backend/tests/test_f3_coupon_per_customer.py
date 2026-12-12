"""F-3: per-customer coupon cap (coupons.per_customer_limit, migration 030).

The atomic guarantee lives in Postgres and is proven against a real database
in test_sql_atomicity_postgres.py::TestPerCustomerCouponCap. These tests pin
the API around it: the friendly early check at checkout and in the cart's
coupon preview, the message when the database refuses a claim, and that a
refused claim rolls the order back without charging.
"""
import pytest

from tests._next_fix_support import _fresh_rate_limiter, bearer, client, db  # noqa: F401
from tests.test_next_fix_coupon_payment import coupon_row, place, shop, used  # noqa: F401


def use_cap(shop, cap):
    shop.tables["coupons"][0]["per_customer_limit"] = cap
    shop.tables["coupons"][0]["usage_limit"] = 0          # isolate the per-customer rule from the global one


def prior_paid_use(shop, user="alice", oid="old-1"):
    shop.seed("orders", {"id": oid, "user_id": user, "coupon_id": "cpn-1", "coupon_claimed": True,
                         "status": "paid", "payment_status": "paid"})
    shop.seed("coupon_redemptions", {"coupon_id": "cpn-1", "order_id": oid, "user_id": user})


def install_customer_aware_claim(shop):
    """Python twin of migration 030's claim_order_coupon per-customer step."""
    def claim(p):
        o = next(r for r in shop.tables["orders"] if r["id"] == p["p_order_id"])
        if not o.get("coupon_id") or o.get("coupon_claimed"):
            return None
        c = shop.tables["coupons"][0]
        cap = c.get("per_customer_limit")
        if cap:
            prior = {r["id"] for r in shop.tables["orders"]
                     if r["id"] != o["id"] and r.get("coupon_id") == c["id"]
                     and r.get("user_id") == o["user_id"] and r.get("coupon_claimed")}
            prior |= {r["order_id"] for r in shop.tables.get("coupon_redemptions", [])
                      if r["order_id"] != o["id"] and r.get("user_id") == o["user_id"]}
            if len(prior) >= cap:
                raise Exception("COUPON_CUSTOMER_LIMIT")
        c["times_used"] += 1
        o["coupon_claimed"] = True
    shop.rpc_handlers["claim_order_coupon"] = claim


# ------------------------------------------------------------ checkout
class TestCheckoutEarlyCheck:
    def test_a_customer_who_already_used_a_one_time_coupon_is_refused_before_anything_is_reserved(self, client, shop):
        use_cap(shop, 1)
        prior_paid_use(shop)
        r = place(client)
        assert r.status_code == 400 and "already used" in r.json()["detail"]
        assert shop.rpc_calls == []                          # no stock reserved, nothing claimed
        assert [o["id"] for o in shop.rows("orders")] == ["old-1"]
        assert shop.rzp_orders == []

    def test_an_unpaid_order_still_holding_the_coupon_counts(self, client, shop):
        use_cap(shop, 1)
        shop.seed("orders", {"id": "open-1", "user_id": "alice", "coupon_id": "cpn-1", "coupon_claimed": True,
                             "status": "pending", "payment_status": "pending"})
        assert place(client).status_code == 400

    def test_an_unpaid_order_that_released_its_claim_does_not_count(self, client, shop):
        use_cap(shop, 1)
        shop.seed("orders", {"id": "gone-1", "user_id": "alice", "coupon_id": "cpn-1", "coupon_claimed": False,
                             "status": "cancelled", "payment_status": "pending"})
        assert place(client).status_code == 200

    def test_a_paid_use_from_before_the_claim_column_existed_counts(self, client, shop):
        use_cap(shop, 1)
        shop.seed("orders", {"id": "legacy", "user_id": "alice", "coupon_id": "cpn-1", "coupon_claimed": False,
                             "status": "paid", "payment_status": "paid"})
        shop.seed("coupon_redemptions", {"coupon_id": "cpn-1", "order_id": "legacy", "user_id": "alice"})
        assert place(client).status_code == 400

    def test_another_customers_use_is_not_counted(self, client, shop):
        use_cap(shop, 1)
        prior_paid_use(shop, user="bob")
        assert place(client).status_code == 200

    def test_a_cap_of_two_allows_the_second_use_and_reports_the_number_on_the_third(self, client, shop):
        use_cap(shop, 2)
        prior_paid_use(shop, oid="old-1")
        assert place(client).status_code == 200              # 2nd use
        # the 2nd use above is now an open, claimed order; a 3rd must be refused
        r = place(client)
        assert r.status_code == 400 and "2 times" in r.json()["detail"]

    @pytest.mark.parametrize("cap", [None, 0])
    def test_no_cap_means_reuse_is_unchanged(self, client, shop, cap):
        use_cap(shop, cap)
        prior_paid_use(shop)
        assert place(client).status_code == 200

    def test_a_coupon_row_from_before_migration_030_has_no_cap_key_and_still_works(self, client, shop):
        shop.tables["coupons"][0].pop("per_customer_limit", None)
        prior_paid_use(shop)
        assert place(client).status_code == 200


class TestRaceIsCaughtByTheDatabaseClaim:
    def test_a_claim_refused_for_the_customer_limit_rolls_back_and_says_why(self, client, shop, monkeypatch):
        """Two checkouts both pass the early check (simulated by disabling it);
        the atomic claim refuses the second."""
        import app.routers.orders as orders
        use_cap(shop, 1)
        install_customer_aware_claim(shop)
        monkeypatch.setattr(orders, "assert_within_customer_limit", lambda *a, **k: None)
        assert place(client).status_code == 200
        shop.rzp_orders.clear()
        shop.rpc_calls.clear()
        r = place(client)
        assert r.status_code == 400 and "already used" in r.json()["detail"]
        assert [n for n, _ in shop.rpc_calls] == ["reserve_stock_batch", "claim_order_coupon", "restore_stock_batch"]
        loser = shop.rows("orders")[-1]
        assert loser["status"] == "cancelled" and loser["reserved_until"] is None
        assert shop.rzp_orders == []                         # never charged
        assert used(shop) == 1


# ------------------------------------------------------------ cart preview
class TestValidateEndpoint:
    def validate(self, client, token="tok-alice"):
        headers = bearer(token) if token else {}
        return client.post("/api/coupons/validate", json={"code": "SAVE10", "subtotal": 500}, headers=headers)

    def test_signed_in_customer_who_used_it_up_is_told_so(self, client, shop):
        use_cap(shop, 1)
        prior_paid_use(shop)
        r = self.validate(client)
        assert r.status_code == 400 and "already used" in r.json()["detail"]

    def test_a_different_signed_in_customer_still_gets_the_discount(self, client, shop):
        use_cap(shop, 1)
        prior_paid_use(shop)
        assert self.validate(client, token="tok-mallory").json()["discount"] == 10

    def test_anonymous_or_bad_token_is_not_an_error(self, client, shop):
        use_cap(shop, 1)
        prior_paid_use(shop)
        assert self.validate(client, token=None).status_code == 200
        assert self.validate(client, token="not-a-real-token").status_code == 200

    def test_uncapped_coupon_is_unchanged(self, client, shop):
        prior_paid_use(shop)
        assert self.validate(client).json()["discount"] == 10
