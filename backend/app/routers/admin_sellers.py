from fastapi import APIRouter, Depends, HTTPException
import secrets
from typing import List
from uuid import UUID

from app.core.supabase_client import get_supabase
from app.core.roles import require_admin
from app.core.notifications import (
    send_seller_approved_email,
    send_seller_rejected_email,
    send_seller_info_requested_email,
    send_seller_suspended_email,
)
from app.core.product_fields import (
    PRODUCT_TABLE_FIELDS,
    validate_product_pricing,
    validate_product_stock,
    validate_product_images,
    apply_image_urls,
)
from app.core.product_deletion import delete_or_archive_product
from app.core.moderation import decide_change_request
from app.core.seller_crypto import decrypt_seller_fields, decrypt_seller_fields_many, encrypt_seller_fields
from app.core.commission import (
    MIN_COMMISSION_RATE,
    MAX_COMMISSION_RATE,
    DEFAULT_COMMISSION_RATE,
    validate_commission_rate,
)
from app.core.seller_documents import list_seller_documents

router = APIRouter(tags=["admin-sellers"])

# Strict allowlist — fields a seller can propose changes to. This is a
# superset of PRODUCT_TABLE_FIELDS: it also includes image_urls, which lives in
# the *related* table product_images rather than as a column on `products`.
# It must NEVER be spread directly into a `products` update — PostgREST rejects
# unknown columns outright — so approve_product_request below routes it through
# its own dedicated write path. (This used to be spread wholesale into a single
# `products` update, which meant approving essentially any seller submission
# with photos attached failed with a "column not found" error from Postgres.)
ALLOWED_PRODUCT_FIELDS = PRODUCT_TABLE_FIELDS | {"image_urls"}


@router.get("/")
async def list_all_sellers(admin=Depends(require_admin)):
    sb = get_supabase()
    sellers_res = sb.table("sellers").select("*").order("created_at", desc=True).execute()
    # SECURITY FIX: rows come straight from the DB with bank_account_number/
    # bank_ifsc/pan_number/gst_number still Fernet-encrypted (see
    # app/core/seller_crypto.py) — admin needs the real values to actually
    # verify KYC, so decrypt before returning them here.
    sellers = decrypt_seller_fields_many(sellers_res.data or [])

    user_ids = [s["user_id"] for s in sellers if s.get("user_id")]
    if user_ids:
        profiles_res = sb.table("profiles").select("id,full_name").in_("id", user_ids).execute()
        profiles_map = {p["id"]: p["full_name"] for p in (profiles_res.data or [])}
        for s in sellers:
            s["full_name"] = profiles_map.get(s.get("user_id"))

    return sellers


@router.get("/pending")
async def list_pending_sellers(admin=Depends(require_admin)):
    sb = get_supabase()
    res = sb.table("sellers").select("*").eq("status", "pending").order("created_at", desc=True).execute()
    # SECURITY FIX: see list_all_sellers above — same decrypt-before-return.
    return decrypt_seller_fields_many(res.data or [])


# NOTE: static routes (/pending, /commissions) must be registered BEFORE the
# dynamic /{seller_id} route. Starlette matches in registration order, so
# with /commissions after `GET /{seller_id}` the commission-config endpoint
# was unreachable — the request was captured as seller_id="commissions".

@router.get("/commissions")
async def get_commission_config(admin=Depends(require_admin)):
    sb = get_supabase()
    res = sb.table("commission_config").select("*").order("effective_from", desc=True).limit(1).execute()
    return res.data[0] if res.data else {
        "default_rate": DEFAULT_COMMISSION_RATE,
        "min_rate": MIN_COMMISSION_RATE,
        "max_rate": MAX_COMMISSION_RATE,
    }


