"""Concurrency tests for the SQL in migrations 027, 028, 029 and 030, run against a
REAL Postgres. The in-memory fakes used by the rest of the suite cannot prove
atomicity - they run one request at a time - so these fire many simultaneous
connections at the actual functions/constraints.

Skipped unless JP's Best in Town_TEST_DATABASE_URL points at a SCRATCH database that
already has supabase/schema.sql and migrations 004, 021, 027, 028, 029 and 030
applied. Never point it at production: it inserts and deletes rows.

    export JP's Best in Town_TEST_DATABASE_URL="postgresql://postgres@localhost:5432/scratch"
    pytest tests/test_sql_atomicity_postgres.py -v

Needs a role that may `set session_replication_role = replica` (a superuser),
which lets the tests seed minimal rows without building every parent table.
"""
import os
import threading
import uuid

import pytest

DSN = os.environ.get("JP's Best in Town_TEST_DATABASE_URL")
psycopg2 = pytest.importorskip("psycopg2")
pytestmark = pytest.mark.skipif(not DSN, reason="JP's Best in Town_TEST_DATABASE_URL not set")

MAX_ATTEMPTS = 5


def connect():
    conn = psycopg2.connect(DSN)
    conn.autocommit = True
    with conn.cursor() as cur:
        cur.execute("set session_replication_role = replica")  # skip FK checks when seeding
    return conn


@pytest.fixture
def conn():
    c = connect()
    yield c
    c.close()


def run_concurrently(n, fn):
    """Runs fn(i) on n threads released at the same instant. Returns results/exceptions."""
    barrier = threading.Barrier(n)
    out = [None] * n

    def worker(i):
        c = connect()
        try:
            barrier.wait()
            out[i] = fn(c, i)
        except Exception as e:  # noqa: BLE001 - the exception IS the result we assert on
            out[i] = e
        finally:
            c.close()

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(n)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    return out


# ------------------------------------------------------------------ 027: OTP
def new_login(conn, code_hash="good-hash", expires="now() + interval '10 minutes'", attempts=0):
    login_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    with conn.cursor() as cur:
        cur.execute(
            f"insert into pending_logins (id, user_id, encrypted_access_token, encrypted_refresh_token,"
            f" otp_code_hash, attempt_count, expires_at, login_type)"
            f" values (%s, %s, 'enc-a', 'enc-r', %s, %s, {expires}, 'customer')",
            (login_id, user_id, code_hash, attempts),
        )
    return login_id, user_id


def consume(c, login_id, code_hash):
    with c.cursor() as cur:
        cur.execute("select public.consume_pending_login(%s, %s, %s)", (login_id, code_hash, MAX_ATTEMPTS))
        return cur.fetchone()[0]


def rows_left(conn, login_id):
    with conn.cursor() as cur:
        cur.execute("select count(*) from pending_logins where id = %s", (login_id,))
        return cur.fetchone()[0]


