"""Shared plumbing for the test_next_fix_*.py files.

Self-contained on purpose (same approach as test_security_fixes.py): builds its
own stateful fake DB from tests/fakes.py so these tests don't depend on any
shared `fake_db` fixture, and resets the rate limiter around every test.
"""
import sys

import pytest
from fastapi.testclient import TestClient

from tests.fakes import FakeQuery, FakeSupabase


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


class _OrderNumberQuery(FakeQuery):
    """The real DB fills orders.order_number with a trigger (migration 014)."""

    def execute(self):
        if self.table == "orders" and self.op == "insert" and isinstance(self.payload, dict):
            self.payload = {**self.payload, "order_number": "PRZN-TEST-1"}
        return super().execute()


class Db(FakeSupabase):
    def table(self, name):
        return _OrderNumberQuery(self, name)


def install_db(monkeypatch) -> Db:
    import app.main  # noqa: F401  (imports every router module)
    import app.core.supabase_client as supabase_client_mod

    database = Db()
    monkeypatch.setattr(supabase_client_mod, "get_supabase", lambda: database)
    for name, mod in list(sys.modules.items()):
        if name.startswith("app.") and mod is not None and hasattr(mod, "get_supabase"):
            monkeypatch.setattr(mod, "get_supabase", lambda: database)
    database.tokens = {"tok-alice": "alice", "tok-mallory": "mallory", "tok-seller1": "user-s1"}
    return database


@pytest.fixture(autouse=True)
def _fresh_rate_limiter():
    from app.core.rate_limit import limiter

    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture
def db(monkeypatch):
    return install_db(monkeypatch)


@pytest.fixture
def client(db):
    from app.main import app

    return TestClient(app)