@router.put("/commissions")
async def update_commission_config(data: dict, admin=Depends(require_admin)):
    # Keep this table's own bounds inside the platform-wide allowed range
    # (see app/core/commission.py) — this config is a *default/starting*
    # rate for new sellers, not a way to reopen a wider range than
    # individual seller rates are allowed to move within.
    min_rate = data.get("min_rate", MIN_COMMISSION_RATE)
    max_rate = data.get("max_rate", MAX_COMMISSION_RATE)
    default_rate = data.get("default_rate", DEFAULT_COMMISSION_RATE)
    if min_rate < MIN_COMMISSION_RATE or max_rate > MAX_COMMISSION_RATE or min_rate > max_rate:
        raise HTTPException(
            status_code=400,
            detail=f"Range must fall within {MIN_COMMISSION_RATE}%–{MAX_COMMISSION_RATE}%",
        )
    if not (min_rate <= default_rate <= max_rate):
        raise HTTPException(status_code=400, detail="Default rate must fall within min/max")

    sb = get_supabase()
    sb.table("commission_config").insert({
        "default_rate": default_rate,
        "min_rate": min_rate,
        "max_rate": max_rate,
        "effective_from": "now()"
    }).execute()
    return {"message": "Commission config updated"}


@router.get("/{seller_id}")
async def get_seller_detail(seller_id: str, admin=Depends(require_admin)):
    """Full seller application detail for admin review."""
    sb = get_supabase()
    seller = sb.table("sellers").select("*").eq("id", seller_id).maybe_single().execute()
    if not seller.data:
        raise HTTPException(status_code=404, detail="Seller not found")

    # SECURITY FIX: see list_all_sellers above — same decrypt-before-return.
    seller_data = decrypt_seller_fields(seller.data)

    # Check linked profile if user_id exists
    if seller_data.get("user_id"):
        profile = sb.table("profiles").select("full_name,phone,role").eq("id", seller_data["user_id"]).maybe_single().execute()
        seller_data["profile"] = profile.data if profile.data else None

    # Uploaded KYC proof documents (PAN/GST/bank/address proof scans), with
    # short-lived signed URLs so admin can view them without the storage
    # bucket needing to be public.
    seller_data["documents"] = list_seller_documents(seller_id)

    return seller_data


@router.put("/{seller_id}/approve")
async def approve_seller(seller_id: str, admin=Depends(require_admin)):
    sb = get_supabase()

    seller = sb.table("sellers").select("*").eq("id", seller_id).maybe_single().execute()
    if not seller.data:
        raise HTTPException(status_code=404, detail="Seller not found")

    seller_data = seller.data

    # If no auth user exists yet, create one
    temp_password = None
    if not seller_data.get("user_id"):
        temp_password = secrets.token_urlsafe(10)
        try:
            try:
                auth_res = sb.auth.admin.create_user({
                    "email": seller_data["email"],
                    "password": temp_password,
                    "email_confirm": True,
                    "user_metadata": {"role": "seller", "business_name": seller_data["business_name"]}
                })
                user_id = auth_res.user.id
            except Exception as create_err:
                # An auth user already exists for this email — either the
                # applicant already had a customer account, or a prior
                # approval attempt created the auth user but failed before
                # linking it to this seller row. Reuse the existing user
                # instead of erroring out.
                if "already been registered" not in str(create_err) and "already registered" not in str(create_err):
                    raise
                existing_users = sb.auth.admin.list_users()
                match = next(
                    (u for u in existing_users if (u.email or "").lower() == seller_data["email"].lower()),
                    None
                )
                if not match:
                    raise
                user_id = match.id
                # We don't know their existing password, so there's nothing
                # new to hand them — they should use "forgot password" or
                # sign in with whatever they already had.
                temp_password = None

            # Create profile row. Deliberately role="customer", not "seller" —
            # profiles.role is reserved for the admin/customer distinction
            # (see require_admin). Seller status lives entirely in the
            # sellers table (see require_seller, which checks THIS table's
            # status, not profiles.role at all) — that's what correctly
            # allows one person to be a customer AND an approved seller
            # simultaneously, or even an admin AND a seller, without one
            # role ever overwriting or demoting the other.
            sb.table("profiles").upsert({
                "id": user_id,
                "full_name": seller_data["business_name"],
                "role": "customer"
            }).execute()

            # Update seller with user_id
            # SECURITY FIX: temp_password used to be written here in plain
            # text. It's now Fernet-encrypted at rest, same as
            # bank_account_number/bank_ifsc/pan_number/gst_number — see
            # seller_crypto.py. The local `temp_password` variable used
            # below (email, response body) is unaffected; only the
            # database copy changes. encrypt_seller_fields() is a no-op
            # for the None case (existing-auth-user branch above), so
            # this stays correct either way.
            sb.table("sellers").update({
                "user_id": user_id,
                "status": "approved",
                "updated_at": "now()",
                **encrypt_seller_fields({"temp_password": temp_password}),
            }).eq("id", seller_id).execute()

        except Exception as e:
            raise HTTPException(status_code=500, detail="Couldn't create the seller's login. Please check the email and try again.")
    else:
        sb.table("sellers").update({
            "status": "approved",
            "updated_at": "now()"
        }).eq("id", seller_id).execute()

    # Actually notify the seller — this is the step that was previously
    # missing entirely. A failed send should never undo an approval that
    # already happened in the DB, so this never raises past this point.
    try:
        send_seller_approved_email(seller_data["email"], seller_data["business_name"], temp_password)
    except Exception as email_err:
        return {
            "message": "Seller approved",
            "temp_password": temp_password,
            "note": f"Approval saved, but the notification email failed to send ({email_err}). Share the credentials with the seller manually.",
            "email_sent": False,
        }

    return {
        "message": "Seller approved",
        "temp_password": temp_password,
        "email_sent": True,
        "note": (
            "Share the temp password with the seller. They should change it on first login."
            if temp_password
            else "This email already had an account — no new password was set. They should sign in with their existing credentials or use 'forgot password'."
        )
    }


