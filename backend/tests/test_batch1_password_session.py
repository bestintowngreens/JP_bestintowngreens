"""Batch 1 / Item 4 — seller change-password must not touch the backend's
privileged Supabase session.

supabase-py's create_client() has a mutable default `options` (and session
storage) shared by EVERY client in the process. Calling
sb.auth.sign_in_with_password() on one of them therefore swaps the
service-role identity for the seller's JWT — on that client and on every
client created afterwards. change-password used to do exactly that.

The last test here uses the REAL supabase-py client (only the network layer
is faked) to prove the service-role identity survives the request.
"""
import base64
import json
import time

import httpx
import pytest

from tests.conftest import bearer


def _b64(d):
    return base64.urlsafe_b64encode(json.dumps(d).encode()).rstrip(b"=").decode()


SERVICE_KEY = f"{_b64({'alg': 'HS256'})}.{_b64({'role': 'service_role'})}.sig"
SELLER_JWT = f"{_b64({'alg': 'HS256'})}.{_b64({'role': 'authenticated', 'sub': 'user-s'})}.sig"
SELLER_ROW = {"id": "seller-1", "user_id": "user-s", "email": "s@x.com", "status": "approved", "temp_password": "tmp"}
USER = {"id": "user-s", "aud": "authenticated", "email": "s@x.com", "app_metadata": {}, "user_metadata": {},
        "created_at": "2024-01-01T00:00:00Z"}
SESSION = {"access_token": SELLER_JWT, "refresh_token": "r", "token_type": "bearer", "expires_in": 3600,
           "expires_at": int(time.time()) + 3600, "user": USER}


# ------------------------------------------------------------- behavioural
@pytest.fixture
def pw_world(fake_db, monkeypatch):
    fake_db.tokens = {"tok-seller": "user-s"}
    fake_db.seed("sellers", dict(SELLER_ROW))
    return fake_db


def _rest_login(monkeypatch, ok: bool, user_id="user-s"):
    """Fake only the Supabase Auth REST endpoint that _password_login calls."""
    calls = []

    def fake_post(url, **kw):
        calls.append((url, kw.get("json")))
        if ok:
            return httpx.Response(200, json={**SESSION, "user": {**USER, "id": user_id}})
        return httpx.Response(400, json={"error": "invalid_grant"})

    import app.routers.auth as auth_router
    monkeypatch.setattr(auth_router.httpx, "post", fake_post)
    return calls


def change(client, old="old-pass", new="new-pass-123"):
    return client.post("/api/seller/change-password", headers=bearer("tok-seller"),
                       json={"old_password": old, "new_password": new})


def test_correct_old_password_succeeds(client, pw_world, monkeypatch):
    calls = _rest_login(monkeypatch, ok=True)
    r = change(client)
    assert r.status_code == 200 and r.json() == {"message": "Password changed successfully"}
    assert pw_world.password_updates == [("user-s", {"password": "new-pass-123"})]
    assert pw_world.one("sellers", id="seller-1")["temp_password"] is None
    assert calls and calls[0][0].endswith("/auth/v1/token?grant_type=password")
    assert calls[0][1] == {"email": "s@x.com", "password": "old-pass"}


def test_wrong_old_password_is_rejected_and_nothing_changes(client, pw_world, monkeypatch):
    _rest_login(monkeypatch, ok=False)
    r = change(client, old="wrong")
    assert r.status_code == 401 and r.json()["detail"] == "Old password is incorrect"
    assert pw_world.password_updates == []
    assert pw_world.one("sellers", id="seller-1")["temp_password"] == "tmp"


def test_credentials_of_a_different_account_are_rejected(client, pw_world, monkeypatch):
    _rest_login(monkeypatch, ok=True, user_id="someone-else")
    assert change(client).status_code == 401
    assert pw_world.password_updates == []


def test_auth_service_outage_is_not_reported_as_wrong_password(client, pw_world, monkeypatch):
    import app.routers.auth as auth_router

    def boom(*a, **k):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(auth_router.httpx, "post", boom)
    assert change(client).status_code == 503
    assert pw_world.password_updates == []


def test_the_sdk_sign_in_is_never_called(client, pw_world, monkeypatch):
    # FakeSupabase.auth.sign_in_with_password raises AssertionError if touched.
    _rest_login(monkeypatch, ok=True)
    assert change(client).status_code == 200


def test_no_sign_in_with_password_call_remains_in_the_backend():
    """Static guard: only comments/docstrings may mention it."""
    import ast
    from pathlib import Path
    offenders = []
    for f in (Path(__file__).resolve().parents[1] / "app").rglob("*.py"):
        tree = ast.parse(f.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute) and node.attr == "sign_in_with_password":
                offenders.append(f"{f.name}:{node.lineno}")
    assert offenders == []


# --------------------------------------------- real supabase-py, fake network
def test_privileged_session_remains_intact_after_password_change(monkeypatch):
    """Runs the endpoint with the REAL create_client() and asserts (a) every
    PostgREST call made during the request used the service-role key, and
    (b) a client created afterwards — i.e. the next request — still does."""
    from fastapi.testclient import TestClient
    from supabase import create_client
    from app.core.config import settings
    from app.main import app

    monkeypatch.setattr(settings, "SUPABASE_SERVICE_KEY", SERVICE_KEY)
    seen = []

    def handler(self, request):
        auth = request.headers.get("authorization", "")
        path = request.url.path
        seen.append((request.method, path, auth))
        if path.endswith("/auth/v1/token"):
            return httpx.Response(200, json=SESSION, request=request)
        if path.endswith("/auth/v1/user"):
            return httpx.Response(200, json=USER, request=request)
        if "/auth/v1/admin/users/" in path:
            return httpx.Response(200, json=USER, request=request)
        if path.startswith("/rest/v1/sellers") and request.method == "GET":
            return httpx.Response(200, json=SELLER_ROW, request=request)
        if path.startswith("/rest/v1/sellers"):
            return httpx.Response(200, json=[SELLER_ROW], request=request)
        return httpx.Response(404, json={}, request=request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", handler)

    r = TestClient(app).post("/api/seller/change-password", headers=bearer("tok"),
                             json={"old_password": "old-pass", "new_password": "new-pass-123"})
    assert r.status_code == 200, r.text

    rest_calls = [(m, p, a) for m, p, a in seen if p.startswith("/rest/v1/")]
    assert rest_calls, "expected the endpoint to touch PostgREST"
    for method, path, auth in rest_calls:
        assert auth == f"Bearer {SERVICE_KEY}", f"{method} {path} ran as {auth[:40]}..."
        assert SELLER_JWT not in auth

    # The next request builds a fresh client: it must not inherit a seller session.
    nxt = create_client(settings.SUPABASE_URL, SERVICE_KEY)
    assert nxt.postgrest.session.headers["authorization"] == f"Bearer {SERVICE_KEY}"
    assert nxt.auth.get_session() is None
