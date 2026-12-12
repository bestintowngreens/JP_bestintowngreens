import uuid
from fastapi import UploadFile, HTTPException
from app.core.supabase_client import get_supabase
from app.core.file_sniff import sniff_content_type

# Storage bucket product photos are uploaded to, shared by both the seller
# and admin upload endpoints. Must exist in the Supabase project's Storage
# section and be set to "Public" (Storage > product-images > ⋮ > Make
# public) so the URLs this returns actually resolve without an auth token
# — nothing in this module creates the bucket for you.
PRODUCT_IMAGE_BUCKET = "product-images"
ALLOWED_IMAGE_CONTENT_TYPES = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5MB


async def upload_product_image(file: UploadFile, owner_folder: str) -> str:
    """Validate and upload a single product photo, returning its public
    URL. Shared by the seller and admin routers so the size/type rules
    and storage path scheme can't drift between the two — a rule change
    here (e.g. raising the size limit) applies to both automatically.

    owner_folder scopes where the file lands in the bucket (a seller's id
    for seller uploads, "admin" for admin uploads) purely for
    organization/debugging — it doesn't gate access by itself, the
    bucket's own public/private setting does that.
    """
    # The client-declared type is checked first purely as a fast, cheap
    # rejection before reading the body — it is NEVER trusted on its own.
    if file.content_type not in ALLOWED_IMAGE_CONTENT_TYPES:
        raise HTTPException(status_code=400, detail="Only JPG, PNG, or WEBP images are allowed")

    contents = await file.read()
    if len(contents) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="Image must be under 5MB")
    if not contents:
        raise HTTPException(status_code=400, detail="Empty file")

    # SECURITY FIX: the declared Content-Type header is attacker-controlled
    # (a client can label any byte stream "image/jpeg"). Previously that
    # header alone decided whether the upload was accepted AND what
    # Content-Type it was served back with from a PUBLIC bucket — so an
    # arbitrary file could be hosted on this domain under an image-looking
    # path. Sniff the actual bytes, exactly as app/core/seller_documents.py
    # already does for KYC uploads, and reject anything whose real content
    # doesn't match an allowed image type.
    actual = sniff_content_type(contents)
    if actual is None or actual not in ALLOWED_IMAGE_CONTENT_TYPES:
        raise HTTPException(status_code=400, detail="File contents don't match an allowed image type (JPG, PNG, or WEBP)")

    ext = ALLOWED_IMAGE_CONTENT_TYPES[actual]
    path = f"{owner_folder}/{uuid.uuid4().hex}.{ext}"

    sb = get_supabase()
    try:
        sb.storage.from_(PRODUCT_IMAGE_BUCKET).upload(
            # Serve back with the SNIFFED type, not the declared one — the
            # whole point of this fix is to stop the declared header from
            # deciding what content type attacker-controlled bytes get
            # served with.
            path, contents, file_options={"content-type": actual}
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Upload failed: {str(e)}")

    return sb.storage.from_(PRODUCT_IMAGE_BUCKET).get_public_url(path)