@router.put("/{seller_id}/reject")
async def reject_seller(seller_id: str, admin_notes: str = "", admin=Depends(require_admin)):
    sb = get_supabase()
    seller = sb.table("sellers").select("id,email,business_name").eq("id", seller_id).maybe_single().execute()
    if not seller.data:
        raise HTTPException(status_code=404, detail="Seller not found")

    sb.table("sellers").update({
        "status": "rejected",
        "admin_notes": admin_notes,
        "updated_at": "now()"
    }).eq("id", seller_id).execute()

    try:
        send_seller_rejected_email(seller.data["email"], seller.data["business_name"], admin_notes)
        return {"message": "Seller rejected", "email_sent": True}
    except Exception as email_err:
        return {"message": "Seller rejected", "email_sent": False, "note": f"Rejection saved, but the notification email failed to send ({email_err})."}


@router.put("/{seller_id}/request-info")
async def request_more_info(seller_id: str, data: dict, admin=Depends(require_admin)):
    """Admin requests additional documentation or clarification from applicant."""
    sb = get_supabase()
    seller = sb.table("sellers").select("id,email,business_name").eq("id", seller_id).maybe_single().execute()
    if not seller.data:
        raise HTTPException(status_code=404, detail="Seller not found")

    note = data.get("admin_notes", "")
    requested_fields = data.get("requested_fields", [])

    sb.table("sellers").update({
        "status": "needs_info",
        "admin_notes": note,
        "updated_at": "now()"
    }).eq("id", seller_id).execute()

    try:
        send_seller_info_requested_email(seller.data["email"], seller.data["business_name"], note, requested_fields)
        email_sent = True
        result_note = "Seller has been notified to provide additional information."
    except Exception as email_err:
        email_sent = False
        result_note = f"Status updated, but the notification email failed to send ({email_err}). Reach out to the seller directly."

    return {
        "message": "Information requested",
        "seller_email": seller.data["email"],
        "requested_fields": requested_fields,
        "email_sent": email_sent,
        "note": result_note
    }


@router.put("/{seller_id}/suspend")
async def suspend_seller(seller_id: str, admin=Depends(require_admin)):
    sb = get_supabase()

    seller = sb.table("sellers").select("id,email,business_name").eq("id", seller_id).maybe_single().execute()
    if not seller.data:
        raise HTTPException(status_code=404, detail="Seller not found")

    sb.table("sellers").update({"status": "suspended", "updated_at": "now()"}).eq("id", seller_id).execute()
    sb.table("products").update({"is_active": False, "approval_status": "rejected"}).eq("seller_id", seller_id).execute()

    try:
        send_seller_suspended_email(seller.data["email"], seller.data["business_name"])
        return {"message": "Seller suspended and all products hidden", "email_sent": True}
    except Exception as email_err:
        return {"message": "Seller suspended and all products hidden", "email_sent": False, "note": f"Notification email failed to send ({email_err})."}


