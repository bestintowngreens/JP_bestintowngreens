"""Bounds for seller commission rates.

Single source of truth for the min/max a seller's commission_rate (and the
platform-wide commission_config default) is allowed to be. Previously
commission_config.max_rate defaulted to 25.0 with nothing anywhere actually
enforcing it against an individual seller's commission_rate — an admin
could set any number on a seller row with no validation at all. This module
is imported by both the /admin/sellers/commissions config endpoints and the
new per-seller /admin/sellers/{id}/commission endpoint so the allowed range
can only ever be changed in one place.

To widen or narrow the range later (the request that introduced this pins
it at 0–15%, with a 0% launch default), change the two constants below —
everything that validates a commission rate reads from here.
"""

MIN_COMMISSION_RATE = 0.0
MAX_COMMISSION_RATE = 15.0
DEFAULT_COMMISSION_RATE = 0.0


def validate_commission_rate(rate: float) -> float:
    """Raises ValueError with a user-facing message if rate is outside the
    allowed range; otherwise returns it unchanged."""
    if rate is None:
        raise ValueError("Commission rate is required")
    if rate < MIN_COMMISSION_RATE or rate > MAX_COMMISSION_RATE:
        raise ValueError(
            f"Commission rate must be between {MIN_COMMISSION_RATE}% and {MAX_COMMISSION_RATE}%"
        )
    return rate
