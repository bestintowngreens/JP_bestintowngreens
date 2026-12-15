"""Daily price update by SKU.

Reads a CSV with the columns `sku` and `sale_price` (required) and optionally
`mrp`. Only prices change. Names, images, categories, stock and everything else
on the product are left alone. Products are matched by SKU, and the file is
all-or-nothing: if any row is invalid, nothing is saved.
"""
from __future__ import annotations

import csv
import io
from decimal import Decimal, InvalidOperation
from typing import Any

from fastapi import HTTPException, UploadFile

from app.core.product_csv import CSV_MAX_BYTES, CSV_MAX_ROWS, _decode, read_csv_upload
from app.core.product_schema import MONEY_MAX
from app.core.supabase_client import get_supabase

REQUIRED_HEADERS = ("sku", "sale_price")
OPTIONAL_HEADERS = ("mrp",)


def _clean_header(value: str) -> str:
    return (value or "").strip().lower().replace(" ", "_")


def _parse_money(raw: str, field: str) -> Decimal:
    try:
        value = Decimal(raw.strip())
    except (InvalidOperation, AttributeError):
        raise ValueError(f"{field} must be a number, for example 66 or 66.50")
    if not value.is_finite() or value <= 0:
        raise ValueError(f"{field} must be greater than 0")
    if value > MONEY_MAX or value.as_tuple().exponent < -2:
        raise ValueError(f"{field} can have at most 2 decimals and must be under {MONEY_MAX}")
    return value


def parse_price_csv(content: bytes) -> list[dict[str, Any]]:
    """Validate the file and return one dict per data row: {row, sku, sale_price, mrp}.
    Raises HTTPException with a clear message for file-level problems. Row-level
    problems are collected and raised together so the admin fixes them in one go."""
    text = _decode(content)
    reader = csv.reader(io.StringIO(text, newline=""), strict=True)
    try:
        records = [r for r in reader]
    except csv.Error as exc:
        raise HTTPException(400, f"The file isn't valid CSV: {exc}")

    if not records or all(not c.strip() for c in records[0]):
        raise HTTPException(400, "The first row must be the header row (sku, sale_price, mrp)")

    headers = [_clean_header(h) for h in records[0]]
    if len(set(h for h in headers if h)) != len([h for h in headers if h]):
        raise HTTPException(400, "A column appears twice in the header row")
    missing = [h for h in REQUIRED_HEADERS if h not in headers]
    unknown = [h for h in headers if h and h not in REQUIRED_HEADERS + OPTIONAL_HEADERS]
    problems = []
    if missing:
        problems.append("Missing required column(s): " + ", ".join(missing))
    if unknown:
        problems.append("Unknown column(s): " + ", ".join(unknown) + ". This upload only accepts sku, sale_price and mrp")
    if problems:
        raise HTTPException(400, "; ".join(problems))

    data = [(i, r) for i, r in enumerate(records[1:], start=2) if any(c.strip() for c in r)]
    if not data:
        raise HTTPException(400, "The file has a header but no price rows")
    if len(data) > CSV_MAX_ROWS:
        raise HTTPException(400, f"Found {len(data)} rows, the maximum is {CSV_MAX_ROWS} per upload. Split the file.")

    rows: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    seen: dict[str, int] = {}
    for number, cells in data:
        values = {h: (cells[idx].strip() if idx < len(cells) else "") for idx, h in enumerate(headers) if h}
        sku = values.get("sku", "")
        try:
            if not sku:
                raise ValueError("sku is required")
            if sku in seen:
                raise ValueError(f"sku is repeated (also on row {seen[sku]})")
            seen[sku] = number
            sale = _parse_money(values.get("sale_price", ""), "sale_price")
            mrp = _parse_money(values["mrp"], "mrp") if values.get("mrp") else None
            if mrp is not None and sale > mrp:
                raise ValueError("sale_price cannot be higher than mrp")
            rows.append({"row": number, "sku": sku, "sale_price": sale, "mrp": mrp})
        except ValueError as exc:
            errors.append({"row": number, "sku": sku, "message": str(exc)})

    if errors:
        raise HTTPException(status_code=400, detail={"message": "Fix these rows and upload again. Nothing was changed.", "errors": errors})
    return rows


def apply_price_update(rows: list[dict[str, Any]], dry_run: bool, actor_id: str | None = None) -> dict[str, Any]:
    """Look up each SKU, check it exists and that the mrp rule holds against the
    stored mrp, then (unless dry_run) write the prices. All-or-nothing."""
    sb = get_supabase()
    skus = [r["sku"] for r in rows]
    found = (
        sb.table("products")
        .select("id, sku, title, mrp, sale_price, deleted_at")
        .in_("sku", skus)
        .execute()
        .data
        or []
    )
    by_sku = {p["sku"]: p for p in found}

    errors: list[dict[str, Any]] = []
    plan: list[dict[str, Any]] = []
    for r in rows:
        product = by_sku.get(r["sku"])
        if not product or product.get("deleted_at"):
            errors.append({"row": r["row"], "sku": r["sku"], "message": "No product with this SKU"})
            continue
        new_mrp = r["mrp"] if r["mrp"] is not None else Decimal(str(product["mrp"]))
        if r["sale_price"] > new_mrp:
            errors.append({"row": r["row"], "sku": r["sku"], "message": "sale_price cannot be higher than mrp"})
            continue
        plan.append({
            "id": product["id"],
            "sku": r["sku"],
            "title": product["title"],
            "old_sale_price": float(product["sale_price"]),
            "new_sale_price": float(r["sale_price"]),
            "mrp": float(new_mrp),
        })

    if errors:
        raise HTTPException(status_code=400, detail={"message": "Some SKUs need fixing. Nothing was changed.", "errors": errors})

    if not dry_run:
        for item in plan:
            update = {"sale_price": item["new_sale_price"], "mrp": item["mrp"], "price_changed_by": actor_id}
            sb.table("products").update(update).eq("id", item["id"]).execute()

    return {
        "dry_run": dry_run,
        "updated": 0 if dry_run else len(plan),
        "would_update": len(plan),
        "changes": [
            {"sku": p["sku"], "title": p["title"], "old_sale_price": p["old_sale_price"], "new_sale_price": p["new_sale_price"], "mrp": p["mrp"]}
            for p in plan
        ],
    }


async def price_update_from_upload(file: UploadFile, dry_run: bool, actor_id: str | None = None) -> dict[str, Any]:
    content = await read_csv_upload(file)
    rows = parse_price_csv(content)
    return apply_price_update(rows, dry_run=dry_run, actor_id=actor_id)
