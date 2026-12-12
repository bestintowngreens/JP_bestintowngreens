"""Encrypts the seller fields that are as sensitive as a password or a
financial credential: bank account number, IFSC, PAN, and GST number.

Previously these were stored as plain `text` columns in `sellers` —
readable by anyone with database access (an exposed service-role key, a
misconfigured RLS policy, a leaked backup) with zero extra effort. Bank
account numbers and PAN are the kind of data covered by India's DPDP Act
2023 as sensitive personal data; there's no good reason not to encrypt
them at rest given the app already has a working Fernet setup for
session tokens (see app/core/crypto.py) — this reuses the same approach,
on a separate key so the two can be rotated independently if you want.

Design notes:
  - Fernet output is a base64 string, so no schema/column-type change is
    needed — encrypted values fit in the existing `text` columns as-is.
  - Values are encrypted on write (register_seller, update_seller_profile)
    and decrypted on read (get_my_seller_profile, and every admin_sellers
    endpoint that returns seller rows to an admin).
  - decrypt_seller_fields() is defensive about legacy plaintext: if a
    stored value fails to decrypt as Fernet (e.g. rows inserted before
    this file existed), it's returned as-is rather than raising, so
    existing sellers don't break the admin dashboard. Run a one-off
    migration script to encrypt any pre-existing plaintext rows — see
    scripts/encrypt_existing_seller_fields.py.
"""
from cryptography.fernet import Fernet, InvalidToken
from app.core.config import settings

SENSITIVE_SELLER_FIELDS = {
    "bank_account_number", "bank_ifsc", "pan_number", "gst_number",
    # SECURITY FIX: this was stored as plain text — worse than the fields
    # above, since it's a live login credential, not just sensitive PII.
    # Anyone with read access to this table between approval and the
    # seller's first password change (a leaked service-role key, an RLS
    # regression, a database backup) got a working password, not a hash.
    # decrypt_seller_fields/decrypt_seller_fields_many already run on
    # every code path that legitimately reads a seller row back (the
    # seller's own profile fetch, every admin_sellers endpoint), so
    # adding it here is transparent to existing callers.
    "temp_password",
}

_fernet: Fernet | None = None


def _get_fernet() -> Fernet:
    global _fernet
    if _fernet is None:
        key = settings.SELLER_FIELD_ENCRYPTION_KEY or settings.TOKEN_ENCRYPTION_KEY
        if not key:
            raise RuntimeError(
                "Neither SELLER_FIELD_ENCRYPTION_KEY nor TOKEN_ENCRYPTION_KEY is set. "
                "Generate one with: python3 -c \"from cryptography.fernet import Fernet; "
                "print(Fernet.generate_key().decode())\" and set it as a backend env var."
            )
        _fernet = Fernet(key.encode())
    return _fernet


def encrypt_seller_fields(data: dict) -> dict:
    """Returns a copy of `data` with any present sensitive fields
    encrypted. Fields not present, or present as None/empty, pass through
    unchanged — an empty bank number shouldn't become a Fernet-encrypted
    empty string."""
    out = dict(data)
    f = _get_fernet()
    for field in SENSITIVE_SELLER_FIELDS:
        value = out.get(field)
        if value:
            out[field] = f.encrypt(str(value).encode()).decode()
    return out


def decrypt_seller_fields(row: dict) -> dict:
    """Returns a copy of a seller row with sensitive fields decrypted.
    Tolerant of legacy plaintext rows (see module docstring) — a value
    that isn't valid Fernet ciphertext is left as-is rather than raising,
    so one un-migrated row can't 500 the whole sellers list."""
    if not row:
        return row
    out = dict(row)
    f = _get_fernet()
    for field in SENSITIVE_SELLER_FIELDS:
        value = out.get(field)
        if value:
            try:
                out[field] = f.decrypt(value.encode()).decode()
            except (InvalidToken, ValueError):
                pass  # legacy plaintext — leave as-is
    return out


def decrypt_seller_fields_many(rows: list[dict]) -> list[dict]:
    return [decrypt_seller_fields(r) for r in rows]
