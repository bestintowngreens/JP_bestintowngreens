import hashlib
import logging
import secrets
import uuid
import httpx
from datetime import datetime, timezone, timedelta
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from app.core.supabase_client import get_supabase
from app.core.config import settings
from app.core.crypto import encrypt_token, decrypt_token
from app.core.notifications import send_otp_email
from app.core.rate_limit import limiter
from app.core.sms import send_sms_otp, verify_supabase_webhook

router = APIRouter()
logger = logging.getLogger("jp_best_in_town.auth")

OTP_VALID_MINUTES = 10
MAX_OTP_ATTEMPTS = 5


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _email_has_account(email: str) -> bool:
    """Whether Supabase Auth already has an account for this email, so /login can
    tell "no account - go sign up" apart from "wrong password". Fails safe: any
    error returns True, so a real account is never told to sign up again."""
    return _auth_identity_exists(email=email)


def _device_cookie_name() -> str:
    return settings.TRUSTED_DEVICE_COOKIE_NAME


def _normalize_phone(raw: str) -> str:
    """Mirrors Login.tsx's toE164() AND supabase/022_contact_uniqueness_guard.sql's
    normalize_phone() — all three must agree, or the same number could be
    treated as "new" by one layer and "already claimed" by another.
    """
    digits = "".join(ch for ch in raw if ch.isdigit())
    if len(digits) == 10:
        return f"+91{digits}"
    if len(digits) == 12 and digits.startswith("91"):
        return f"+{digits}"
    return f"+{digits}"


def _is_admin(sb, user_id: str) -> bool:
    row = sb.table("admin_users").select("id").eq("id", user_id).maybe_single().execute()
    # maybe_single().execute() returns None (not an empty response) when zero
    # rows match, so a non-admin must be handled here rather than crash on
    # .data - the crash turned "not an admin" into a 500 instead of a 403.
    return bool(row and row.data)


def _password_login(email: str, password: str, *, enumerate_account: bool) -> tuple[str, str, str]:
    """Shared password check for both /login and /admin-login — see the
    long-standing comment this used to carry inline in login() below for
    why this hits Supabase's Auth REST endpoint directly instead of the
    supabase-py SDK's sign_in_with_password() (a mutable-default-argument
    bug shares session storage across every create_client() call,
    silently downgrading `sb`'s service_role identity).

    enumerate_account controls whether a failed login distinguishes "no
    account" (404) from "wrong password" (401). /login uses True — this
    was deliberately reversed from the old generic-error behavior on
    request, since new users mistyping their email into sign-in with no
    account had no way to know they needed to sign up. /admin-login uses
    False: admin accounts are few and high-value, and there is no
    equivalent "just sign up instead" UX reason to tell an attacker
    whether a given email is an admin at all — a single generic message
    covers both cases there.
    """
    try:
        auth_resp = httpx.post(
            f"{settings.SUPABASE_URL}/auth/v1/token?grant_type=password",
            headers={"apikey": settings.SUPABASE_SERVICE_KEY, "Content-Type": "application/json"},
            json={"email": email, "password": password},
            timeout=10,
        )
    except Exception:
        raise HTTPException(503, "Could not reach the authentication service. Please try again.")

    if auth_resp.status_code != 200:
        if enumerate_account:
            if _email_has_account(email):
                raise HTTPException(401, "Incorrect password. Please try again or reset your password.")
            raise HTTPException(404, "No account found with this email. Please sign up first.")
        raise HTTPException(401, "Incorrect email or password.")

    auth_data = auth_resp.json()
    user_id = auth_data.get("user", {}).get("id")
    access_token = auth_data.get("access_token")
    refresh_token = auth_data.get("refresh_token")

    if not user_id or not access_token or not refresh_token:
        if enumerate_account:
            raise HTTPException(401, "Incorrect password. Please try again or reset your password.")
        raise HTTPException(401, "Incorrect email or password.")

    return user_id, access_token, refresh_token


class LoginIn(BaseModel):
    email: str
    password: str


class VerifyOtpIn(BaseModel):
    login_id: str
    otp_code: str


class CheckContactIn(BaseModel):
    type: str  # "phone" | "email"
    value: str