class TestOtpConsumption:
    def test_correct_code_releases_tokens_once_even_under_parallel_requests(self, conn):
        login_id, user_id = new_login(conn)
        results = run_concurrently(25, lambda c, i: consume(c, login_id, "good-hash"))
        statuses = [r["status"] for r in results]
        assert statuses.count("ok") == 1, statuses          # exactly one caller gets the tokens
        assert statuses.count("missing") == 24, statuses     # everyone else finds it consumed
        ok = next(r for r in results if r["status"] == "ok")
        assert ok["user_id"] == user_id and ok["encrypted_access_token"] == "enc-a"
        assert rows_left(conn, login_id) == 0

    def test_code_cannot_be_reused_afterwards(self, conn):
        login_id, _ = new_login(conn)
        assert consume(conn, login_id, "good-hash")["status"] == "ok"
        assert consume(conn, login_id, "good-hash")["status"] == "missing"

    def test_parallel_wrong_guesses_are_each_counted_and_capped(self, conn):
        login_id, _ = new_login(conn)
        results = run_concurrently(40, lambda c, i: consume(c, login_id, f"bad-{i}"))
        statuses = [r["status"] for r in results]
        # Before the fix all 40 could read attempt_count=0 and each "cost" one attempt.
        assert statuses.count("wrong") == MAX_ATTEMPTS, statuses
        assert statuses.count("ok") == 0
        assert rows_left(conn, login_id) == 0                 # locked and deleted

    def test_correct_code_after_lockout_is_refused(self, conn):
        login_id, _ = new_login(conn)
        for i in range(MAX_ATTEMPTS):
            assert consume(conn, login_id, f"bad-{i}")["status"] == "wrong"
        assert consume(conn, login_id, "good-hash")["status"] == "locked"
        assert consume(conn, login_id, "good-hash")["status"] == "missing"

    def test_remaining_counts_down(self, conn):
        login_id, _ = new_login(conn)
        assert [consume(conn, login_id, "x")["remaining"] for _ in range(MAX_ATTEMPTS)] == [4, 3, 2, 1, 0]

    def test_wrong_then_right_still_works(self, conn):
        login_id, _ = new_login(conn)
        assert consume(conn, login_id, "nope")["status"] == "wrong"
        assert consume(conn, login_id, "good-hash")["status"] == "ok"

    def test_expired_code_is_refused_and_removed(self, conn):
        login_id, _ = new_login(conn, expires="now() - interval '1 second'")
        assert consume(conn, login_id, "good-hash")["status"] == "expired"
        assert rows_left(conn, login_id) == 0

    def test_unknown_login_id(self, conn):
        assert consume(conn, str(uuid.uuid4()), "good-hash")["status"] == "missing"

    def test_function_is_not_callable_by_anon_or_authenticated(self, conn):
        with conn.cursor() as cur:
            for role in ("anon", "authenticated"):
                cur.execute("select has_function_privilege(%s, 'public.consume_pending_login(uuid,text,int)', 'execute')", (role,))
                assert cur.fetchone()[0] is False, role


# ------------------------------------------------------------------ 028: coupons
def new_coupon(conn, limit=3, used=0, active=True, valid_until="null", per_customer=None):
    cid = str(uuid.uuid4())
    with conn.cursor() as cur:
        cur.execute(
            f"insert into coupons (id, code, discount_type, discount_value, usage_limit, times_used, is_active,"
            f" valid_until, per_customer_limit)"
            f" values (%s, %s, 'flat', 10, %s, %s, %s, {valid_until}, %s)",
            (cid, "T" + uuid.uuid4().hex[:10].upper(), limit, used, active, per_customer),
        )
    return cid


def new_order(conn, coupon_id, user=None):
    oid = str(uuid.uuid4())
    with conn.cursor() as cur:
        cur.execute(
            "insert into orders (id, coupon_id, user_id, subtotal, total) values (%s, %s, %s, 100, 90)",
            (oid, coupon_id, user),
        )
    return oid


def used(conn, coupon_id):
    with conn.cursor() as cur:
        cur.execute("select times_used from coupons where id = %s", (coupon_id,))
        return cur.fetchone()[0]


def call(c, fn, oid):
    with c.cursor() as cur:
        cur.execute(f"select public.{fn}(%s)", (oid,))


