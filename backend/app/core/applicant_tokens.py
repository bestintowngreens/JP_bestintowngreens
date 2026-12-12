"""Short-lived upload tokens for seller applicants.

A seller applicant has no account yet (one is only created on approval),
so the KYC upload endpoint cannot use a normal login. Anyone who knew or
guessed a `seller_id` used to be able to push files into that
application. Instead POST /seller/register now returns a token that is:

  * bound to that one seller_id (HMAC covers the id),
  * time-limited (expiry is inside the signed payload),
  * single-purpose (domain-separated from any other HMAC in the app),
  * stateless — no DB column/migration is needed to issue or check it.

Format: v1.<expiry_unix>.<hex hmac-sha256>
"""
import hashlib
import hmac
import time
import uuid

from app.core.config import settings

_PURPOSE = b"jp-best-in-town:applicant-kyc-upload:v1"


def _secret() -> bytes:
    if settings.APPLICANT_TOKEN_SECRET:
        return settings.APPLICANT_TOKEN_SECRET.encode()
    # Derived, domain-separated key so the raw service key is never used
    # directly as an HMAC key for this purpose.
    return hmac.new(settings.SUPABASE_SERVICE_KEY.encode(), _PURPOSE, hashlib.sha256).digest()


def _sign(seller_id: str, expiry: int) -> str:
    msg = f"kyc-upload|{seller_id}|{expiry}".encode()
    return hmac.new(_secret(), msg, hashlib.sha256).hexdigest()


def canonical_seller_id(seller_id: str) -> str | None:
    """Canonical lowercase UUID string, or None if it isn't a UUID."""
    try:
        return str(uuid.UUID(str(seller_id)))
    except (ValueError, AttributeError, TypeError):
        return None


def issue_applicant_upload_token(seller_id: str, now: float | None = None) -> str:
    sid = canonical_seller_id(seller_id)
    if sid is None:
        raise ValueError("seller_id must be a UUID")
    expiry = int((now if now is not None else time.time()) + settings.APPLICANT_UPLOAD_TOKEN_TTL_SECONDS)
    return f"v1.{expiry}.{_sign(sid, expiry)}"


def verify_applicant_upload_token(token: str | None, seller_id: str, now: float | None = None) -> bool:
    sid = canonical_seller_id(seller_id)
    if not token or sid is None:
        return False
    parts = token.split(".")
    if len(parts) != 3 or parts[0] != "v1":
        return False
    try:
        expiry = int(parts[1])
    except ValueError:
        return False
    if expiry < (now if now is not None else time.time()):
        return False
    return hmac.compare_digest(_sign(sid, expiry), parts[2])
