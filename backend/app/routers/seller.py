import logging

from fastapi import APIRouter, Depends, HTTPException, status, Header, File, UploadFile, Query, Request
from pydantic import BaseModel, EmailStr
from typing import Optional
from datetime import datetime, timezone

from app.core.supabase_client import get_supabase
from app.core.roles import require_seller
from app.core.product_fields import (
    validate_product_pricing,
    validate_product_shipping_charge,
    validate_product_stock,
    validate_product_images,
)
from app.core.product_deletion import MAX_BULK_DELETE, clean_ids, request_product_deletions
from app.core.product_pipeline import ReferenceData, create_from_raw
from app.core.product_schema import CSV_MAX_ROWS, ActorContext, ProductInputError
from app.core.product_csv import build_template_csv, import_products_from_csv, read_csv_upload
from app.core.seller_crypto import encrypt_seller_fields, decrypt_seller_fields
from app.core.product_images import upload_product_image
from app.core.seller_documents import upload_seller_document, list_seller_documents, DOCUMENT_TYPES
from app.core.order_state import compute_order_rollup_status, reachable
from app.core.applicant_tokens import (
    issue_applicant_upload_token,
    verify_applicant_upload_token,
    canonical_seller_id,
)
from app.core.config import settings
from app.core.product_changes import classify_product_edit, needs_related_rows
from app.core.moderation import decide_change_request
from app.core.rate_limit import limiter

logger = logging.getLogger("jp_best_in_town.seller")

router = APIRouter(tags=["seller"])


# ============ PYDANTIC MODELS ============

class SellerRegisterRequest(BaseModel):
    email: EmailStr
    business_name: str
    display_name: Optional[str] = None
    phone: str
    address: str
    city: str
    state: str
    pincode: str
    pan_number: Optional[str] = None
    gst_number: Optional[str] = None
    bank_account_number: Optional[str] = None
    bank_ifsc: Optional[str] = None
    bank_account_holder: Optional[str] = None


class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str


# ============ PUBLIC ENDPOINTS (no auth) ============

@router.get("/document-types")
async def get_document_types():
    """Public — the seller registration form needs this before any
    account/login exists, to render the KYC upload fields with the right
    labels without hardcoding them twice (backend allowlist + frontend
    copy) and risking the two drifting apart."""
    return DOCUMENT_TYPES


@router.post("/register", status_code=status.HTTP_201_CREATED)
@limiter.limit("10/hour")
async def register_seller(request: Request, data: SellerRegisterRequest):
    """Anyone can apply to become a seller — no login required."""
    sb = get_supabase()

    # Normalize case here too, not just in the DB constraint (see
    # migrations/005) — so the friendly 400 below fires for the common
    # case (mismatched but re-typed email) without ever needing to reach
    # the DB and parse its error message.
    normalized_email = data.email.strip().lower()

    # ilike is case-insensitive but treats '%' and '_' as wildcards — and
    # '_' is a completely ordinary character in real email addresses
    # (e.g. "john_doe@example.com"). Without escaping it, ilike would
    # match "_" against ANY single character, causing two genuinely
    # different emails of the same length to be treated as duplicates.
    # Escaping here keeps this an exact (case-insensitive) match, never a
    # pattern match.
    escaped_email = normalized_email.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")

    existing = sb.table("sellers").select("id,status").ilike("email", escaped_email).execute()
    if existing.data:
        raise HTTPException(status_code=400, detail="An application with this email already exists")

    seller_data = {
        "user_id": None,
        "business_name": data.business_name,
        "display_name": data.display_name or data.business_name,
        "email": data.email,
        "phone": data.phone,
        "address": data.address,
        "city": data.city,
        "state": data.state,
        "pincode": data.pincode,
        "pan_number": data.pan_number,
        "gst_number": data.gst_number,
        "bank_account_number": data.bank_account_number,
        "bank_ifsc": data.bank_ifsc,
        "bank_account_holder": data.bank_account_holder,
        "status": "pending"
    }
    # SECURITY FIX: pan_number/gst_number/bank_account_number/bank_ifsc were
    # previously written to the DB as plain text. Encrypt them at rest —
    # see app/core/seller_crypto.py.
    seller_data = encrypt_seller_fields(seller_data)

    try:
        res = sb.table("sellers").insert(seller_data).execute()
    except Exception as e:
        # A genuine race (two near-simultaneous submits both passing the
        # check above before either insert lands) hits the unique index
        # from migrations/005 instead of creating a duplicate row — this
        # turns that into the same friendly message rather than a raw 500.
        if "duplicate key" in str(e).lower():
            raise HTTPException(status_code=400, detail="An application with this email already exists")
        raise

    seller_id = res.data[0]["id"]
    return {
        "message": "Thank you for your interest! We have received your application and will review it shortly. Login credentials will be sent to your email once approved.",
        "seller_id": seller_id,
        # Applicants have no login yet. This short-lived, seller-bound token
        # is what authorizes KYC document uploads for THIS application only
        # (sent back as the X-Application-Token header).
        "upload_token": issue_applicant_upload_token(seller_id),
        "upload_token_expires_in": settings.APPLICANT_UPLOAD_TOKEN_TTL_SECONDS,
    }