@router.post("/login")
@limiter.limit("10/minute")
def login(payload: LoginIn, request: Request, response: Response):
    """Step 1 of login.

    NOTE on the account-existence check below: this used to fail with one
    generic "Incorrect email or password" for both a wrong password AND
    an email with no account at all, specifically to avoid becoming an
    enumeration oracle (see git history). That trade-off was deliberately
    reversed on request — new users typing their email into the sign-in
    form by mistake were getting stuck with no indication they needed to
    sign up first. Login now tells the two cases apart. This does mean
    anyone can probe an email here and learn whether it's registered;
    revisit this if that ever becomes a bigger concern than the UX cost
    was.

    If the password is correct AND this browser already carries a valid,
    unexpired trusted-device cookie for this same user, the session is
    returned immediately — no OTP needed, this is the "remembered device"
    fast path. Otherwise, the session is held server-side (encrypted) and
    an OTP is emailed; the frontend must call /verify-otp to actually
    receive usable tokens.
    """
    sb = get_supabase()
    user_id, access_token, refresh_token = _password_login(payload.email, payload.password, enumerate_account=True)

    # Check for an existing trusted-device cookie
    raw_device_token = request.cookies.get(_device_cookie_name())
    if raw_device_token:
        try:
            device = (
                sb.table("trusted_devices")
                .select("id, user_id, expires_at")
                .eq("device_token_hash", _hash(raw_device_token))
                .maybe_single()
                .execute()
            )
        except Exception:
            # Most likely cause: the 004_otp_trusted_devices.sql migration
            # hasn't been run yet, so this table doesn't exist. Surfacing
            # this clearly rather than letting it crash as an unqualified
            # 500 — check this message in Vercel's logs if login is failing.
            logger.exception("trusted_devices lookup failed")
            raise HTTPException(500, "Could not complete sign-in. Please try again.")

        if (
            device.data
            and device.data["user_id"] == user_id
            and datetime.fromisoformat(device.data["expires_at"].replace("Z", "+00:00")) > datetime.now(timezone.utc)
        ):
            # Trusted device, valid session — sliding-window refresh of
            # the trust period so an actively-used device stays trusted
            # rather than expiring mid-use.
            new_expiry = (datetime.now(timezone.utc) + timedelta(days=settings.TRUSTED_DEVICE_DAYS)).isoformat()
            sb.table("trusted_devices").update(
                {"last_used_at": datetime.now(timezone.utc).isoformat(), "expires_at": new_expiry}
            ).eq("id", device.data["id"]).execute()

            return {"otp_required": False, "access_token": access_token, "refresh_token": refresh_token}

    # Not a trusted device — hold the session, send an OTP.
    login_id = _hold_session_and_send_otp(sb, user_id, payload.email, access_token, refresh_token, login_type="customer")
    return {"otp_required": True, "login_id": login_id}


@router.post("/admin-login")
@limiter.limit("5/minute")
def admin_login(payload: LoginIn, request: Request):
    """Admin equivalent of /login — same password-check + OTP-hold
    machinery, with two deliberate differences from the customer flow:

    1. No enumeration: a wrong password and a non-admin/non-existent
       email both return the identical generic 401 below. Customer
       /login intentionally tells those cases apart (see its docstring);
       admin accounts are few enough, and high-value enough, that we
       don't want to hand out "this email is/isn't an admin" for free.
    2. No trusted-device fast path, ever. Every admin login — even from
       a browser that would sail through as a trusted device on the
       customer side — always requires a fresh OTP. See
       021_admin_login_hardening.sql for why.

    A tighter 5/minute rate limit than customer login's 10/minute,
    since this endpoint is a more attractive brute-force target and has
    a much smaller legitimate user base to rate-limit against.
    """
    sb = get_supabase()
    user_id, access_token, refresh_token = _password_login(payload.email, payload.password, enumerate_account=False)

    if not _is_admin(sb, user_id):
        # Same generic message as a wrong password — see enumeration
        # note above. Deliberately does NOT distinguish "correct
        # password but not an admin" from "wrong password", even though
        # we already know which one happened.
        raise HTTPException(401, "Incorrect email or password.")

    login_id = _hold_session_and_send_otp(sb, user_id, payload.email, access_token, refresh_token, login_type="admin")
    return {"otp_required": True, "login_id": login_id}


