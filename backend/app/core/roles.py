from fastapi import Depends, HTTPException
from app.core.auth import get_current_user_id
from app.core.supabase_client import get_supabase


def require_admin(user_id: str = Depends(get_current_user_id)) -> str:
    """Verifies the caller is logged in AND is present in admin_users.

    This used to check profiles.role='admin' instead, which was a
    second, separate source of truth from every RLS policy in the
    database (all of which check admin_users via is_admin()) — the two
    could disagree. admin_users is now the single source of truth
    everywhere; profiles.role is kept as an auto-synced mirror (see
    016_consolidate_admin_source_of_truth.sql) purely for frontend
    display, not for any authorization decision.
    """
    sb = get_supabase()
    admin_row = sb.table("admin_users").select("id").eq("id", user_id).maybe_single().execute()
    # maybe_single().execute() returns None (not an empty response) when
    # zero rows match, so a non-admin must be handled here, not crash on .data.
    if not admin_row or not admin_row.data:
        raise HTTPException(403, "Admin access required")
    return user_id


def require_seller(user_id: str = Depends(get_current_user_id)) -> dict:
    """Verifies the caller is logged in AND is an approved seller.
    Returns the seller row so routes don't need to look it up again.
    """
    sb = get_supabase()
    seller = sb.table("sellers").select("*").eq("user_id", user_id).maybe_single().execute()
    if not seller or not seller.data:
        raise HTTPException(403, "Seller account not found")
    if seller.data["status"] != "approved":
        raise HTTPException(403, f"Seller account is {seller.data['status']}")
    return seller.data