class TestCouponAtomicity:
    def test_usage_limit_holds_under_concurrent_checkouts(self, conn):
        coupon = new_coupon(conn, limit=3)
        orders = [new_order(conn, coupon) for _ in range(20)]
        results = run_concurrently(20, lambda c, i: call(c, "claim_order_coupon", orders[i]))
        failures = [r for r in results if isinstance(r, Exception)]
        assert len(failures) == 17                      # 20 tried, only 3 may hold the coupon
        assert all("COUPON_UNAVAILABLE" in str(f) for f in failures)
        assert used(conn, coupon) == 3                  # and none of the increments was lost

    def test_no_lost_updates_on_an_unlimited_coupon(self, conn):
        coupon = new_coupon(conn, limit=0)              # 0 = unlimited (existing semantics)
        orders = [new_order(conn, coupon) for _ in range(30)]
        results = run_concurrently(30, lambda c, i: call(c, "claim_order_coupon", orders[i]))
        assert not [r for r in results if isinstance(r, Exception)]
        assert used(conn, coupon) == 30                 # read-modify-write would have lost some

    def test_claiming_twice_for_the_same_order_counts_once(self, conn):
        coupon = new_coupon(conn, limit=5)
        oid = new_order(conn, coupon)
        run_concurrently(10, lambda c, i: call(c, "claim_order_coupon", oid))
        assert used(conn, coupon) == 1

    def test_release_is_idempotent_and_restores_the_slot(self, conn):
        coupon = new_coupon(conn, limit=1)
        first, second = new_order(conn, coupon), new_order(conn, coupon)
        call(conn, "claim_order_coupon", first)
        with pytest.raises(Exception, match="COUPON_UNAVAILABLE"):
            call(conn, "claim_order_coupon", second)
        run_concurrently(8, lambda c, i: call(c, "release_order_coupon", first))
        assert used(conn, coupon) == 0                  # released exactly once, never negative
        call(conn, "claim_order_coupon", second)        # the freed slot is usable again
        assert used(conn, coupon) == 1

    def test_releasing_an_order_that_never_claimed_does_nothing(self, conn):
        coupon = new_coupon(conn, limit=2, used=1)
        call(conn, "release_order_coupon", new_order(conn, coupon))
        assert used(conn, coupon) == 1

    def test_inactive_and_expired_coupons_cannot_be_claimed(self, conn):
        for coupon in (new_coupon(conn, active=False), new_coupon(conn, valid_until="now() - interval '1 day'")):
            with pytest.raises(Exception, match="COUPON_UNAVAILABLE"):
                call(conn, "claim_order_coupon", new_order(conn, coupon))
            assert used(conn, coupon) == 0

    def test_order_without_a_coupon_is_a_noop(self, conn):
        call(conn, "claim_order_coupon", new_order(conn, None))
        call(conn, "release_order_coupon", new_order(conn, None))
        call(conn, "confirm_order_coupon", new_order(conn, None))

    def test_confirm_counts_a_paid_order_that_never_claimed_even_past_the_limit(self, conn):
        coupon = new_coupon(conn, limit=1, used=1)      # already full
        call(conn, "confirm_order_coupon", new_order(conn, coupon))
        assert used(conn, coupon) == 2                  # money is captured; never refuse a paid order

    def test_confirm_after_claim_does_not_double_count(self, conn):
        coupon = new_coupon(conn, limit=5)
        oid = new_order(conn, coupon)
        call(conn, "claim_order_coupon", oid)
        run_concurrently(6, lambda c, i: call(c, "confirm_order_coupon", oid))
        assert used(conn, coupon) == 1

    def test_one_redemption_row_per_order(self, conn):
        coupon = new_coupon(conn)
        oid = new_order(conn, coupon)
        with conn.cursor() as cur:
            cur.execute("insert into coupon_redemptions (coupon_id, order_id) values (%s, %s)", (coupon, oid))
            with pytest.raises(psycopg2.errors.UniqueViolation):
                cur.execute("insert into coupon_redemptions (coupon_id, order_id) values (%s, %s)", (coupon, oid))

    def test_functions_are_not_callable_by_anon_or_authenticated(self, conn):
        with conn.cursor() as cur:
            for fn in ("claim_order_coupon", "release_order_coupon", "confirm_order_coupon"):
                for role in ("anon", "authenticated"):
                    cur.execute("select has_function_privilege(%s, %s, 'execute')", (role, f"public.{fn}(uuid)"))
                    assert cur.fetchone()[0] is False, (fn, role)


# ------------------------------------------- 030: per-customer coupon cap (F-3)
def claimed(conn, oid):
    with conn.cursor() as cur:
        cur.execute("select coupon_claimed from orders where id = %s", (oid,))
        return cur.fetchone()[0]