def _hold_session_and_send_otp(sb, user_id: str, email: str, access_token: str, refresh_token: str, *, login_type: str) -> str:
    """Shared by /login (untrusted-device branch) and /admin-login: mint
    an OTP, hold the already-valid session tokens encrypted in
    pending_logins until it's verified, and email the code. Raises
    HTTPException on any failure, same as before this was extracted.
    """
    # secrets, not random: the OTP is a credential, and random's Mersenne
    # Twister output is predictable once enough of it has been observed.
    otp_code = f"{secrets.randbelow(1_000_000):06d}"
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=OTP_VALID_MINUTES)).isoformat()

    try:
        encrypted_access = encrypt_token(access_token)
        encrypted_refresh = encrypt_token(refresh_token)
    except Exception:
        # Most likely cause: TOKEN_ENCRYPTION_KEY is missing, or was
        # pasted with extra whitespace/quotes and isn't a valid 44-char
        # Fernet key anymore.
        logger.exception("Token encryption failed - check TOKEN_ENCRYPTION_KEY")
        raise HTTPException(500, "Could not complete sign-in. Please try again.")

    try:
        pending = (
            sb.table("pending_logins")
            .insert(
                {
                    "user_id": user_id,
                    "encrypted_access_token": encrypted_access,
                    "encrypted_refresh_token": encrypted_refresh,
                    "otp_code_hash": _hash(otp_code),
                    "expires_at": expires_at,
                    "login_type": login_type,
                }
            )
            .execute()
        )
    except Exception:
        logger.exception("pending_logins insert failed")
        raise HTTPException(500, "Could not complete sign-in. Please try again.")

    try:
        send_otp_email(email, otp_code)
    except Exception as e:
        # If the email genuinely fails to send, the person has no way to
        # get the code — surface this rather than silently returning
        # otp_required with no way to ever complete it. Including the
        # real exception detail here (not just a generic message) so the
        # actual Brevo failure reason is visible immediately instead of
        # needing another round of log-digging.
        sb.table("pending_logins").delete().eq("id", pending.data[0]["id"]).execute()
        logger.exception("OTP email send failed")
        raise HTTPException(502, "Could not send the verification code. Please try again.")

    return pending.data[0]["id"]


@router.post("/check-contact")
@limiter.limit("20/minute")
def check_contact(payload: CheckContactIn, request: Request):
    """Pre-flight duplicate check, called by the frontend BEFORE starting
    a phone-OTP sign-in/signup (and usable the same way before an email
    signup) — see Login.tsx's handleSendPhoneOtp.

    Why this exists: Login.tsx's "Continue with phone" path calls
    Supabase's own signInWithOtp({ phone }), which transparently signs
    into an existing phone-identity OR silently creates a brand-new,
    completely disconnected auth.users row the first time a number is
    seen. Supabase itself already guarantees no two auth.users rows can
    share a phone — so that part can never literally collide. The real
    duplicate this catches is different: some OTHER account (typically
    an email/password account) may have already typed this exact phone
    number into ITS OWN profiles.phone field (see Account.tsx / the
    022_contact_uniqueness_guard.sql trigger). If that's the case, and
    we let signInWithOtp proceed anyway, the person ends up with a
    second, disconnected account that happens to carry a phone number
    another account already considers "theirs" — exactly the
    fragmentation this was asked to prevent.

    Returns one of:
      - {"conflict": false, "existing_identity": true}  — an auth.users
        row already owns this phone/email outright. Totally normal —
        this is just that account signing in. Frontend proceeds as-is.
      - {"conflict": false, "existing_identity": false} — brand new,
        nobody has this. Frontend proceeds as-is.
      - {"conflict": true}  — this value is already sitting on a
        DIFFERENT account's profile without being that account's actual
        auth phone/email. Frontend blocks and tells the person to sign
        in to their existing account instead of starting a new one.

    Rate-limited but intentionally public/unauthenticated (same
    enumeration trade-off already accepted by /login's
    _email_has_account — see its docstring): the alternative is silently
    creating fragmented duplicate accounts, which is worse for the
    person than a probing risk that already exists elsewhere in this API.
    """
    sb = get_supabase()
    kind = payload.type.strip().lower()
    value = payload.value.strip()
    if not value:
        return {"conflict": False, "existing_identity": False}

    if kind == "phone":
        norm = _normalize_phone(value)
        if _auth_identity_exists(phone=norm):
            return {"conflict": False, "existing_identity": True}
        # profile_phone_exists (022_contact_uniqueness_guard.sql) does the
        # normalize-and-compare in Postgres via the same index the
        # duplicate-guard trigger uses — no need to pull profile rows
        # over PostgREST just to check a yes/no.
        exists_elsewhere = sb.rpc("profile_phone_exists", {"p_phone": norm}).execute()
        return {"conflict": bool(exists_elsewhere.data), "existing_identity": False}

    if kind == "email":
        auth_owner = _auth_identity_exists(email=value)
        if auth_owner:
            return {"conflict": False, "existing_identity": True}
        profile_conflict = (
            sb.table("profiles")
            .select("id")
            .ilike("email", value)
            .limit(1)
            .execute()
        )
        return {"conflict": bool(profile_conflict.data), "existing_identity": False}

    raise HTTPException(400, "type must be 'phone' or 'email'")


