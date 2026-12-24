"""Admin tools to create customer accounts, one at a time or from a CSV file.

Each customer gets a sign-in account (email, with a random password nobody knows) and a profile row.
With send_invite on, Supabase emails them a link to set their own password.
"""
import csv
import io
import re
import secrets
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

from app.core.roles import require_admin
from app.core.supabase_client import get_supabase

router = APIRouter(dependencies=[Depends(require_admin)])

MAX_IMPORT_ROWS = 500
MAX_IMPORT_BYTES = 1_000_000
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
TEMPLATE = "full_name,email,phone\nRavi Kumar,ravi@example.com,9876543210\n"


def _clean_email(value: str) -> str:
    value = (value or "").strip().lower()
    if not EMAIL_RE.match(value):
        raise ValueError("Enter a valid email address.")
    return value


def _clean_phone(value: Optional[str]) -> Optional[str]:
    """Indian mobile numbers: 10 digits, or 12 digits starting with 91. Stored as +91XXXXXXXXXX."""
    digits = re.sub(r"\D", "", value or "")
    if not digits:
        return None
    if len(digits) == 10:
        digits = "91" + digits
    if len(digits) != 12 or not digits.startswith("91"):
        raise ValueError("Enter a 10-digit mobile number.")
    return "+" + digits


def _create_one(sb, full_name: str, email: str, phone: Optional[str], send_invite: bool) -> str:
    """Returns 'created' or 'exists'. If the profile can't be saved, the new sign-in account is removed again."""
    password = secrets.token_urlsafe(16)
    try:
        res = sb.auth.admin.create_user({
            "email": email,
            "password": password,
            "email_confirm": True,
            "user_metadata": {"full_name": full_name},
        })
        user_id = res.user.id
    except Exception as err:
        text = str(err).lower()
        if "already" in text and "regist" in text:
            return "exists"
        raise

    try:
        sb.table("profiles").upsert(
            {"id": user_id, "full_name": full_name, "email": email, "phone": phone, "role": "customer"},
            on_conflict="id",
        ).execute()
    except Exception:
        sb.auth.admin.delete_user(user_id)
        raise

    if send_invite:
        sb.auth.reset_password_for_email(email)
    return "created"


class CustomerIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=80)
    email: str = Field(min_length=5, max_length=120)
    phone: Optional[str] = Field(default=None, max_length=20)
    send_invite: bool = True


@router.post("", status_code=201)
def create_customer(body: CustomerIn):
    try:
        email = _clean_email(body.email)
        phone = _clean_phone(body.phone)
    except ValueError as err:
        raise HTTPException(400, str(err))
    try:
        outcome = _create_one(get_supabase(), body.full_name.strip(), email, phone, body.send_invite)
    except Exception:
        raise HTTPException(400, "Couldn't create that account. The phone number may already belong to another customer.")
    if outcome == "exists":
        raise HTTPException(409, "A customer with this email already has an account.")
    return {"ok": True, "email": email}


@router.get("/template.csv")
def customer_template():
    return PlainTextResponse(
        TEMPLATE,
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="customers-template.csv"'},
    )


@router.post("/import")
async def import_customers(file: UploadFile = File(...), send_invite: bool = True):
    raw = await file.read()
    if len(raw) > MAX_IMPORT_BYTES:
        raise HTTPException(400, "That file is over 1 MB. Split it into smaller files.")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(400, "Save the file as CSV (UTF-8) and try again.")

    reader = csv.DictReader(io.StringIO(text))
    columns = {(name or "").strip().lower() for name in (reader.fieldnames or [])}
    if not {"full_name", "email"} <= columns:
        raise HTTPException(400, "The file needs full_name and email columns. Download the template to start.")
    rows = [{(k or "").strip().lower(): (v or "").strip() for k, v in r.items()} for r in reader]
    rows = [r for r in rows if any(r.values())]
    if not rows:
        raise HTTPException(400, "The file has no customers in it.")
    if len(rows) > MAX_IMPORT_ROWS:
        raise HTTPException(400, f"Import up to {MAX_IMPORT_ROWS} customers at a time.")

    sb = get_supabase()
    results = []
    seen = set()
    for line, row in enumerate(rows, start=2):
        name = row.get("full_name", "")
        raw_email = row.get("email", "")
        try:
            if len(name) < 2:
                raise ValueError("Name is missing.")
            email = _clean_email(raw_email)
            if email in seen:
                raise ValueError("Repeated in this file.")
            seen.add(email)
            phone = _clean_phone(row.get("phone"))
        except ValueError as err:
            results.append({"line": line, "email": raw_email, "status": "error", "message": str(err)})
            continue
        try:
            outcome = _create_one(sb, name[:80], email, phone, send_invite)
        except Exception:
            results.append({"line": line, "email": email, "status": "error",
                            "message": "Couldn't create this one. The phone number may already belong to another customer."})
            continue
        if outcome == "exists":
            results.append({"line": line, "email": email, "status": "skipped", "message": "Already has an account."})
        else:
            results.append({"line": line, "email": email, "status": "created", "message": "Created."})

    summary = {
        "created": sum(1 for r in results if r["status"] == "created"),
        "skipped": sum(1 for r in results if r["status"] == "skipped"),
        "errors": sum(1 for r in results if r["status"] == "error"),
    }
    return {"summary": summary, "results": results}
