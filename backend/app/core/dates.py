"""Shared timestamp parsing.

datetime.fromisoformat() rejects a trailing "Z" on Python versions before
3.11 and PostgREST can return timestamps with that suffix, so every call
site needs the same replace("Z", "+00:00") normalization. This was
previously duplicated (correctly) in orders.py and (incorrectly — the
replace was missing) in coupons.py, which meant a coupon with an expiry
date could 500 the cart-preview endpoint depending on the exact response
shape. Route both through this one function so the fix can't drift again.
"""
from datetime import datetime


def parse_timestamp(value: str) -> datetime:
    """Parses a Postgres/PostgREST ISO-8601 timestamp string, tolerating
    a trailing "Z" (UTC) suffix that datetime.fromisoformat() doesn't
    accept on Python < 3.11."""
    return datetime.fromisoformat(value.replace("Z", "+00:00"))
