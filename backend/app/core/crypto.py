from cryptography.fernet import Fernet
from app.core.config import settings

"""
Session tokens held in pending_logins (see migrations/004) are as
sensitive as a password — anyone who reads them gets full account
access. They only live there for a few minutes while OTP verification
is pending, but "short-lived" isn't the same as "safe to store in
plaintext." This uses Fernet (AES-128 in CBC mode + HMAC, from the
`cryptography` package) so a raw database read/leak doesn't hand over
usable session tokens.

TOKEN_ENCRYPTION_KEY must be a Fernet key (44-char base64 string).
Generate one with:
    python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
Set it once in your backend env and never rotate it casually — rotating
it invalidates every pending_logins row still in flight (acceptable;
those are short-lived anyway) but changing it without any value set
will crash on first use.
"""

_fernet: Fernet | None = None


def _get_fernet() -> Fernet:
    global _fernet
    if _fernet is None:
        if not settings.TOKEN_ENCRYPTION_KEY:
            raise RuntimeError(
                "TOKEN_ENCRYPTION_KEY is not set. Generate one with: "
                "python3 -c \"from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())\" "
                "and set it as a backend env var."
            )
        _fernet = Fernet(settings.TOKEN_ENCRYPTION_KEY.encode())
    return _fernet


def encrypt_token(raw: str) -> str:
    return _get_fernet().encrypt(raw.encode()).decode()


def decrypt_token(encrypted: str) -> str:
    return _get_fernet().decrypt(encrypted.encode()).decode()