@router.get("/products/pending")
async def list_pending_products(admin=Depends(require_admin)):
    """Every open seller submission or edit request, newest first.

    `proposed_data` alone isn't enough to review an edit request — an
    admin needs to see what the field currently is, not just what the
    seller wants it to change to. So for `edit`/`price_change` rows this
    attaches `current_product` (the live row) alongside `proposed_data`,
    letting the frontend render a before/after diff. For `new` rows the
    product was already inserted (as pending/inactive) at submission
    time, so `current_product` is that same pending row — there's no
    separate "before" state to diff against.
    """
    sb = get_supabase()
    res = sb.table("product_change_requests").select(
        "*"
    ).eq("status", "pending").order("created_at", desc=True).execute()
    requests = res.data or []
    if not requests:
        return []

    seller_ids = list({r["seller_id"] for r in requests if r.get("seller_id")})
    product_ids = list({r["product_id"] for r in requests if r.get("product_id")})

    sellers_map = {}
    if seller_ids:
        sellers_res = sb.table("sellers").select("id, business_name").in_("id", seller_ids).execute()
        sellers_map = {s["id"]: s["business_name"] for s in (sellers_res.data or [])}

    products_map = {}
    if product_ids:
        products_res = sb.table("products").select(
            "id, title, slug, sale_price, mrp, stock_total, is_active, approval_status, "
            "is_returnable, return_policy"
        ).in_("id", product_ids).execute()
        products_map = {p["id"]: p for p in (products_res.data or [])}

    for r in requests:
        r["seller_business_name"] = sellers_map.get(r.get("seller_id"), "Unknown seller")
        r["current_product"] = products_map.get(r.get("product_id"))

    return requests


@router.put("/products/requests/{request_id}/approve")
async def approve_product_request(request_id: str, admin=Depends(require_admin)):
    """The actual status/version transition happens atomically inside
    moderation_decide_change_request() (see app/core/moderation.py and
    supabase/migrations/006_moderation_integrity.sql) — row-locked, so two
    admins approving the same or a superseded request can't both succeed,
    and refuses to apply against a product that moved on (deleted, or
    edited again) since this request was submitted.

    Two things still have to happen here, before/after that call:
    - change_type == 'delete' doesn't go through the atomic function at
      all — its 'approved' branch republishes the product, which is
      exactly backwards for a deletion approval — so it stays on its own
      compare-and-swap claim + the existing hard-delete/archive path.
    - image_urls lives in its own related table, never as a `products`
      column, so the atomic function (which only writes plain products
      columns) can't apply it. It's validated up front (so an invalid image
      list still blocks the whole approval before anything is written) and,
      once the atomic decision succeeds, applied via its own dedicated path.
    """
    sb = get_supabase()
    req = sb.table("product_change_requests").select("*").eq("id", request_id).maybe_single().execute()
    if not req or not req.data:
        raise HTTPException(status_code=404, detail="Request not found")

    request_data = req.data
    product_id = request_data["product_id"]
    proposed = request_data.get("proposed_data") or {}

    if request_data.get("change_type") == "delete":
        claim = (
            sb.table("product_change_requests")
            .update({"status": "approved", "reviewed_at": "now()"})
            .eq("id", request_id)
            .eq("status", "pending")
            .execute()
        )
        if not claim.data:
            raise HTTPException(status_code=409, detail="This request was already reviewed by someone else")
        outcome = delete_or_archive_product(sb, product_id)
        message = {
            "deleted": "Product deleted",
            "archived": "Product has order history, so it was unpublished instead of erased",
            "not_found": "Product was already removed",
        }[outcome]
        return {"message": message, "outcome": outcome}

    # SECURITY: Strict allowlist — never trust raw seller JSON
    allowed = {k: v for k, v in proposed.items() if k in ALLOWED_PRODUCT_FIELDS}
    image_urls = allowed.pop("image_urls", None)
    if request_data.get("change_type") == "new":
        # The canonical creation service already wrote images when the seller
        # submitted; re-applying them here could clobber admin edits made
        # while the request was pending.
        image_urls = None

    # Validate price sanity against whichever of mrp/sale_price is actually
    # changing here — fall back to the live row for whichever one isn't
    # part of this request, so a lone sale_price change is still checked
    # against the product's real MRP instead of skipping the check entirely.
    if "mrp" in allowed or "sale_price" in allowed:
        current = sb.table("products").select("mrp,sale_price").eq("id", product_id).single().execute().data or {}
        validate_product_pricing(
            allowed.get("mrp", current.get("mrp")),
            allowed.get("sale_price", current.get("sale_price")),
        )

    if "stock_total" in allowed or "stock_remaining" in allowed:
        current_stock = sb.table("products").select("stock_total,stock_remaining").eq("id", product_id).maybe_single().execute().data
        validate_product_stock(allowed.get("stock_total"), allowed.get("stock_remaining"), current_stock)
    validate_product_images(image_urls)

    result = decide_change_request(request_id, "approved", actor_type="admin", actor_id=admin)

    if image_urls is not None:
        apply_image_urls(product_id, image_urls)

    return {"message": "Product approved and published", "new_version": result.get("new_version")}