@router.post("/register/{seller_id}/documents")
@limiter.limit("10/minute;40/hour")
async def upload_registration_document(
    request: Request,
    seller_id: str,
    document_type: str,
    file: UploadFile = File(...),
    x_application_token: str = Header(default=""),
):
    """Uploads one KYC proof file for an application that was just submitted
    via POST /register above.

    Authorization: the applicant has no account yet, so the request must
    carry the X-Application-Token returned by /register — a signed,
    time-limited token bound to this exact seller_id. Without it (or with a
    token for a different application) the upload is rejected, so knowing a
    seller_id is no longer enough to write into someone's application. Only
    applications still pending review (or waiting on info) accept documents.

    Also rate limited per client IP, and capped at
    KYC_MAX_DOCUMENTS_PER_SELLER documents per application. Files are
    validated by magic bytes and stored in the private KYC bucket under a
    server-generated path.
    """
    # Token check comes before any DB lookup so an invalid caller learns
    # nothing about whether a given seller_id exists.
    if not verify_applicant_upload_token(x_application_token, seller_id):
        raise HTTPException(status_code=401, detail="Missing or invalid application token")
    seller_id = canonical_seller_id(seller_id)

    sb = get_supabase()
    seller = sb.table("sellers").select("id,status").eq("id", seller_id).maybe_single().execute()
    if not seller or not seller.data:
        raise HTTPException(status_code=404, detail="Application not found")
    if seller.data["status"] not in ("pending", "needs_info"):
        raise HTTPException(status_code=400, detail="This application is no longer accepting documents")

    doc = await upload_seller_document(seller_id, document_type, file)
    return {"message": "Document uploaded", "document": doc}


# ============ PROTECTED ENDPOINTS (need approved seller login) ============

@router.get("/me")
async def get_my_seller_profile(seller=Depends(require_seller)):
    # SECURITY FIX: seller row comes straight from the DB (encrypted at
    # rest) — decrypt before returning it to the seller's own dashboard.
    return decrypt_seller_fields(seller)


@router.get("/me/documents")
async def get_my_seller_documents(seller=Depends(require_seller)):
    """Lists the KYC proof documents this seller has uploaded so far, for
    display on their own Settings page."""
    return list_seller_documents(seller["id"])


@router.post("/me/documents")
async def upload_my_seller_document(
    document_type: str,
    file: UploadFile = File(...),
    seller=Depends(require_seller),
):
    """Lets an already-approved (logged-in) seller add or replace a KYC
    document later — e.g. if admin requests a clearer scan via the
    request-info flow, or a document expired and needs updating."""
    doc = await upload_seller_document(seller["id"], document_type, file)
    return {"message": "Document uploaded", "document": doc}


@router.put("/me")
async def update_seller_profile(data: dict, seller=Depends(require_seller)):
    sb = get_supabase()
    # Exclude fields a seller must never edit on themselves: identity/status
    # columns (unchanged from before), plus seller_code (auto-generated,
    # immutable), commission_rate and admin_notes (these were NOT
    # previously excluded — since the frontend settings form round-trips
    # the entire seller object it was given, a seller could otherwise set
    # their own commission rate or admin notes through this same request).
    update_data = {k: v for k, v in data.items() if v is not None and k not in [
        "id", "user_id", "status", "created_at", "seller_code", "commission_rate", "admin_notes", "invited_by"
    ]}
    if update_data:
        # SECURITY FIX: encrypt any bank/PAN/GST fields before they touch the DB.
        update_data = encrypt_seller_fields(update_data)
        sb.table("sellers").update(update_data).eq("id", seller["id"]).execute()
    return {"message": "Profile updated"}


