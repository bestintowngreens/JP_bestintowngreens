"""Shared magic-byte file-type sniffing.

Extracted from app/core/seller_documents.py (which already did this
correctly for KYC uploads) so app/core/product_images.py can use the same
check instead of trusting the client-supplied Content-Type header, which
is fully attacker-controlled. See product_images.py's upload_product_image
for why this matters: a declared-type-only check lets a non-image file be
stored and served from a public bucket under an image-looking path.
"""


def sniff_content_type(data: bytes) -> str | None:
    """Identifies the real file type from its leading bytes, or None if
    it doesn't match any recognized signature. Never trust a client's
    declared Content-Type or filename extension to decide what gets
    stored — check the bytes themselves."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data.startswith(b"%PDF-"):
        return "application/pdf"
    return None