class TestPerCustomerCouponCap:
    def test_second_order_by_the_same_customer_is_refused_and_rolled_back(self, conn):
        coupon, alice = new_coupon(conn, limit=0, per_customer=1), str(uuid.uuid4())
        first, second = new_order(conn, coupon, alice), new_order(conn, coupon, alice)
        call(conn, "claim_order_coupon", first)
        with pytest.raises(Exception, match="COUPON_CUSTOMER_LIMIT"):
            call(conn, "claim_order_coupon", second)
        assert used(conn, coupon) == 1                  # the refused claim's increment was rolled back
        assert claimed(conn, first) is True and claimed(conn, second) is False

    def test_a_different_customer_is_unaffected(self, conn):
        coupon = new_coupon(conn, limit=0, per_customer=1)
        call(conn, "claim_order_coupon", new_order(conn, coupon, str(uuid.uuid4())))
        call(conn, "claim_order_coupon", new_order(conn, coupon, str(uuid.uuid4())))
        assert used(conn, coupon) == 2

    def test_cap_of_two_allows_exactly_two(self, conn):
        coupon, alice = new_coupon(conn, limit=0, per_customer=2), str(uuid.uuid4())
        orders = [new_order(conn, coupon, alice) for _ in range(3)]
        call(conn, "claim_order_coupon", orders[0])
        call(conn, "claim_order_coupon", orders[1])
        with pytest.raises(Exception, match="COUPON_CUSTOMER_LIMIT"):
            call(conn, "claim_order_coupon", orders[2])
        assert used(conn, coupon) == 2

    def test_cap_holds_when_one_customer_checks_out_many_orders_at_once(self, conn):
        """The stacking attack: several unpaid orders opened together, none paid yet."""
        coupon, alice = new_coupon(conn, limit=0, per_customer=1), str(uuid.uuid4())
        orders = [new_order(conn, coupon, alice) for _ in range(12)]
        results = run_concurrently(12, lambda c, i: call(c, "claim_order_coupon", orders[i]))
        failures = [r for r in results if isinstance(r, Exception)]
        assert len(failures) == 11 and all("COUPON_CUSTOMER_LIMIT" in str(f) for f in failures)
        assert used(conn, coupon) == 1
        assert sum(claimed(conn, o) for o in orders) == 1

    def test_concurrent_cap_of_three(self, conn):
        coupon, alice = new_coupon(conn, limit=0, per_customer=3), str(uuid.uuid4())
        orders = [new_order(conn, coupon, alice) for _ in range(10)]
        results = run_concurrently(10, lambda c, i: call(c, "claim_order_coupon", orders[i]))
        assert len([r for r in results if isinstance(r, Exception)]) == 7
        assert used(conn, coupon) == 3

    def test_many_customers_racing_each_get_exactly_their_cap(self, conn):
        coupon = new_coupon(conn, limit=0, per_customer=1)
        users = [str(uuid.uuid4()) for _ in range(5)]
        orders = [new_order(conn, coupon, users[i % 5]) for i in range(15)]      # 3 orders per customer
        results = run_concurrently(15, lambda c, i: call(c, "claim_order_coupon", orders[i]))
        assert len([r for r in results if isinstance(r, Exception)]) == 10
        assert used(conn, coupon) == 5

    def test_releasing_an_unpaid_order_frees_the_customers_use(self, conn):
        coupon, alice = new_coupon(conn, limit=0, per_customer=1), str(uuid.uuid4())
        first, second = new_order(conn, coupon, alice), new_order(conn, coupon, alice)
        call(conn, "claim_order_coupon", first)
        call(conn, "release_order_coupon", first)       # cancelled / reservation expired unpaid
        call(conn, "claim_order_coupon", second)
        assert used(conn, coupon) == 1

    def test_a_paid_redemption_that_predates_coupon_claimed_still_counts(self, conn):
        coupon, alice = new_coupon(conn, limit=0, per_customer=1), str(uuid.uuid4())
        old_paid = new_order(conn, coupon, alice)       # claimed=false: placed before migration 028
        with conn.cursor() as cur:
            cur.execute("insert into coupon_redemptions (coupon_id, order_id, user_id) values (%s, %s, %s)",
                        (coupon, old_paid, alice))
        with pytest.raises(Exception, match="COUPON_CUSTOMER_LIMIT"):
            call(conn, "claim_order_coupon", new_order(conn, coupon, alice))

    def test_an_order_that_is_both_claimed_and_redeemed_counts_once(self, conn):
        coupon, alice = new_coupon(conn, limit=0, per_customer=2), str(uuid.uuid4())
        paid = new_order(conn, coupon, alice)
        call(conn, "claim_order_coupon", paid)
        with conn.cursor() as cur:
            cur.execute("insert into coupon_redemptions (coupon_id, order_id, user_id) values (%s, %s, %s)",
                        (coupon, paid, alice))
        call(conn, "claim_order_coupon", new_order(conn, coupon, alice))            # 2nd use: allowed
        with pytest.raises(Exception, match="COUPON_CUSTOMER_LIMIT"):
            call(conn, "claim_order_coupon", new_order(conn, coupon, alice))        # 3rd: refused

    @pytest.mark.parametrize("cap", [None, 0])
    def test_no_cap_means_unlimited_per_customer(self, conn, cap):
        coupon, alice = new_coupon(conn, limit=0, per_customer=cap), str(uuid.uuid4())
        for _ in range(4):
            call(conn, "claim_order_coupon", new_order(conn, coupon, alice))
        assert used(conn, coupon) == 4

    def test_another_coupon_does_not_count_against_this_one(self, conn):
        alice = str(uuid.uuid4())
        other, this = new_coupon(conn, limit=0, per_customer=1), new_coupon(conn, limit=0, per_customer=1)
        call(conn, "claim_order_coupon", new_order(conn, other, alice))
        call(conn, "claim_order_coupon", new_order(conn, this, alice))
        assert used(conn, this) == 1

    def test_global_limit_is_still_enforced_and_reported_as_unavailable(self, conn):
        coupon = new_coupon(conn, limit=1, per_customer=1)
        call(conn, "claim_order_coupon", new_order(conn, coupon, str(uuid.uuid4())))
        with pytest.raises(Exception, match="COUPON_UNAVAILABLE"):
            call(conn, "claim_order_coupon", new_order(conn, coupon, str(uuid.uuid4())))

    def test_negative_cap_is_rejected_by_the_database(self, conn):
        with pytest.raises(psycopg2.errors.CheckViolation):
            new_coupon(conn, per_customer=-1)

    def test_claim_function_is_still_not_callable_by_anon_or_authenticated(self, conn):
        with conn.cursor() as cur:
            for role in ("anon", "authenticated"):
                cur.execute("select has_function_privilege(%s, 'public.claim_order_coupon(uuid)', 'execute')", (role,))
                assert cur.fetchone()[0] is False, role


