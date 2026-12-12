"""Next fix / OTP: verification and consumption are atomic and single-use.

The atomicity itself lives in Postgres (consume_pending_login, migration 027)
and is proven against a real database in test_sql_atomicity_postgres.py. What
these tests pin down is the API side of the contract, using an in-process
stand-in for that function:

  * /auth/verify-otp makes exactly one call, to the atomic function, and never
    reads/updates/deletes pending_logins itself (the old non-atomic path);
  * each outcome maps to the right HTTP status and message;
  * session tokens are released only for status "ok", never on any error,
    malformed input, or an unexpected/failed database response;
  * a code cannot be replayed.
"""
import re

import pytest

from app.core.crypto import encrypt_token
from tests._next_fix_support import _fresh_rate_limiter, client, db  # noqa: F401  (fixtures)

MAX = 5
GOOD = "482913"


def h(code):
    from app.routers.auth import _hash
    return _hash(code)


LOGIN_ID = "11111111-1111-4111-8111-111111111111"


def seed_login(db, code=GOOD, attempts=0, expires="2099-01-01T00:00:00+00:00", login_type="customer", user_id="user-1"):
    db.seed("pending_logins", {
        "id": LOGIN_ID, "user_id": user_id,
        "encrypted_access_token": encrypt_token("ACCESS"), "encrypted_refresh_token": encrypt_token("REFRESH"),
        "otp_code_hash": h(code), "attempt_count": attempts, "expires_at": expires, "login_type": login_type,
    })


def install_consume(db):
    """In-process twin of public.consume_pending_login (migration 027)."""
    from datetime import datetime, timezone

    def handler(p):
        rows = db.tables.get("pending_logins", [])
        row = next((r for r in rows if r["id"] == p["p_login_id"]), None)
        if row is None:
            return {"status": "missing"}
        drop = lambda: rows.remove(row)  # noqa: E731
        if datetime.fromisoformat(row["expires_at"]) < datetime.now(timezone.utc):
            drop(); return {"status": "expired"}
        if row["attempt_count"] >= p["p_max_attempts"]:
            drop(); return {"status": "locked"}
        if row["otp_code_hash"] != p["p_otp_hash"]:
            row["attempt_count"] += 1
            return {"status": "wrong", "remaining": max(p["p_max_attempts"] - row["attempt_count"], 0)}
        drop()
        return {"status": "ok", "user_id": row["user_id"],
                "encrypted_access_token": row["encrypted_access_token"],
                "encrypted_refresh_token": row["encrypted_refresh_token"],
                "login_type": row.get("login_type") or "customer"}

    db.rpc_handlers["consume_pending_login"] = handler


@pytest.fixture
def otp(db):
    install_consume(db)
    return db


def verify(client, code=GOOD, login_id=LOGIN_ID):
    return client.post("/api/auth/verify-otp", json={"login_id": login_id, "otp_code": code})


class TestSingleUse:
    def test_correct_code_returns_the_held_session_once(self, client, otp):
        seed_login(otp)
        r = verify(client)
        assert r.status_code == 200
        assert r.json() == {"access_token": "ACCESS", "refresh_token": "REFRESH"}
        assert otp.rows("pending_logins") == []

    def test_the_same_code_cannot_be_replayed(self, client, otp):
        seed_login(otp)
        assert verify(client).status_code == 200
        second = verify(client)
        assert second.status_code == 400
        assert "access_token" not in second.text

    def test_only_one_of_two_sequential_uses_receives_tokens(self, client, otp):
        seed_login(otp)
        codes = [verify(client).status_code for _ in range(3)]
        assert codes == [200, 400, 400]


class TestUsesTheAtomicFunctionOnly:
    def test_exactly_one_rpc_and_no_direct_pending_logins_access(self, client, otp):
        seed_login(otp)
        verify(client)
        assert [c[0] for c in otp.rpc_calls] == ["consume_pending_login"]
        touched = [e for e in otp.log if e[0] == "pending_logins"]
        assert touched == [], f"verify-otp must not touch pending_logins directly: {touched}"

    def test_rpc_receives_hash_and_limit_never_the_plain_code(self, client, otp):
        seed_login(otp)
        verify(client)
        (_, params), = otp.rpc_calls
        assert params == {"p_login_id": LOGIN_ID, "p_otp_hash": h(GOOD), "p_max_attempts": MAX}
        assert GOOD not in str(params)