@router.post("/change-password")
@limiter.limit("10/minute")
async def change_seller_password(request: Request, data: ChangePasswordRequest, seller=Depends(require_seller)):
    """Allows seller to change their password after first login with temp password.

    The old password is verified through Supabase Auth's REST endpoint
    (the same isolated helper /auth/login uses), NOT sb.auth.sign_in_with_password().
    supabase-py's create_client() shares one default options/session store
    across every client in the process, so signing a seller in through the
    SDK swaps the privileged service-role identity for the seller's JWT on
    this client and on later ones. The REST call never touches any client.
    """
    from app.routers.auth import _password_login  # local import: avoids a router import cycle

    try:
        verified_user_id, _, _ = _password_login(seller["email"], data.old_password, enumerate_account=False)
    except HTTPException as e:
        if e.status_code == 401:
            raise HTTPException(status_code=401, detail="Old password is incorrect")
        raise
    # The credentials must belong to THIS seller's auth account.
    if seller.get("user_id") and verified_user_id != seller["user_id"]:
        raise HTTPException(status_code=401, detail="Old password is incorrect")

    sb = get_supabase()
    try:
        sb.auth.admin.update_user_by_id(
            seller["user_id"],
            {"password": data.new_password}
        )

        sb.table("sellers").update({"temp_password": None}).eq("id", seller["id"]).execute()

        return {"message": "Password changed successfully"}
    except Exception:
        logger.exception("Seller password change failed for seller %s", seller["id"])
        raise HTTPException(status_code=500, detail="Failed to change password")


@router.get("/dashboard")
async def get_dashboard_stats(seller=Depends(require_seller)):
    sb = get_supabase()
    seller_id = seller["id"]

    products_res = sb.table("products").select("id", count="exact").eq("seller_id", seller_id).limit(1).execute()
    total_products = products_res.count or 0

    pending_res = sb.table("product_change_requests").select("id", count="exact").eq("seller_id", seller_id).eq("status", "pending").limit(1).execute()
    pending_approvals = pending_res.count or 0

    # Was: fetch EVERY order_item this seller has ever had, unbounded, just
    # to sum two numbers in Python — same pattern the admin dashboard used
    # to have. There's no way to get an exact SUM out of a plain PostgREST
    # filter, so this pushes the aggregation into a small Postgres
    # function (see supabase/013_seller_order_totals.sql) instead: it
    # returns two numbers regardless of whether the seller has 10 orders
    # or 100,000.
    totals_res = sb.rpc("seller_order_totals", {"p_seller_id": seller_id}).execute()
    totals = (totals_res.data or [{}])[0]
    total_orders = totals.get("total_orders") or 0
    total_revenue = float(totals.get("total_revenue") or 0)

    payouts_res = sb.table("seller_payouts").select("status,net_amount").eq("seller_id", seller_id).execute()
    available_balance = sum(p["net_amount"] for p in (payouts_res.data or []) if p["status"] == "paid")
    pending_balance = sum(p["net_amount"] for p in (payouts_res.data or []) if p["status"] in ["pending", "processing"])

    # Bounded by this one seller's own catalog (not the whole marketplace,
    # so no pagination/RPC needed the way the order totals above did) —
    # gives the seller the same "what needs my attention" visibility the
    # admin dashboard already has, scoped to just their own products.
    attention_res = sb.table("products").select(
        "id, title, stock_remaining, stock_total, approval_status, admin_notes, is_active"
    ).eq("seller_id", seller_id).execute()
    seller_products = attention_res.data or []
    low_stock = [
        p for p in seller_products
        if p["is_active"] and p["stock_total"] > 0 and 0 < p["stock_remaining"] / p["stock_total"] < 0.15
    ]
    out_of_stock = [p for p in seller_products if p["is_active"] and p["stock_remaining"] == 0]
    needs_attention = [
        p for p in seller_products if p["approval_status"] in ("rejected", "needs_revision")
    ]

    return {
        "total_revenue": total_revenue,
        "total_orders": total_orders,
        "total_products": total_products,
        "pending_approvals": pending_approvals,
        "available_balance": available_balance,
        "pending_balance": pending_balance,
        "low_stock_count": len(low_stock),
        "out_of_stock_count": len(out_of_stock),
        "needs_attention": needs_attention[:5],
    }


