"""Batch 1 / Item 3 — POST /seller/register/{seller_id}/documents.

An applicant has no login, so authorization is the signed, seller-bound
X-Application-Token returned by POST /seller/register. These tests prove the
endpoint is no longer an open storage drop: no token, someone else's token,
an expired token, too many files, oversized/fake/unsupported files are all
rejected WITHOUT anything being stored.
"""
import re
import time
import uuid

import pytest

from app.core import applicant_tokens, seller_documents
from app.core.config import settings
from tests.conftest import bearer

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 200
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 200
PDF = b"%PDF-1.4\n" + b"0" * 200
WEBP = b"RIFF\x00\x00\x00\x00WEBP" + b"\x00" * 100
SID_A = str(uuid.uuid4())
SID_B = str(uuid.uuid4())


@pytest.fixture(autouse=True)
def _fresh_bucket_cache(monkeypatch):
    monkeypatch.setattr(seller_documents, "_bucket_verified_private", False)


@pytest.fixture
def kyc(fake_db):
    fake_db.seed("sellers",
                 {"id": SID_A, "status": "pending", "user_id": None},
                 {"id": SID_B, "status": "pending", "user_id": None})
    return fake_db


def upload(client, sid=SID_A, token=None, data=JPEG, ctype="image/jpeg", name="pan.jpg", dtype="pan_card"):
    headers = {}
    if token is not None:
        headers["X-Application-Token"] = token
    return client.post(f"/api/seller/register/{sid}/documents?document_type={dtype}",
                       files={"file": (name, data, ctype)}, headers=headers)


def nothing_stored(db):
    return db.uploads == [] and db.rows("seller_documents") == []


class TestAuthorization:
    def test_no_token_is_rejected(self, client, kyc):
        r = upload(client)
        assert r.status_code == 401 and nothing_stored(kyc)

    def test_empty_and_garbage_tokens_are_rejected(self, client, kyc):
        for tok in ("", "x", "v1.1.2", "v1.notanumber.abc", "v2.9999999999.abc"):
            assert upload(client, token=tok).status_code == 401
        assert nothing_stored(kyc)

    def test_token_for_another_application_is_rejected(self, client, kyc):
        token_for_b = applicant_tokens.issue_applicant_upload_token(SID_B)
        r = upload(client, sid=SID_A, token=token_for_b)
        assert r.status_code == 401 and nothing_stored(kyc)

    def test_expired_token_is_rejected(self, client, kyc):
        old = applicant_tokens.issue_applicant_upload_token(SID_A, now=time.time() - 7200)
        assert upload(client, token=old).status_code == 401 and nothing_stored(kyc)

    def test_tampered_expiry_is_rejected(self, client, kyc):
        tok = applicant_tokens.issue_applicant_upload_token(SID_A)
        _, exp, sig = tok.split(".")
        forged = f"v1.{int(exp) + 999999}.{sig}"
        assert upload(client, token=forged).status_code == 401 and nothing_stored(kyc)

    def test_unknown_seller_with_a_syntactically_valid_token_is_404(self, client, kyc):
        ghost = str(uuid.uuid4())
        tok = applicant_tokens.issue_applicant_upload_token(ghost)
        assert upload(client, sid=ghost, token=tok).status_code == 404

    def test_non_uuid_seller_id_is_rejected_before_any_lookup(self, client, kyc):
        # (a literal "../" never even routes — the URL normalises to another path)
        assert upload(client, sid="not-a-uuid", token="v1.1.2").status_code == 401
        assert upload(client, sid="1; drop table sellers", token="v1.1.2").status_code == 401
        assert nothing_stored(kyc)

    def test_a_logged_in_users_bearer_token_is_not_a_substitute(self, client, kyc):
        kyc.tokens = {"tok-user": "some-user"}
        r = client.post(f"/api/seller/register/{SID_A}/documents?document_type=pan_card",
                        files={"file": ("a.jpg", JPEG, "image/jpeg")}, headers=bearer("tok-user"))
        assert r.status_code == 401 and nothing_stored(kyc)

    def test_application_no_longer_pending_cannot_receive_documents(self, client, kyc):
        kyc.tables["sellers"][0]["status"] = "rejected"
        tok = applicant_tokens.issue_applicant_upload_token(SID_A)
        assert upload(client, token=tok).status_code == 400 and nothing_stored(kyc)