@router.put("/products/requests/{request_id}/reject")
async def reject_product_request(request_id: str, admin_notes: str = "", admin=Depends(require_admin)):
    # The status transition (and, for a brand-new listing, taking the
    # product back off the storefront) all happens inside the atomic
    # function itself — see supabase/migrations/006_moderation_integrity.sql.
    decide_change_request(request_id, "rejected", actor_type="admin", actor_id=admin, notes=admin_notes)
    return {"message": "Product request rejected"}


@router.put("/products/requests/{request_id}/request-revision")
async def request_product_revision(request_id: str, admin_notes: str = "", admin=Depends(require_admin)):
    """Sends a change request back to the seller with a reason instead of
    an outright rejection — the seller can edit and resubmit. Distinct from
    reject: 'rejected' means "this isn't going to be published as
    submitted"; 'needs_revision' means "fix this one thing and it's fine".
    Requires a non-blank note — "needs_revision" with no explanation gives
    the seller nothing to act on.
    """
    if not admin_notes.strip():
        raise HTTPException(status_code=400, detail="A note explaining what needs to change is required")
    decide_change_request(request_id, "needs_revision", actor_type="admin", actor_id=admin, notes=admin_notes)
    return {"message": "Revision requested"}


@router.get("/payouts/pending")
async def list_pending_payouts(admin=Depends(require_admin)):
    sb = get_supabase()
    res = sb.table("seller_payouts").select(
        "*"
    ).eq("status", "pending").order("created_at", desc=True).execute()
    return res.data or []


@router.put("/payouts/{payout_id}/pay")
async def mark_payout_paid(payout_id: str, payment_reference: str, admin=Depends(require_admin)):
    sb = get_supabase()

    payout = sb.table("seller_payouts").select("*").eq("id", payout_id).maybe_single().execute()
    if not payout.data:
        raise HTTPException(status_code=404, detail="Payout not found")

    sb.table("seller_payouts").update({
        "status": "paid",
        "payment_reference": payment_reference,
        "paid_at": "now()"
    }).eq("id", payout_id).execute()
    return {"message": "Payout marked as paid"}


@router.put("/{seller_id}/commission")
async def update_seller_commission(seller_id: str, data: dict, admin=Depends(require_admin)):
    """Sets an individual seller's commission rate. Admin-only — sellers
    cannot set their own rate (see update_seller_profile in seller.py,
    which explicitly strips commission_rate from any self-update).

    Kept as its own endpoint (rather than folding into a generic seller
    PATCH) so the 5-15% bound below is enforced in exactly one place no
    matter how this gets called.
    """
    try:
        rate = float(data.get("commission_rate"))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="commission_rate must be a number")

    try:
        validate_commission_rate(rate)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    sb = get_supabase()
    existing = sb.table("sellers").select("id").eq("id", seller_id).maybe_single().execute()
    if not existing.data:
        raise HTTPException(status_code=404, detail="Seller not found")

    sb.table("sellers").update({"commission_rate": rate}).eq("id", seller_id).execute()
    return {"message": "Commission rate updated", "commission_rate": rate}