def _auth_identity_exists(*, email: str | None = None, phone: str | None = None) -> bool:
    """Exact lookup via public.auth_identity_exists (037_auth_identity_exists.sql).

    This used to call GET /auth/v1/admin/users?email=...&phone=..., which ignores
    those parameters and returns the first page of every user, so it was always
    "True". Fails safe (True = "treat as an existing account") on any error,
    including the migration not having been run yet - the same behaviour as
    before, never a regression.
    """
    try:
        res = get_supabase().rpc("auth_identity_exists", {"p_email": email, "p_phone": phone}).execute()
        return bool(res.data)
    except Exception:
        logger.exception("auth_identity_exists lookup failed - assuming the account exists")
        return True


@router.post("/verify-otp")
@limiter.limit("15/minute")
def verify_otp(payload: VerifyOtpIn, request: Request, response: Response):
    """Step 2 — only reached for untrusted devices (customer flow) or
    ALWAYS (admin flow — see /admin-login). On success, this is the
    place that hands real session tokens to the browser, and — for
    customer logins only — marks the device as trusted going forward.
    """
    sb = get_supabase()

    # A malformed id can never match a row; answer exactly as for an unknown
    # one instead of letting Postgres reject the cast with a 500.
    try:
        login_id = str(uuid.UUID(payload.login_id))
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(400, "This login attempt has expired. Please sign in again.")

    # ATOMIC check-and-consume. The whole decision - expiry, attempt limit,
    # code comparison, counting a wrong guess, and deleting the row on
    # success - happens inside ONE database transaction that holds a row lock
    # (consume_pending_login, migration 027). It used to be a SELECT, a
    # comparison in Python, then a separate UPDATE/DELETE, so parallel
    # requests could all pass the checks before any of them wrote: one correct
    # code released the session tokens many times, and N parallel wrong
    # guesses were counted as a single attempt.
    try:
        result = sb.rpc(
            "consume_pending_login",
            {"p_login_id": login_id, "p_otp_hash": _hash(payload.otp_code), "p_max_attempts": MAX_OTP_ATTEMPTS},
        ).execute()
    except Exception:
        logger.exception("consume_pending_login failed")
        raise HTTPException(500, "Could not verify the code. Please sign in again.")

    outcome = result.data if result is not None and isinstance(result.data, dict) else {}
    status = outcome.get("status")

    if status == "missing":
        raise HTTPException(400, "This login attempt has expired. Please sign in again.")
    if status == "expired":
        raise HTTPException(400, "This code has expired. Please sign in again to get a new one.")
    if status == "locked":
        raise HTTPException(429, "Too many incorrect attempts. Please sign in again to get a new code.")
    if status == "wrong":
        raise HTTPException(401, f"Incorrect code. {outcome.get('remaining', 0)} attempt(s) remaining.")
    if status != "ok":
        # Unknown/empty response: fail closed, never release tokens.
        raise HTTPException(500, "Could not verify the code. Please sign in again.")

    # Correct code. The pending row was already deleted by the same
    # transaction that validated it, so this code can never be used again.
    access_token = decrypt_token(outcome["encrypted_access_token"])
    refresh_token = decrypt_token(outcome["encrypted_refresh_token"])
    user_id = outcome["user_id"]
    login_type = outcome.get("login_type") or "customer"

    if login_type == "admin":
        # Defense in depth: re-check admin_users right before releasing
        # tokens, not just at /admin-login time. Someone's admin access
        # could theoretically be revoked in the few minutes between
        # entering their password and entering the OTP — this makes sure
        # a revoked admin can't slip through on a code that was issued
        # while they still had access. No trusted_devices row and no
        # cookie is ever set here — see 021_admin_login_hardening.sql:
        # admin logins never get a "remembered device" fast path, so
        # every single admin sign-in goes through this OTP step again.
        if not _is_admin(sb, user_id):
            raise HTTPException(403, "Admin access has been revoked for this account.")
        return {"access_token": access_token, "refresh_token": refresh_token}

    # Customer flow only, from here down: mint a new trusted-device
    # token and set it as an httpOnly cookie so this browser skips OTP
    # next time.
    raw_device_token = secrets.token_urlsafe(32)
    device_expiry = (datetime.now(timezone.utc) + timedelta(days=settings.TRUSTED_DEVICE_DAYS)).isoformat()
    user_agent = request.headers.get("user-agent", "")[:200]

    sb.table("trusted_devices").insert(
        {
            "user_id": user_id,
            "device_token_hash": _hash(raw_device_token),
            "device_label": user_agent,
            "expires_at": device_expiry,
        }
    ).execute()

    # httpOnly: invisible to JavaScript, so an XSS injection can't read
    # or exfiltrate it — this is the actual "not stolen" guarantee.
    # Secure + SameSite=None: required for this cookie to survive a
    # cross-origin request at all, since the frontend and backend are on
    # different domains.
    response.set_cookie(
        key=_device_cookie_name(),
        value=raw_device_token,
        max_age=settings.TRUSTED_DEVICE_DAYS * 24 * 60 * 60,
        httponly=True,
        secure=True,
        samesite="none",
    )

    return {"access_token": access_token, "refresh_token": refresh_token}