@router.get("/products")
async def get_my_products(
    seller=Depends(require_seller),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    search: str | None = None,
    status: str = Query("all"),
    sort_by: str = Query("created_at"),
    sort_dir: str = Query("desc"),
):
    """Paginated, searchable, sortable — was previously every product this
    seller has ever listed, with images all embedded,
    loaded in full on every visit to this page. Search/sort/status filter
    now happen in the query itself rather than after the fact in the
    browser, same approach as the admin product list.
    """
    sb = get_supabase()

    allowed_sort = {"title", "sale_price", "stock_remaining", "created_at"}
    if sort_by not in allowed_sort:
        sort_by = "created_at"
    desc = sort_dir != "asc"

    query = sb.table("products").select(
        "*,product_images(url)", count="exact"
    ).eq("seller_id", seller["id"])

    if search:
        query = query.ilike("title", f"%{search}%")
    if status != "all":
        query = query.eq("approval_status", status)

    start = (page - 1) * page_size
    res = query.order(sort_by, desc=desc).range(start, start + page_size - 1).execute()

    return {"items": res.data or [], "total": res.count or 0, "page": page, "page_size": page_size}


@router.get("/products/import-template.csv")
async def download_product_import_template(seller=Depends(require_seller)):
    """The one official CSV template — identical to the admin's."""
    from fastapi.responses import StreamingResponse

    return StreamingResponse(
        iter([build_template_csv()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=jp-best-in-town-product-template.csv"},
    )


@router.get("/products/{product_id}")
async def get_my_product(product_id: str, seller=Depends(require_seller)):
    """Single-product fetch for the seller's own edit form.

    The edit page previously had no dedicated endpoint to call and fell
    back to paging through GET /products above and searching client-side
    for a matching id — which broke the moment that list endpoint became
    paginated (page_size defaults to 20), since any product past the
    first page could no longer be found there at all. This mirrors the
    admin equivalent (GET /admin/products/{id}), scoped to the requesting
    seller's own catalog.
    """
    sb = get_supabase()
    res = (
        sb.table("products")
        .select("*, product_images(url, is_primary)")
        .eq("id", product_id)
        .eq("seller_id", seller["id"])
        .maybe_single()
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="Product not found")
    return res.data


@router.post("/products/upload-image")
async def upload_seller_product_image(file: UploadFile = File(...), seller=Depends(require_seller)):
    """Uploads a single product photo to Supabase Storage and returns its
    public URL, for the seller's "Add photo" tile to call immediately on
    file selection — this is what replaced the old plain-text image-URL
    fields. Each seller's files live under their own folder (seller_id/...)
    so two sellers can never collide or overwrite each other's files.
    """
    url = await upload_product_image(file, owner_folder=seller["id"])
    return {"url": url}


@router.post("/products", status_code=status.HTTP_201_CREATED)
async def submit_new_product(data: dict, seller=Depends(require_seller)):
    """Seller form / direct API. Ownership comes from the authenticated seller;
    every rule lives in the canonical pipeline shared with the admin paths."""
    created = create_from_raw(data.get("proposed_data") or {}, ActorContext.seller(seller))
    return {"message": "Product submitted for approval", "product_id": created.id}


@router.post("/products/import", status_code=status.HTTP_201_CREATED)
async def import_products_csv(file: UploadFile = File(...), seller=Depends(require_seller)):
    """Seller CSV import — same parser, mapping, validation and creation service
    as the admin CSV import (see CSV_FORMAT.md); only the actor differs."""
    content = await read_csv_upload(file)
    return import_products_from_csv(content, ActorContext.seller(seller))


@router.post("/products/bulk", status_code=status.HTTP_201_CREATED)
async def submit_new_products_bulk(data: dict, seller=Depends(require_seller)):
    """JSON batch version of POST /products (kept for API clients; the seller
    panel now uploads the CSV file itself to /products/import). Row-by-row: one
    invalid item doesn't block the rest. `results` is numbered 1..len(items)."""
    items = data.get("items", [])
    if not items:
        raise HTTPException(status_code=400, detail="No rows to submit")
    if len(items) > CSV_MAX_ROWS:
        raise HTTPException(status_code=400, detail=f"Max {CSV_MAX_ROWS} products per bulk upload — split into smaller batches")

    actor = ActorContext.seller(seller)
    refs = ReferenceData()
    results = []
    created = 0
    for i, proposed in enumerate(items, start=1):
        title = proposed.get("title", "") if isinstance(proposed, dict) else ""
        try:
            made = create_from_raw(proposed if isinstance(proposed, dict) else {}, actor, refs)
            results.append({"row": i, "title": title, "success": True, "product_id": made.id})
            created += 1
        except ProductInputError as e:
            results.append({"row": i, "title": title, "success": False, "error": e.detail, "errors": [x.as_dict() for x in e.errors]})
        except Exception:
            results.append({"row": i, "title": title, "success": False, "error": "Unexpected error — try this row again"})

    return {
        "message": f"{created} of {len(items)} products submitted for approval",
        "created": created,
        "failed": len(items) - created,
        "results": results,
    }


@router.put("/products/{product_id}")
async def request_product_edit(product_id: str, data: dict, seller=Depends(require_seller)):
    """Submit an edit to one of the seller's own products.

    `change_type` from the client is IGNORED. The server loads the live
    product, compares it with the proposed values, and works out which
    fields really changed (see app/core/product_changes.py). Only a lower
    sale_price with no other change is auto-applied — and that apply, like
    every admin decision on a change request, goes through the atomic
    moderation_decide_change_request() DB function (see app/core/moderation.py
    and supabase/migrations/006_moderation_integrity.sql) rather than a
    hand-rolled compare-and-swap here, so a price that moved between our read
    and the decision, or a product deleted in between, comes back as a clean
    409 instead of silently clobbering something newer.
    """
    sb = get_supabase()
    raw_proposed = data.get("proposed_data")
    if not isinstance(raw_proposed, dict):
        raise HTTPException(status_code=400, detail="proposed_data must be an object")

    # A seller may never set ownership or admin-only fields, on any path.
    # They are stripped from what gets stored/applied, but classification
    # below runs on the RAW payload, so an attempt to change one of them
    # still forces moderation instead of being silently dropped into an
    # auto-approved price edit.
    proposed = dict(raw_proposed)
    for forbidden in ("seller_id", "seller_name", "is_flash_deal", "flash_deal_ends_at", "is_active", "approval_status", "stock_remaining"):
        proposed.pop(forbidden, None)

    prod = sb.table("products").select("*").eq("id", product_id).eq("seller_id", seller["id"]).maybe_single().execute()
    if not prod or not prod.data:
        raise HTTPException(status_code=404, detail="Product not found")
    current = prod.data

    # Validate against whichever of mrp/sale_price this request is actually
    # changing, falling back to the live row for the other — so a plain
    # price edit still gets checked against the product's real MRP instead
    # of only being validated once, at admin-approval time. Rejects
    # non-numeric/NaN/infinite values.
    validate_product_pricing(
        proposed.get("mrp", current.get("mrp")),
        proposed.get("sale_price", current.get("sale_price")),
    )
    if "stock_total" in proposed or "stock_remaining" in proposed:
        # `current` (the live row) supplies whichever of total/remaining the
        # request leaves out, so remaining can't be pushed above the real total.
        validate_product_stock(proposed.get("stock_total"), proposed.get("stock_remaining"), current)
    validate_product_images(proposed.get("image_urls"))
    validate_product_shipping_charge(proposed.get("shipping_charge"))

    related = None
    if needs_related_rows(raw_proposed):
        related = {
            "image_urls": [
                r["url"] for r in sorted(
                    (sb.table("product_images").select("url,sort_order").eq("product_id", product_id).execute().data or []),
                    key=lambda r: r.get("sort_order") or 0,
                )
            ],
        }

    cls = classify_product_edit(current, raw_proposed, related)

    # Link this submission to whichever of the seller's own pending requests
    # on this product it supersedes (if any) — a resubmission chain, not a
    # pile of independent pending rows an admin has to reconcile by hand.
    prev = (
        sb.table("product_change_requests")
        .select("id")
        .eq("product_id", product_id)
        .eq("seller_id", seller["id"])
        .eq("status", "pending")
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )
    previous_request_id = prev.data[0]["id"] if (prev and prev.data) else None

    res = sb.table("product_change_requests").insert({
        "product_id": product_id,
        "seller_id": seller["id"],
        "change_type": cls.change_type,
        "proposed_data": proposed,
        "status": "pending",
        # base_version pins this request to the product state it was
        # actually reviewed against — moderation_decide_change_request()
        # refuses to apply it (returning 'stale' instead) if the live
        # product's version has moved on since.
        "base_version": current.get("version", 1),
        "diff": {k: {"old": current.get(k), "new": raw_proposed.get(k)} for k in cls.changed_fields},
        "previous_request_id": previous_request_id,
    }).execute()
    request_id = res.data[0]["id"]

    if not cls.auto_approvable:
        return {
            "message": "Edit submitted for approval",
            "request_id": request_id,
            "auto_approved": False,
            "changed_fields": sorted(cls.changed_fields),
        }

    try:
        result = decide_change_request(request_id, "approved", actor_type="system", actor_id=None)
    except HTTPException as e:
        if e.status_code == 409:
            # The product changed (someone else's edit, or a delete) between
            # our read of `current` above and this atomic apply attempt.
            # Don't fail the seller's own request over a race they didn't
            # cause — just report it the same as any other non-auto-apply:
            # queued rather than applied. The request row itself was marked
            # 'stale' by the DB function rather than left 'pending', though,
            # so as-is this doesn't actually hand an admin anything
            # actionable — a real fix would re-classify against the fresh
            # product state and either retry or ask the seller to resubmit.
            # Flagged as a known gap rather than solved here.
            return {
                "message": "Edit submitted for approval",
                "request_id": request_id,
                "auto_approved": False,
                "changed_fields": sorted(cls.changed_fields),
            }
        raise
    return {
        "message": "Price decrease applied automatically",
        "request_id": request_id,
        "auto_approved": True,
        "changed_fields": sorted(cls.changed_fields),
        "new_version": result.get("new_version"),
    }


@router.delete("/products/{product_id}")
async def delete_my_product(product_id: str, seller=Depends(require_seller)):
    """A seller may take their own product off the storefront immediately —
    no admin approval needed to STOP selling something they own. This is a
    soft delete (is_active=False, deleted_at set): the row, its order
    history, and any past change requests survive untouched, and
    approval_status is deliberately left alone.

    Regression guard: this used to set approval_status='rejected' on
    delete, which made a seller's own takedown indistinguishable from an
    admin rejection in the moderation history. Now it's its own signal
    (deleted_at), matching how public visibility already treats it — see
    app/core/product_visibility.py.

    This is separate from admin-side hard deletion
    (product_deletion.delete_or_archive_product, used for admin deletes and
    for approving a bulk-delete request below) — those actually erase the
    row, so they still go through review; taking your own live listing down
    doesn't need to.
    """
    sb = get_supabase()
    prod = sb.table("products").select("id").eq("id", product_id).eq("seller_id", seller["id"]).execute()
    if not prod.data:
        raise HTTPException(status_code=404, detail="Product not found")

    sb.table("products").update({
        "is_active": False,
        "deleted_at": datetime.now(timezone.utc).isoformat(),
    }).eq("id", product_id).eq("seller_id", seller["id"]).execute()

    return {"message": "Product removed from the storefront"}


class SellerBulkDeleteIn(BaseModel):
    ids: list[str]


@router.post("/products/bulk-delete")
async def request_bulk_delete(payload: SellerBulkDeleteIn, seller=Depends(require_seller)):
    ids = clean_ids(payload.ids)
    if not ids:
        raise HTTPException(status_code=400, detail="No products selected")
    if len(ids) > MAX_BULK_DELETE:
        raise HTTPException(status_code=400, detail=f"Select at most {MAX_BULK_DELETE} products at a time")
    result = request_product_deletions(get_supabase(), seller["id"], ids)
    return {"message": f"{result['requested']} deletion request(s) sent for admin approval", **result}


@router.get("/orders")
async def get_my_orders(seller=Depends(require_seller), page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100)):
    sb = get_supabase()
    # BUGFIX x4 (x1-3 unchanged from before, x4 new):
    #  1. "price_at_time" -> "price_snapshot" (real column name, see
    #     schema.sql — same mistake as get_dashboard_stats above).
    #  2. "profiles!orders(user_id,full_name)" is not valid PostgREST
    #     syntax for a two-hop embed (order_items -> orders -> profiles);
    #     PostgREST can't resolve a relationship two tables away tacked on
    #     as a sibling like that. The customer's name always silently fell
    #     back to "Customer". Nesting profiles *inside* the orders embed
    #     is the correct way to reach it.
    #  3. products!inner(seller_id) needs to actually be selected for the
    #     .eq("products.seller_id", ...) filter below to be valid at all.
    #  4. order_items has no created_at column of its own (see
    #     schema.sql) — selecting/ordering by it errors outright against
    #     the real database ("column ... does not exist"), which a mocked
    #     test client can't catch since it doesn't validate against a
    #     real schema. Each order_item belongs to exactly one order, and
    #     that's the timestamp "most recent orders first" actually means
    #     here anyway — sorting via the embedded orders.created_at
    #     (foreign_table=) is both the fix and the more correct semantics.
    #
    # NEW: paginated — this was every order item this seller has ever
    # fulfilled, unbounded, on every page load.
    start = (page - 1) * page_size
    res = (
        sb.table("order_items")
        .select(
            "id,quantity,price_snapshot,seller_fulfillment_status,tracking_number,courier_name,"
            "orders(id,order_number,status,created_at,profiles(full_name)),"
            "products!inner(id,title,seller_id,product_images(url))",
            count="exact",
        )
        .eq("products.seller_id", seller["id"])
        .order("created_at", desc=True, foreign_table="orders")
        .range(start, start + page_size - 1)
        .execute()
    )

    orders = []
    for item in (res.data or []):
        order = item.get("orders") or {}
        customer = order.get("profiles") or {}
        orders.append({
            "order_item_id": item["id"],
            "order_id": order.get("id"),
            "order_number": order.get("order_number"),
            "product_title": item["products"]["title"],
            "product_image": item["products"]["product_images"][0]["url"] if item["products"].get("product_images") else None,
            "quantity": item["quantity"],
            "price": item["price_snapshot"],
            "customer_name": customer.get("full_name") or "Customer",
            "status": item["seller_fulfillment_status"],
            "tracking_number": item.get("tracking_number"),
            "courier_name": item.get("courier_name"),
            "created_at": order.get("created_at")
        })
    return {"items": orders, "total": res.count or 0, "page": page, "page_size": page_size}


# Order states in which a seller may mark an item packed for pickup. The order must have actually been PAID (payment_status), and
# must not have left the normal flow: a 'pending' order is only a stock
# reservation awaiting payment, and 'cancelled' / 'refunded' orders are
# dead — shipping them (or marking them delivered, which creates a payout)
# would send goods, or pay the seller, for money that was never collected
# or was returned to the customer.
FULFILLABLE_ORDER_STATUSES = frozenset({"paid", "processing", "shipped", "delivered"})


def _assert_order_paid_for_fulfillment(sb, order_id: str) -> None:
    """Raises 409 unless the order this item belongs to is paid and still
    live. Runs BEFORE any write (in particular before the seller_payouts
    insert), so a refused request changes nothing."""
    if not order_id:
        raise HTTPException(status_code=404, detail="Order not found")
    order = (
        sb.table("orders")
        .select("status,payment_status")
        .eq("id", order_id)
        .maybe_single()
        .execute()
    )
    if not order or not order.data:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.data.get("payment_status") != "paid":
        raise HTTPException(
            status_code=409,
            detail="This order hasn't been paid for yet, so it can't be fulfilled.",
        )
    if order.data.get("status") not in FULFILLABLE_ORDER_STATUSES:
        raise HTTPException(
            status_code=409,
            detail=f"This order is {order.data.get('status')} and can no longer be fulfilled.",
        )


def _clean_text(value, field: str, max_len: int = 100) -> str | None:
    """Optional free-text field from an untyped body: must be a string, trimmed,
    bounded. Tracking numbers and courier names end up in customer emails and
    in the courier-webhook lookup, so they are never stored unchecked."""
    if value is None or value == "":
        return None
    if not isinstance(value, str):
        raise HTTPException(status_code=400, detail=f"{field} must be text")
    value = value.strip()
    if len(value) > max_len:
        raise HTTPException(status_code=400, detail=f"{field} is too long (max {max_len} characters)")
    return value or None


@router.put("/orders/{order_item_id}/fulfill")
async def update_fulfillment(order_item_id: str, data: dict, seller=Depends(require_seller)):
    """A seller can only mark their item packed and ready for platform pickup.
    The JP's Best in Town operations team owns the delivery handoff and marks
    the item shipped; customers/couriers confirm delivery."""
    sb = get_supabase()
    new_status = data.get("status")

    if new_status == "shipped":
        raise HTTPException(
            status_code=403,
            detail="Delivery is managed by JP's Best in Town. Mark the item packed and ready for pickup.",
        )
    if new_status == "delivered":
        raise HTTPException(
            status_code=403,
            detail="Delivery is confirmed by the customer or courier, not by the seller.",
        )
    if new_status != "packed":
        raise HTTPException(status_code=400, detail="Sellers can only mark items packed and ready for pickup.")


    item = (
        sb.table("order_items")
        .select("id,order_id,seller_fulfillment_status,products!inner(seller_id)")
        .eq("id", order_item_id)
        .execute()
    )
    if not item.data or item.data[0]["products"]["seller_id"] != seller["id"]:
        raise HTTPException(status_code=404, detail="Order item not found")
    order_id = item.data[0]["order_id"]

    if item.data[0].get("seller_fulfillment_status") == "delivered":
        raise HTTPException(status_code=409, detail="This item has already been delivered.")

    # An item can only be fulfilled once its order is paid (and still live).
    _assert_order_paid_for_fulfillment(sb, order_id)

    update_data = {"seller_fulfillment_status": new_status}
    # Compare-and-swap: if the customer/courier confirmed delivery between our
    # read and this write, the write matches nothing instead of rewinding it.
    # (Matches on the status we just read rather than "!= delivered": a NOT-equal
    # filter skips rows whose status is NULL, and the column is nullable.)
    current_status = item.data[0].get("seller_fulfillment_status")
    write = sb.table("order_items").update(update_data).eq("id", order_item_id)
    write = write.is_("seller_fulfillment_status", "null") if current_status is None else write.eq("seller_fulfillment_status", current_status)
    res = write.execute()
    if not res.data:
        raise HTTPException(status_code=409, detail="This item was just updated by someone else. Please refresh.")

    _advance_order_rollup_status(sb, order_id)

    return {"message": f"Order marked as {new_status}"}


def _advance_order_rollup_status(sb, order_id: str) -> None:
    """Recomputes orders.status from the seller_fulfillment_status of every
    item on the order, and advances it if the items collectively imply
    more progress than the order currently shows.

    This is what makes a seller's fulfillment update "reflect globally":
    orders.status (what the customer's Orders page and OrderStatusStepper
    render) is no longer something only admin can move — it's a live
    rollup over every seller's shipment on a multi-seller order, same as
    Amazon deriving 'Fully-Shipped' from every seller's own shipment
    rather than one field a single seller controls.

    Deliberately conservative:
      - Only ever moves status FORWARD (uses reachable(), never a
        same-or-earlier target) — a seller updating item A can't undo
        progress implied by item B.
      - Only touches orders currently 'paid', 'processing', or 'shipped'.
        A 'pending' order hasn't been paid for yet; 'cancelled' and
        'refunded' are terminal/exception states an item update should
        never silently override.
      - Uses the same compare-and-swap pattern as the payment paths in
        orders.py: the UPDATE is scoped to .eq("status", current), so if
        admin (or another concurrent fulfillment update, e.g. two items
        from two different sellers finishing within moments of each
        other) already moved this order in between our read and write,
        this one quietly no-ops instead of clobbering that change.
    """
    order = sb.table("orders").select("status,shipped_at,delivered_at").eq("id", order_id).maybe_single().execute()
    if not order.data:
        return

    current = order.data["status"]
    if current not in ("paid", "processing", "shipped"):
        return

    items = sb.table("order_items").select("seller_fulfillment_status").eq("order_id", order_id).execute()
    statuses = [i["seller_fulfillment_status"] for i in (items.data or [])]

    target = compute_order_rollup_status(statuses)
    if target is None or target == current or not reachable(current, target):
        return

    updates = {"status": target}
    if target in ("shipped", "delivered") and not order.data.get("shipped_at"):
        updates["shipped_at"] = datetime.now(timezone.utc).isoformat()
    if target == "delivered" and not order.data.get("delivered_at"):
        updates["delivered_at"] = datetime.now(timezone.utc).isoformat()

    sb.table("orders").update(updates).eq("id", order_id).eq("status", current).execute()


@router.get("/earnings")
async def get_earnings(seller=Depends(require_seller)):
    sb = get_supabase()
    payouts = sb.table("seller_payouts").select("*").eq("seller_id", seller["id"]).order("created_at", desc=True).execute()
    return payouts.data or []


@router.get("/change-requests")
async def get_my_change_requests(seller=Depends(require_seller)):
    sb = get_supabase()
    res = sb.table("product_change_requests").select(
        "*,products(title)"
    ).eq("seller_id", seller["id"]).order("created_at", desc=True).execute()
    return res.data or []