class TestFileValidation:
    @pytest.fixture
    def tok(self):
        return applicant_tokens.issue_applicant_upload_token(SID_A)

    def test_valid_upload_is_accepted_and_stored_privately(self, client, kyc, tok):
        r = upload(client, token=tok)
        assert r.status_code == 200, r.text
        (up,) = kyc.uploads
        assert up["bucket"] == "seller-kyc-documents"
        assert re.fullmatch(rf"{SID_A}/pan_card_[0-9a-f]{{32}}\.jpg", up["path"])
        assert up["bytes"] == JPEG and up["opts"] == {"content-type": "image/jpeg"}
        (row,) = kyc.rows("seller_documents")
        assert row["seller_id"] == SID_A and row["storage_path"] == up["path"]

    @pytest.mark.parametrize("data,ctype,ext", [(PNG, "image/png", "png"), (PDF, "application/pdf", "pdf"), (WEBP, "image/webp", "webp")])
    def test_each_allowed_type_is_accepted(self, client, kyc, tok, data, ctype, ext):
        r = upload(client, token=tok, data=data, ctype=ctype, name=f"f.{ext}")
        assert r.status_code == 200 and kyc.uploads[0]["path"].endswith(f".{ext}")

    def test_unsupported_content_type_is_rejected(self, client, kyc, tok):
        r = upload(client, token=tok, data=b"hello", ctype="text/plain", name="a.txt")
        assert r.status_code == 400 and nothing_stored(kyc)

    @pytest.mark.parametrize("payload", [b"<html><script>alert(1)</script></html>", b"MZ\x90\x00" + b"\x00" * 100, b"GIF89a" + b"\x00" * 50])
    def test_spoofed_content_type_is_rejected_by_magic_bytes(self, client, kyc, tok, payload):
        # Header and extension both claim a JPEG; the bytes are not.
        r = upload(client, token=tok, data=payload, ctype="image/jpeg", name="pan.jpg")
        assert r.status_code == 400 and nothing_stored(kyc)

    def test_declared_type_must_match_actual_type(self, client, kyc, tok):
        r = upload(client, token=tok, data=PNG, ctype="image/jpeg", name="a.jpg")
        assert r.status_code == 400 and nothing_stored(kyc)

    def test_extension_is_never_trusted(self, client, kyc, tok):
        r = upload(client, token=tok, data=b"<?php ?>", ctype="image/png", name="shell.png")
        assert r.status_code == 400 and nothing_stored(kyc)

    def test_oversized_file_is_rejected(self, client, kyc, tok):
        big = JPEG + b"\x00" * (seller_documents.MAX_DOCUMENT_BYTES + 1)
        r = upload(client, token=tok, data=big)
        assert r.status_code == 400 and "10MB" in r.text and nothing_stored(kyc)

    def test_file_exactly_at_the_limit_is_accepted(self, client, kyc, tok):
        data = JPEG + b"\x00" * (seller_documents.MAX_DOCUMENT_BYTES - len(JPEG))
        assert upload(client, token=tok, data=data).status_code == 200

    def test_empty_file_is_rejected(self, client, kyc, tok):
        assert upload(client, token=tok, data=b"").status_code == 400 and nothing_stored(kyc)

    def test_unknown_document_type_is_rejected(self, client, kyc, tok):
        assert upload(client, token=tok, dtype="../../etc/passwd").status_code == 400 and nothing_stored(kyc)

    def test_filename_cannot_influence_storage_path(self, client, kyc, tok):
        r = upload(client, token=tok, name="../../../etc/passwd\x00.jpg")
        assert r.status_code == 200
        path = kyc.uploads[0]["path"]
        assert ".." not in path and "passwd" not in path and path.startswith(f"{SID_A}/")
        stored_name = kyc.rows("seller_documents")[0]["original_filename"]
        assert "/" not in stored_name and ".." not in stored_name and "\x00" not in stored_name

    def test_metadata_insert_failure_cleans_up_the_stored_file(self, client, kyc, tok, monkeypatch):
        import tests.fakes as fakes
        orig = fakes.FakeQuery.execute

        def boom(self):
            if self.table == "seller_documents" and self.op == "insert":
                raise RuntimeError("db down")
            return orig(self)

        monkeypatch.setattr(fakes.FakeQuery, "execute", boom)
        with pytest.raises(RuntimeError):
            upload(client, token=tok)
        assert kyc.removed == [kyc.uploads[0]["path"]]

    def test_public_bucket_is_refused(self, client, kyc, tok):
        kyc.bucket_public["seller-kyc-documents"] = True
        r = upload(client, token=tok)
        assert r.status_code == 503 and nothing_stored(kyc)