@router.post("/sms-hook", include_in_schema=False)
async def sms_hook(request: Request):
    """Supabase Auth's 'Send SMS' hook. Supabase calls THIS endpoint,
    server-to-server, every time the frontend calls
    supabase.auth.signInWithOtp({ phone }) — for BOTH phone signin and
    phone signup, since Supabase auto-creates the auth.users row on first
    verification for a phone number it hasn't seen before. By the time
    this fires, Supabase has already generated and stored the OTP; our
    only job is to actually deliver it, via 2Factor. Supabase verifies
    the code itself later when the frontend calls verifyOtp — this
    endpoint never sees or handles verification, and never mints a
    session.

    Must be registered in Supabase Dashboard > Authentication > Hooks >
    Send SMS hook, pointed at this exact URL (e.g.
    https://your-backend.vercel.app/api/auth/sms-hook). The signing
    secret shown there ('v1,whsec_...') goes in SUPABASE_SMS_HOOK_SECRET.

    Deliberately NOT rate-limited like the other endpoints in this file —
    this isn't called by end users, it's called by Supabase itself, and
    is instead gated entirely by the webhook signature check below. If
    that check is ever bypassed (misconfigured secret), this becomes a
    free SMS-sending oracle, so treat SUPABASE_SMS_HOOK_SECRET with the
    same care as TOKEN_ENCRYPTION_KEY.
    """
    body = await request.body()

    if not settings.SUPABASE_SMS_HOOK_SECRET:
        raise HTTPException(503, "Phone sign-in isn't available yet. Please use email.")

    verified = verify_supabase_webhook(
        settings.SUPABASE_SMS_HOOK_SECRET,
        request.headers.get("webhook-id", ""),
        request.headers.get("webhook-timestamp", ""),
        request.headers.get("webhook-signature", ""),
        body,
    )
    if not verified:
        raise HTTPException(401, "Invalid webhook signature")

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(400, "Invalid JSON body")

    phone = (payload.get("user") or {}).get("phone")
    otp = (payload.get("sms") or {}).get("otp")

    if not phone or not otp:
        raise HTTPException(400, "Missing phone or otp in hook payload")

    try:
        send_sms_otp(phone, otp)
    except Exception:
        # Supabase's Send SMS hook contract: returning an error here tells
        # the CLIENT the send failed, instead of the frontend showing an
        # "enter your code" screen for a code that was never delivered.
        logger.exception("SMS OTP send failed")
        raise HTTPException(500, detail={"error": {"http_code": 500, "message": "SMS send failed"}})

    return {}