"""
Shared pytest fixtures for the JP's Best in Town backend test suite.

Design principle: these tests never touch real Supabase, Razorpay, Brevo,
or Upstash. Everything that talks to an external service is mocked at the
boundary (get_supabase, get_razorpay_client, send_*_email), so the suite
runs offline, deterministically, and without needing any real secrets.

Set fake-but-valid-shaped env vars BEFORE importing anything from `app`,
since app.core.config.Settings reads them at import time.
"""
import os
import sys
from pathlib import Path
from unittest.mock import MagicMock

# Make `app` importable when pytest is run from backend/
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.setdefault("SUPABASE_URL", "https://fake-project.supabase.co")
os.environ.setdefault("SUPABASE_SERVICE_KEY", "fake-service-key")
os.environ.setdefault("RAZORPAY_KEY_ID", "rzp_test_fake")
os.environ.setdefault("RAZORPAY_KEY_SECRET", "fake_razorpay_secret")
os.environ.setdefault("RAZORPAY_WEBHOOK_SECRET", "fake_webhook_secret")
os.environ.setdefault("STOCK_RELEASE_SECRET", "fake_release_secret")
os.environ.setdefault("BREVO_API_KEY", "fake_brevo_key")
os.environ.setdefault("BREVO_SENDER_EMAIL", "test@YOUR-DOMAIN.example")
os.environ.setdefault("ADMIN_NOTIFY_EMAIL", "admin@YOUR-DOMAIN.example")
# Fernet requires a real 44-char base64 key shape, so generate one rather
# than faking the string — an invalid key would crash crypto.py on import.
from cryptography.fernet import Fernet  # noqa: E402
os.environ.setdefault("TOKEN_ENCRYPTION_KEY", Fernet.generate_key().decode())
os.environ.setdefault("SELLER_FIELD_ENCRYPTION_KEY", Fernet.generate_key().decode())
# Deliberately NOT set: UPSTASH_REDIS_URL — tests should run against the
# in-memory rate-limit fallback, not a real Redis instance.

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402


@pytest.fixture
def mock_supabase(monkeypatch):
    """Patches get_supabase() everywhere it's imported so no test hits a
    real database. Returns the MagicMock so a test can configure
    `.table(...).select(...).execute.return_value = ...` per-call as needed.
    """
    fake_client = MagicMock()

    # Patch at every import site (Python caches `from x import y` bindings
    # per-module, so patching app.core.supabase_client.get_supabase alone
    # would NOT affect routers that already did `from ... import get_supabase`).
    import app.core.supabase_client as supabase_client_mod
    monkeypatch.setattr(supabase_client_mod, "get_supabase", lambda: fake_client)

    for mod_name in [
        "app.routers.orders",
        "app.routers.auth",
        "app.core.auth",
        "app.core.roles",
        "app.routers.seller",
        "app.routers.admin_sellers",
        "app.routers.admin",
        "app.routers.products",
        "app.routers.collections",
        "app.core.moderation",
    ]:
        mod = sys.modules.get(mod_name)
        if mod is not None and hasattr(mod, "get_supabase"):
            monkeypatch.setattr(mod, "get_supabase", lambda: fake_client)

    return fake_client


@pytest.fixture
def app_client(mock_supabase):
    """A TestClient for the real FastAPI app, with Supabase mocked out.
    Importing app.main here (not at module load) ensures conftest's env
    vars are set first.
    """
    from app.main import app
    return TestClient(app)


# --------------------------------------------------------------------------
# Batch 1 fixtures: a stateful fake Supabase (see tests/fakes.py)
# --------------------------------------------------------------------------
@pytest.fixture(autouse=True)
def _reset_rate_limiter():
    """The limiter's in-memory store is process-global; without this a test
    that hammers a limited endpoint would starve later tests."""
    from app.core.rate_limit import limiter
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture
def fake_db(monkeypatch):
    """FakeSupabase patched into every module that imported get_supabase.

    Seeds a minimal, always-present set of reference rows (two food
    categories and a collection) so tests that build a product payload — the
    product-creation and CSV-import suites in particular — have real ids to
    point category_id/collection_ids at without each test seeding its own.
    Exposed as plain attributes (db.category, db.other_category, db.collection)
    since that's how those tests already reference them; other suites that
    don't touch these tables are unaffected.
    """
    from tests.fakes import FakeSupabase
    import app.main  # noqa: F401  (make sure every router module is loaded)
    import app.core.supabase_client as supabase_client_mod

    db = FakeSupabase()
    monkeypatch.setattr(supabase_client_mod, "get_supabase", lambda: db)
    for name, mod in list(sys.modules.items()):
        if name.startswith("app.") and hasattr(mod, "get_supabase"):
            monkeypatch.setattr(mod, "get_supabase", lambda: db)

    import uuid

    def _row(**fields):
        row = {"id": str(uuid.uuid4()), **fields}
        return row

    db.category = _row(name="Vegetables", slug="vegetables", parent_id=None)
    db.other_category = _row(name="Fruits", slug="fruits", parent_id=None)
    db.collection = _row(name="New Arrivals", slug="new-arrivals")
    db.seed("categories", db.category, db.other_category)
    db.seed("collections", db.collection)

    return db


@pytest.fixture
def client(fake_db):
    from app.main import app
    return TestClient(app)


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}
