"""SMS delivery via 2Factor.in, used for two distinct purposes that must
stay conceptually separate:

1. OTP delivery for Supabase's phone signin/signup (send_sms_otp) — Supabase
   Auth generates, stores, and verifies the code itself; 2Factor's job here
   is purely to deliver a code that already exists, via their "send OTP
   with your own OTP" mode. 2Factor never generates or verifies anything
   in this path, so there's exactly one source of truth for the code.

2. Order-lifecycle updates (send_transactional_sms) — ordinary transactional
   SMS (order placed / shipped / delivered), nothing to do with auth at all.

Both require a DLT-registered template in your 2Factor account (TRAI
requirement for any transactional/OTP SMS to Indian numbers) — the template
text must match what you registered with your telecom operator exactly, or
2Factor will reject the send.
"""
import base64
import hashlib
import hmac

import httpx

from app.core.config import settings

TWO_FACTOR_BASE = "https://2factor.in/API/V1"


def normalize_indian_phone(raw: str) -> str:
    """2Factor's OTP endpoint expects a bare number (no '+', no spaces) —
    strip everything down to digits and drop a leading '91' country code
    or a leading '0'. This is ONLY for talking to 2Factor; Supabase itself
    wants full E.164 (+91XXXXXXXXXX) — keep the two formats straight,
    don't reuse this for what you send to supabase-js.
    """
    digits = "".join(c for c in raw if c.isdigit())
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    return digits.lstrip("0")


def send_sms_otp(phone_e164_or_bare: str, otp: str) -> None:
    """Delivers an OTP that Supabase already generated. Called only from
    the /api/auth/sms-hook endpoint, which Supabase invokes server-to-server
    — never call this directly from a user-facing route.
    """
    if not settings.TWO_FACTOR_API_KEY or not settings.TWO_FACTOR_OTP_TEMPLATE:
        raise RuntimeError("2Factor is not configured (missing TWO_FACTOR_API_KEY or TWO_FACTOR_OTP_TEMPLATE)")

    phone = normalize_indian_phone(phone_e164_or_bare)
    url = f"{TWO_FACTOR_BASE}/{settings.TWO_FACTOR_API_KEY}/SMS/{phone}/{otp}/{settings.TWO_FACTOR_OTP_TEMPLATE}"

    resp = httpx.get(url, timeout=10)
    try:
        data = resp.json()
    except Exception:
        data = {}

    if resp.status_code >= 400 or data.get("Status") != "Success":
        raise RuntimeError(f"2Factor SMS send failed: {resp.status_code} {resp.text}")


def send_transactional_sms(phone_e164_or_bare: str, template_vars: dict) -> None:
    """Order-lifecycle SMS (placed / shipped / delivered) — unrelated to
    the OTP path above. `template_vars` keys must match the variable names
    2Factor's dashboard shows for TWO_FACTOR_TRANSACTIONAL_TEMPLATE exactly.
    Always call this wrapped in try/except at the call site — a failed SMS
    should never block checkout or an admin action, same rule the existing
    email senders in notifications.py already follow.
    """
    if not settings.TWO_FACTOR_API_KEY or not settings.TWO_FACTOR_TRANSACTIONAL_TEMPLATE:
        raise RuntimeError("2Factor is not configured for transactional SMS")

    phone = normalize_indian_phone(phone_e164_or_bare)
    resp = httpx.post(
        f"{TWO_FACTOR_BASE}/{settings.TWO_FACTOR_API_KEY}/ADDON_SERVICES/SEND/TSMS",
        data={
            "From": settings.TWO_FACTOR_SENDER_ID,
            "To": phone,
            "TemplateName": settings.TWO_FACTOR_TRANSACTIONAL_TEMPLATE,
            **template_vars,
        },
        timeout=10,
    )
    if resp.status_code >= 400:
        raise RuntimeError(f"2Factor transactional SMS failed: {resp.status_code} {resp.text}")


def verify_supabase_webhook(secret: str, webhook_id: str, webhook_timestamp: str, signature_header: str, body: bytes) -> bool:
    """Standard Webhooks signature check — the scheme Supabase Auth Hooks
    use (same as Svix). Hand-rolled rather than adding the `svix` package
    for one function.

    `secret` is the whole string Supabase shows you once, shaped like
    'v1,whsec_xxxxxxxx'. `signature_header` may contain multiple
    space-separated 'v1,<sig>' candidates (e.g. during secret rotation) —
    a match against any one of them is valid.
    """
    if not secret or not webhook_id or not webhook_timestamp or not signature_header:
        return False

    raw_secret = secret.split(",", 1)[1] if secret.startswith("v1,") else secret
    raw_secret = raw_secret.removeprefix("whsec_")
    try:
        key = base64.b64decode(raw_secret)
    except Exception:
        return False

    signed_content = f"{webhook_id}.{webhook_timestamp}.{body.decode()}"
    expected = base64.b64encode(hmac.new(key, signed_content.encode(), hashlib.sha256).digest()).decode()

    for candidate_part in signature_header.split():
        candidate = candidate_part.split(",", 1)[-1]
        if hmac.compare_digest(candidate, expected):
            return True
    return False