class TestCountAndRateLimits:
    def test_too_many_documents_is_rejected(self, client, kyc, monkeypatch):
        monkeypatch.setattr(settings, "KYC_MAX_DOCUMENTS_PER_SELLER", 3)
        tok = applicant_tokens.issue_applicant_upload_token(SID_A)
        for _ in range(3):
            assert upload(client, token=tok).status_code == 200
        r = upload(client, token=tok)
        assert r.status_code == 400 and "Maximum" in r.text
        assert len(kyc.uploads) == 3 and len(kyc.rows("seller_documents")) == 3

    def test_cap_is_per_application_not_global(self, client, kyc, monkeypatch):
        monkeypatch.setattr(settings, "KYC_MAX_DOCUMENTS_PER_SELLER", 1)
        assert upload(client, sid=SID_A, token=applicant_tokens.issue_applicant_upload_token(SID_A)).status_code == 200
        assert upload(client, sid=SID_B, token=applicant_tokens.issue_applicant_upload_token(SID_B)).status_code == 200

    def test_default_cap_is_twelve(self):
        assert settings.KYC_MAX_DOCUMENTS_PER_SELLER == 12

    def test_upload_endpoint_is_rate_limited_per_ip(self, client, kyc, monkeypatch):
        monkeypatch.setattr(settings, "KYC_MAX_DOCUMENTS_PER_SELLER", 1000)
        tok = applicant_tokens.issue_applicant_upload_token(SID_A)
        codes = [upload(client, token=tok).status_code for _ in range(12)]
        assert codes[:10] == [200] * 10
        assert 429 in codes[10:]

    def test_bad_token_attempts_also_count_against_the_limit(self, client, kyc):
        codes = [upload(client, token="v1.1.bad").status_code for _ in range(12)]
        assert 429 in codes


class TestRegisterIssuesToken:
    BODY = {"email": "New.Applicant@example.com", "business_name": "Biz", "phone": "9999999999",
            "address": "1 Road", "city": "Chennai", "state": "TN", "pincode": "600001"}

    def test_register_returns_a_token_that_works_only_for_that_application(self, client, kyc):
        r = client.post("/api/seller/register", json=self.BODY)
        assert r.status_code == 201, r.text
        body = r.json()
        sid, tok = body["seller_id"], body["upload_token"]
        assert body["upload_token_expires_in"] == settings.APPLICANT_UPLOAD_TOKEN_TTL_SECONDS
        assert upload(client, sid=sid, token=tok).status_code == 200      # register -> upload works
        assert upload(client, sid=SID_A, token=tok).status_code == 401     # not for anyone else

    def test_register_is_rate_limited(self, client, kyc):
        codes = []
        for i in range(12):
            codes.append(client.post("/api/seller/register", json={**self.BODY, "email": f"a{i}@example.com"}).status_code)
        assert codes[:10] == [201] * 10 and 429 in codes[10:]


class TestExistingFlowsStillWork:
    def test_logged_in_seller_upload_still_works_and_is_capped(self, client, kyc, monkeypatch):
        monkeypatch.setattr(settings, "KYC_MAX_DOCUMENTS_PER_SELLER", 2)
        kyc.tokens = {"tok-s": "user-s"}
        kyc.seed("sellers", {"id": SID_A + "x", "status": "approved", "user_id": "user-s", "email": "s@x.com"})
        approved = str(uuid.uuid4())
        kyc.tables["sellers"][-1]["id"] = approved
        def up():
            return client.post("/api/seller/me/documents?document_type=pan_card",
                               files={"file": ("a.jpg", JPEG, "image/jpeg")}, headers=bearer("tok-s"))
        assert up().status_code == 200 and up().status_code == 200
        assert up().status_code == 400

    def test_admin_can_still_get_signed_urls(self, client, kyc):
        kyc.tokens = {"tok-admin": "admin-1"}
        kyc.seed("admin_users", {"id": "admin-1"})
        tok = applicant_tokens.issue_applicant_upload_token(SID_A)
        assert upload(client, token=tok).status_code == 200
        r = client.get(f"/api/admin/sellers/{SID_A}", headers=bearer("tok-admin"))
        assert r.status_code == 200, r.text
        (doc,) = r.json()["documents"]
        assert doc["signed_url"].startswith("https://signed.example/seller-kyc-documents/")

    def test_non_admin_cannot_read_seller_documents(self, client, kyc):
        kyc.tokens = {"tok-user": "u1"}
        r = client.get(f"/api/admin/sellers/{SID_A}", headers=bearer("tok-user"))
        assert r.status_code == 403
