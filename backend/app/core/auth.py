from fastapi import Header, HTTPException
from app.core.supabase_client import get_supabase


def get_current_user_id(authorization: str = Header(...)) -> str:
    """Extracts and verifies the Supabase JWT sent from the frontend.
    Expects header: Authorization: Bearer <access_token>
    """
    if not authorization.startswith("Bearer "):
        raise HTTPException(401, "Missing bearer token")
    token = authorization.removeprefix("Bearer ").strip()

    sb = get_supabase()
    try:
        user = sb.auth.get_user(token)
    except Exception:
        raise HTTPException(401, "Invalid or expired token")

    if not user or not user.user:
        raise HTTPException(401, "Invalid or expired token")

    return user.user.id


def get_optional_user_id(authorization: str | None = Header(None)) -> str | None:
    """Like get_current_user_id, but returns None (never raises) when there is
    no valid token. For endpoints that work for anyone and only sharpen their
    answer for a signed-in customer (the cart's coupon preview)."""
    if not authorization or not authorization.startswith("Bearer "):
        return None
    try:
        user = get_supabase().auth.get_user(authorization.removeprefix("Bearer ").strip())
    except Exception:
        return None
    return user.user.id if user and user.user else None
