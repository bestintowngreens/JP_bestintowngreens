"""Shared moderation state-machine helpers.

The actual state transition (applying an approval, recording a rejection or
a needs_revision decision) happens atomically in the database — see
supabase/migrations/006_moderation_integrity.sql's
moderation_decide_change_request() function. This module is the one place
in the backend that calls it and translates its result into the right
HTTP response, so every caller (the seller's own auto-approved price
decrease, and every admin decision) goes through identical error handling
instead of each router re-implementing its own interpretation of the RPC's
result shape.
"""
from fastapi import HTTPException

from app.core.supabase_client import get_supabase

# Every status a product_change_requests row can be in. Kept here (not just
# as a DB CHECK constraint) so Python code has one canonical list to
# validate against / render for API responses without a round trip.
CHANGE_REQUEST_STATUSES = {"pending", "approved", "rejected", "needs_revision", "stale"}
PRODUCT_APPROVAL_STATUSES = {"pending", "approved", "rejected", "needs_revision"}

# Decisions an admin (or the system, for an auto-approved price decrease)
# can make on a pending change request. "stale" is never a decision
# anyone chooses — it's a result the database reports back when the
# requested decision (almost always 'approved') can't safely be applied.
DECISIONS = {"approved", "rejected", "needs_revision"}


def decide_change_request(
    request_id: str,
    decision: str,
    *,
    actor_type: str,
    actor_id: str | None,
    notes: str | None = None,
) -> dict:
    """Calls the atomic moderation_decide_change_request() DB function and
    turns its result into either a plain dict (success) or an HTTPException
    (conflict/authorization/not-found) — never a silent no-op and never a
    partially-applied product.

    actor_type is 'admin' (a human reviewer — actor_id is that admin's
    user id, already verified by require_admin() before this is called) or
    'system' (the seller's own price-decrease auto-approval — actor_id is
    None). The database function re-verifies 'admin' actor_id against
    admin_users itself; require_admin() having already checked the caller
    is necessary, but since the RPC runs under the backend's service_role
    key (which bypasses RLS), it is not sufficient on its own — see the
    migration for why.
    """
    if decision not in DECISIONS:
        raise HTTPException(status_code=400, detail=f"Invalid decision: {decision}")

    sb = get_supabase()
    try:
        res = sb.rpc(
            "moderation_decide_change_request",
            {
                "p_request_id": request_id,
                "p_decision": decision,
                "p_actor_type": actor_type,
                "p_actor_id": actor_id,
                "p_notes": notes,
            },
        ).execute()
    except Exception as e:
        message = str(e)
        if "request_not_found" in message:
            raise HTTPException(status_code=404, detail="Request not found")
        if "not_authorized" in message:
            raise HTTPException(status_code=403, detail="Admin access required")
        raise HTTPException(status_code=500, detail="Could not process this moderation decision — try again")

    result = res.data or {}
    outcome = result.get("result")

    if outcome == "already_processed":
        raise HTTPException(
            status_code=409,
            detail=f"This request was already {result.get('status')} — refresh and try again.",
        )

    if outcome == "stale":
        reason = result.get("reason")
        if reason == "product_deleted":
            message = "This product was deleted after the request was submitted — it can't be approved."
        elif reason == "version_conflict":
            message = (
                "This product changed since the request was submitted "
                f"(expected version {result.get('expected_version')}, now {result.get('current_version')}) — "
                "review the current product and ask the seller to resubmit if needed."
            )
        else:
            message = "This request no longer matches the current product and can't be approved."
        raise HTTPException(status_code=409, detail=message)

    # outcome is 'approved' / 'rejected' / 'needs_revision'
    return result
