import logging
import uuid
from fastapi import UploadFile, HTTPException
from app.core.applicant_tokens import canonical_seller_id
from app.core.config import settings
from app.core.file_sniff import sniff_content_type
from app.core.supabase_client import get_supabase

logger = logging.getLogger("jps.kyc")

# Storage bucket seller KYC/verification proof documents are uploaded to
# (PAN card scan, GST certificate, bank proof, address proof). Unlike
# PRODUCT_IMAGE_BUCKET this must be created as a PRIVATE bucket in the
# Supabase project's Storage section — these are the actual proof
# documents behind fields the app already encrypts at rest
# (pan_number/gst_number/bank_account_number, see seller_crypto.py), so
# the files themselves must never be reachable by a public URL. Access is
# only ever through create_signed_url() (list_seller_documents below),
# which mints a short-lived link on demand for an authenticated admin.
SELLER_DOCUMENTS_BUCKET = "seller-kyc-documents"

ALLOWED_DOCUMENT_CONTENT_TYPES = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "application/pdf": "pdf",
}
MAX_DOCUMENT_BYTES = 10 * 1024 * 1024  # 10MB — PDFs of scanned docs run larger than product photos

# The KYC proof types the seller form collects. Kept as an allowlist so an
# upload can't be filed under an arbitrary/typo'd category that would then
# never show up under the right heading in the admin review drawer.
DOCUMENT_TYPES = {
    "pan_card": "PAN Card",
    "gst_certificate": "GST Certificate",
    "bank_proof": "Bank Proof (cancelled cheque / passbook)",
    "address_proof": "Address Proof",
}

# How long a signed URL admin opens from the review drawer stays valid.
SIGNED_URL_TTL_SECONDS = 600


def _safe_original_filename(name: str | None) -> str:
    """Display-only metadata: strip any directory part and control
    characters and cap the length. It is never used to build a path."""
    name = (name or "").replace("\\", "/").split("/")[-1]
    name = "".join(ch for ch in name if ch.isprintable()).strip()
    return name[:120] or "document"


_bucket_verified_private = False


def _assert_bucket_private(sb) -> None:
    """Fails closed if the KYC bucket has been made public. Verified
    positively once per process; if the lookup itself errors we log and
    carry on (the upload would fail anyway if Storage is down), but a
    bucket that is confirmed public is never written to."""
    global _bucket_verified_private
    if _bucket_verified_private:
        return
    try:
        bucket = sb.storage.get_bucket(SELLER_DOCUMENTS_BUCKET)
    except Exception:
        logger.warning("Could not verify that %s is private", SELLER_DOCUMENTS_BUCKET, exc_info=True)
        return
    is_public = bucket.get("public") if isinstance(bucket, dict) else getattr(bucket, "public", False)
    if is_public:
        logger.critical("KYC bucket %s is PUBLIC — refusing uploads", SELLER_DOCUMENTS_BUCKET)
        raise HTTPException(status_code=503, detail="Document uploads are temporarily unavailable")
    _bucket_verified_private = True


async def _read_bounded(file: UploadFile, limit: int) -> bytes:
    """Reads at most limit+1 bytes so an oversized upload is rejected
    without ever loading the whole thing into memory."""
    return await file.read(limit + 1)


async def upload_seller_document(seller_id: str, document_type: str, file: UploadFile) -> dict:
    """Validates and uploads one KYC proof file for a seller application,
    recording it in seller_documents. Returns the inserted row (without a
    signed URL — callers that need to display it immediately should call
    list_seller_documents afterward, which mints one).

    Callers are responsible for AUTHORIZING access to `seller_id` (applicant
    token or logged-in seller). This function enforces what the file itself
    must satisfy: type allowlist, magic bytes, size, per-seller count, and a
    fully server-generated storage path.
    """
    canonical_id = canonical_seller_id(seller_id)
    if canonical_id is None:
        raise HTTPException(status_code=404, detail="Application not found")
    seller_id = canonical_id

    if document_type not in DOCUMENT_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"document_type must be one of: {', '.join(DOCUMENT_TYPES)}",
        )
    declared = (file.content_type or "").split(";")[0].strip().lower()
    if declared not in ALLOWED_DOCUMENT_CONTENT_TYPES:
        raise HTTPException(status_code=400, detail="Only JPG, PNG, WEBP, or PDF files are allowed")

    sb = get_supabase()

    # Count cap first — cheap, and nothing has been read or stored yet.
    existing = sb.table("seller_documents").select("id", count="exact").eq("seller_id", seller_id).execute()
    existing_count = existing.count if existing.count is not None else len(existing.data or [])
    if existing_count >= settings.KYC_MAX_DOCUMENTS_PER_SELLER:
        raise HTTPException(
            status_code=400,
            detail=f"Maximum of {settings.KYC_MAX_DOCUMENTS_PER_SELLER} documents reached for this application",
        )

    contents = await _read_bounded(file, MAX_DOCUMENT_BYTES)
    if len(contents) > MAX_DOCUMENT_BYTES:
        raise HTTPException(status_code=400, detail="File must be under 10MB")
    if not contents:
        raise HTTPException(status_code=400, detail="Empty file")

    actual = sniff_content_type(contents)
    if actual is None or actual not in ALLOWED_DOCUMENT_CONTENT_TYPES:
        raise HTTPException(status_code=400, detail="Only JPG, PNG, WEBP, or PDF files are allowed")
    if actual != declared:
        raise HTTPException(status_code=400, detail="File contents don't match the declared file type")

    _assert_bucket_private(sb)

    ext = ALLOWED_DOCUMENT_CONTENT_TYPES[actual]
    path = f"{seller_id}/{document_type}_{uuid.uuid4().hex}.{ext}"

    try:
        sb.storage.from_(SELLER_DOCUMENTS_BUCKET).upload(
            path, contents, file_options={"content-type": actual}
        )
    except Exception:
        logger.exception("KYC document upload failed for seller %s", seller_id)
        raise HTTPException(status_code=500, detail="Upload failed. Please try again.")

    row = {
        "seller_id": seller_id,
        "document_type": document_type,
        "storage_path": path,
        "original_filename": _safe_original_filename(file.filename),
        "content_type": actual,
    }
    try:
        res = sb.table("seller_documents").insert(row).execute()
    except Exception:
        # Don't leave an orphaned file behind if the metadata row failed.
        try:
            sb.storage.from_(SELLER_DOCUMENTS_BUCKET).remove([path])
        except Exception:
            logger.warning("Could not clean up orphaned KYC file %s", path, exc_info=True)
        raise
    return res.data[0] if res.data else row


def list_seller_documents(seller_id: str) -> list[dict]:
    """Returns this seller's uploaded proof documents with a fresh
    short-lived signed URL on each, for the admin review drawer. Never
    returns a bare storage path — the bucket is private, so a path alone
    is useless to the frontend without a signed URL to go with it."""
    sb = get_supabase()
    res = (
        sb.table("seller_documents")
        .select("*")
        .eq("seller_id", seller_id)
        .order("uploaded_at", desc=True)
        .execute()
    )
    docs = res.data or []
    for doc in docs:
        try:
            signed = sb.storage.from_(SELLER_DOCUMENTS_BUCKET).create_signed_url(
                doc["storage_path"], SIGNED_URL_TTL_SECONDS
            )
            doc["signed_url"] = signed.get("signedURL") or signed.get("signedUrl")
        except Exception:
            doc["signed_url"] = None
    return docs