class TestOutcomes:
    def test_wrong_code_reports_remaining_attempts_and_counts_them(self, client, otp):
        seed_login(otp)
        r = verify(client, code="000000")
        assert r.status_code == 401 and "4 attempt(s) remaining" in r.json()["detail"]
        assert otp.one("pending_logins", id=LOGIN_ID)["attempt_count"] == 1

    def test_five_wrong_guesses_then_even_the_right_code_is_locked_out(self, client, otp):
        seed_login(otp)
        for i in range(MAX):
            assert verify(client, code=f"00000{i}").status_code == 401
        locked = verify(client, code=GOOD)
        assert locked.status_code == 429 and "access_token" not in locked.text
        assert verify(client, code=GOOD).status_code == 400  # row is gone

    def test_expired_code(self, client, otp):
        seed_login(otp, expires="2000-01-01T00:00:00+00:00")
        r = verify(client)
        assert r.status_code == 400 and "expired" in r.json()["detail"]
        assert "access_token" not in r.text

    def test_unknown_login_id(self, client, otp):
        r = verify(client, login_id="22222222-2222-4222-8222-222222222222")
        assert r.status_code == 400 and "access_token" not in r.text


class TestFailsClosed:
    @pytest.mark.parametrize("bad", ["not-a-uuid", "", "1; drop table pending_logins", "../../etc/passwd"])
    def test_malformed_login_id_is_rejected_before_any_database_call(self, client, otp, bad):
        r = verify(client, login_id=bad)
        assert r.status_code == 400
        assert otp.rpc_calls == []

    def test_database_error_never_releases_tokens(self, client, otp):
        seed_login(otp)
        otp.rpc_handlers["consume_pending_login"] = lambda p: (_ for _ in ()).throw(Exception("function does not exist"))
        r = verify(client)
        assert r.status_code == 500
        # Internals (migration names, SQL, exception text) must never reach the client.
        assert "027_atomic_otp_consume" not in r.json()["detail"]
        assert "Could not verify the code" in r.json()["detail"]
        assert "ACCESS" not in r.text

    @pytest.mark.parametrize("weird", [None, {}, {"status": "surprise"}, {"status": "ok-ish"}, "ok", []])
    def test_unexpected_response_never_releases_tokens(self, client, otp, weird):
        seed_login(otp)
        otp.rpc_handlers["consume_pending_login"] = lambda p, w=weird: w
        r = verify(client)
        assert r.status_code >= 400
        assert "ACCESS" not in r.text and "access_token" not in r.text


class TestLoginTypes:
    def test_customer_login_sets_trusted_device_cookie(self, client, otp):
        seed_login(otp)
        r = verify(client)
        assert r.status_code == 200
        assert "httponly" in r.headers["set-cookie"].lower()
        assert len(otp.rows("trusted_devices")) == 1

    def test_admin_login_gets_no_trusted_device_and_no_cookie(self, client, otp):
        seed_login(otp, login_type="admin", user_id="admin-1")
        otp.seed("admin_users", {"id": "admin-1"})
        r = verify(client)
        assert r.status_code == 200 and "set-cookie" not in r.headers
        assert otp.rows("trusted_devices") == []

    def test_admin_revoked_between_password_and_otp_is_refused(self, client, otp):
        seed_login(otp, login_type="admin", user_id="admin-1")   # no admin_users row any more
        r = verify(client)
        assert r.status_code == 403 and "access_token" not in r.text
        assert otp.rows("pending_logins") == []                  # code is spent either way


class TestOtpGeneration:
    def test_code_is_six_digits_from_secrets_and_only_its_hash_is_stored(self, db, monkeypatch):
        import app.routers.auth as auth
        sent = {}
        monkeypatch.setattr(auth, "send_otp_email", lambda email, code: sent.update(code=code))
        login_id = auth._hold_session_and_send_otp(db, "user-1", "a@b.co", "acc", "ref", login_type="customer")
        assert re.fullmatch(r"\d{6}", sent["code"])
        row = db.one("pending_logins", id=login_id)
        assert row["otp_code_hash"] == h(sent["code"]) and sent["code"] not in str(row)

    def test_module_no_longer_uses_the_random_module(self):
        import app.routers.auth as auth
        assert not hasattr(auth, "random")
        src = open(auth.__file__).read()
        assert "random.randint" not in src and "secrets.randbelow" in src
