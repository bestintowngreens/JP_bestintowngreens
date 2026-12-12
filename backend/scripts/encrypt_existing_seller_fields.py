"""One-off migration: encrypts bank_account_number, bank_ifsc, pan_number,
and gst_number on every existing `sellers` row that's still plaintext.

Run this ONCE, after deploying the seller_crypto.py change and setting
SELLER_FIELD_ENCRYPTION_KEY (or TOKEN_ENCRYPTION_KEY) in your environment,
and before you rely on decrypt_seller_fields() being the only thing
standing between raw DB access and readable bank details.

Usage (from backend/):
    python -m scripts.encrypt_existing_seller_fields

Safe to run more than once — decrypt_seller_fields() only decrypts values
that are valid Fernet ciphertext, so an already-encrypted field is
skipped, not double-encrypted, on a re-run (the script checks this
explicitly rather than relying on that alone, since re-encrypting
ciphertext-that-happens-to-look-like-plaintext is exactly the kind of
edge case worth being paranoid about).
"""
import sys
import os

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.supabase_client import get_supabase
from app.core.seller_crypto import SENSITIVE_SELLER_FIELDS, _get_fernet
from cryptography.fernet import InvalidToken


def _is_already_encrypted(value: str) -> bool:
    try:
        _get_fernet().decrypt(value.encode())
        return True
    except (InvalidToken, ValueError, Exception):
        return False


def main():
    sb = get_supabase()
    rows = sb.table("sellers").select("id," + ",".join(SENSITIVE_SELLER_FIELDS)).execute().data or []

    updated = 0
    for row in rows:
        updates = {}
        for field in SENSITIVE_SELLER_FIELDS:
            value = row.get(field)
            if value and not _is_already_encrypted(value):
                updates[field] = _get_fernet().encrypt(str(value).encode()).decode()
        if updates:
            sb.table("sellers").update(updates).eq("id", row["id"]).execute()
            updated += 1

    print(f"Encrypted sensitive fields on {updated} seller row(s) out of {len(rows)} total.")


if __name__ == "__main__":
    main()