# ------------------------------------------------------------------ 029: payouts
def insert_payout(c, item_id):
    with c.cursor() as cur:
        cur.execute(
            "insert into seller_payouts (seller_id, order_item_id, amount, commission_amount, net_amount)"
            " values (%s, %s, 100, 10, 90)",
            (str(uuid.uuid4()), item_id),
        )


class TestPayoutUniqueness:
    def test_second_payout_for_an_order_item_is_rejected(self, conn):
        item = str(uuid.uuid4())
        insert_payout(conn, item)
        with pytest.raises(psycopg2.errors.UniqueViolation):
            insert_payout(conn, item)

    def test_concurrent_payouts_for_one_item_create_exactly_one(self, conn):
        item = str(uuid.uuid4())
        results = run_concurrently(12, lambda c, i: insert_payout(c, item))
        assert sum(not isinstance(r, Exception) for r in results) == 1
        assert all("duplicate key" in str(r).lower() for r in results if isinstance(r, Exception))
        with conn.cursor() as cur:
            cur.execute("select count(*) from seller_payouts where order_item_id = %s", (item,))
            assert cur.fetchone()[0] == 1

    def test_different_items_and_null_item_ids_are_unaffected(self, conn):
        insert_payout(conn, str(uuid.uuid4()))
        insert_payout(conn, str(uuid.uuid4()))
        insert_payout(conn, None)
        insert_payout(conn, None)
