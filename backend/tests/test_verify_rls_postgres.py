"""F-6: supabase/verify_no_public_policies.sql (run via scripts/verify_rls.py).

Runs against a REAL scratch Postgres that has just been set up with the README's
fresh-database order. Skipped unless JP's Best in Town_TEST_DATABASE_URL is set (same
requirement as test_sql_atomicity_postgres.py). Every test that breaks the
database puts it back, so the suite can run repeatedly. Never point this at
production: it creates and drops policies.
"""
import importlib.util
import os
from pathlib import Path

import pytest

DSN = os.environ.get("JP's Best in Town_TEST_DATABASE_URL")
psycopg2 = pytest.importorskip("psycopg2")
pytestmark = pytest.mark.skipif(not DSN, reason="JP's Best in Town_TEST_DATABASE_URL not set")

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("verify_rls", ROOT / "backend" / "scripts" / "verify_rls.py")
verify_rls = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(verify_rls)


@pytest.fixture
def conn():
    c = psycopg2.connect(DSN)
    c.autocommit = True
    yield c
    c.close()


def ddl(conn, *statements):
    with conn.cursor() as cur:
        for s in statements:
            cur.execute(s)


@pytest.fixture
def open_policy(conn):
    """Creates a policy for the test and always removes it afterwards."""
    made = []

    def make(table, clause, cmd="select", roles="public"):
        name = f"zz_test_open_{len(made)}"
        ddl(conn, f'create policy {name} on public.{table} for {cmd} to {roles} {clause}')
        made.append((name, table))
        return name

    yield make
    for name, table in made:
        ddl(conn, f"drop policy if exists {name} on public.{table}")


def check():
    return verify_rls.run(DSN)


def test_a_correctly_built_database_passes():
    passed, message = check()
    assert passed, message
    assert "OK" in message


@pytest.mark.parametrize("table", ["coupons", "products"])
@pytest.mark.parametrize("roles", ["public", "anon", "authenticated"])
def test_an_always_true_read_policy_is_caught(open_policy, table, roles):
    open_policy(table, "using (true)", roles=roles)
    passed, message = check()
    assert not passed and f"public.{table}" in message and "always true" in message


@pytest.mark.parametrize("clause", ["using (true)", "using ((true))", "using ( 1 = 1 )", "using (TRUE)"])
def test_spelling_variants_of_true_are_caught(open_policy, clause):
    open_policy("coupons", clause)
    assert not check()[0]


@pytest.mark.parametrize("cmd, clause", [
    ("insert", "with check (true)"),
    ("update", "using (true)"),
    ("delete", "using (true)"),
    ("all", "using (true) with check (true)"),
])
def test_open_write_policies_are_caught_too(open_policy, cmd, clause):
    open_policy("products", clause, cmd=cmd)
    assert not check()[0]


def test_regression_rerunning_rls_catalog_readonly_sql_is_caught(conn):
    """The real-world way this comes back: applying supabase/rls_catalog_readonly.sql
    (which creates 'Public read products' / 'Public read coupons' USING (true))
    to a database that was built correctly."""
    sql = (ROOT / "supabase" / "rls_catalog_readonly.sql").read_text()
    statements = [s.strip() for s in "\n".join(l for l in sql.splitlines() if not l.strip().startswith("--")).split(";") if s.strip()]
    try:
        for s in statements:
            try:
                ddl(conn, s)
            except psycopg2.Error:
                pass    # the file errors part-way on a fresh database, exactly as the README warns
        passed, message = check()
        assert not passed
        assert "public.coupons" in message and "public.products" in message
    finally:
        ddl(conn, 'drop policy if exists "Public read coupons" on public.coupons',
                  'drop policy if exists "Public read products" on public.products')
    assert check()[0]


def test_a_service_role_only_policy_is_not_flagged(open_policy):
    open_policy("coupons", "using (true)", roles="service_role")
    assert check()[0]


def test_a_real_filter_is_not_flagged(open_policy):
    open_policy("products", "using (is_active)", roles="public")
    assert check()[0]


def test_the_intentionally_public_catalog_policies_are_not_flagged():
    # categories / product_images / ... legitimately have `using (true)` read policies.
    with psycopg2.connect(DSN) as c, c.cursor() as cur:
        cur.execute("select count(*) from pg_policies where tablename = 'categories' and qual = 'true'")
        assert cur.fetchone()[0] >= 1
    assert check()[0]


@pytest.mark.parametrize("table", ["coupons", "products", "product_images"])
def test_row_level_security_switched_off_is_caught(conn, table):
    ddl(conn, f"alter table public.{table} disable row level security")
    try:
        passed, message = check()
        assert not passed and f"public.{table} has row-level security OFF" in message
    finally:
        ddl(conn, f"alter table public.{table} enable row level security")
    assert check()[0]


def test_runner_exit_codes(capsys):
    assert verify_rls.main(["verify_rls.py", DSN]) == 0
    assert verify_rls.main(["verify_rls.py", "postgresql://nobody@127.0.0.1:1/none"]) == 2
    assert verify_rls.main(["verify_rls.py"]) in (0, 2)   # 2 unless JP's Best in Town_DATABASE_URL happens to be set
