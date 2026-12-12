"""The one CSV implementation — used by Admin CSV and Seller CSV alike.

* ``build_template_csv`` — the ONE downloadable template (both panels serve it).
* ``parse_csv``          — the ONE parser (size/row limits, encoding, malformed
                           input, header canonicalisation, unknown/duplicate
                           column detection).
* ``import_products_from_csv`` — parse → per-row canonical pipeline → results.
                           The caller only supplies the ``ActorContext``.
* ``export_products_csv`` — export using the same canonical headers so a file
                           exported from the admin panel can be imported again,
                           with spreadsheet-formula neutralisation.

Row numbers everywhere are spreadsheet row numbers: the header is row 1 and the
first product is row 2.
"""
from __future__ import annotations

import csv
import io
import logging
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from fastapi import HTTPException, UploadFile

from app.core.product_normalize import CSV_KEYS, canonical_key, is_blank
from app.core.product_pipeline import ReferenceData, prepare_product
from app.core.product_schema import (
    COLUMNS,
    CSV_HEADERS,
    CSV_MAX_BYTES,
    CSV_MAX_ROWS,
    OWNERSHIP_FIELDS,
    REQUIRED_CSV_HEADERS,
    ActorContext,
    FieldError,
    ProductInputError,
)
from app.core.product_service import create_product
from app.core.supabase_client import get_supabase

logger = logging.getLogger("jps.products.csv")

_FORMULA_LEADERS = ("=", "+", "-", "@", "\t", "\r")


# ---------------------------------------------------------------------------
# Template + export helpers
# ---------------------------------------------------------------------------


def csv_safe_cell(value: Any) -> Any:
    """Neutralise spreadsheet formula injection for text cells written to a CSV
    (OWASP): a leading = + - @ tab or CR is prefixed with an apostrophe so
    Excel/Sheets show it as text instead of evaluating it."""
    if isinstance(value, str) and value.startswith(_FORMULA_LEADERS):
        return "'" + value
    return value


def _write_csv(rows: list[list[Any]]) -> str:
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerows(rows)
    return out.getvalue()


_SECOND_EXAMPLE = {
    "title": "Onions 1 kg",
    "description": "Fresh red onions, sorted and packed",
    "category": "Vegetables",
    "brand": "Local farm",
    "unit_label": "kg",
    "pack_size": "1 kg",
    "slug": "onions-1kg",
    "mrp": "45",
    "sale_price": "38",
    "is_returnable": "false",
    "dispatch_hours": "12",
    "stock_total": "40",
    "image_urls": "https://example.com/img3.jpg",
}


def build_template_csv() -> str:
    """The single official template: canonical headers in canonical order plus two
    example rows. Served identically to admins and sellers."""
    first = {c.name: c.example for c in COLUMNS}
    # SKUs must be unique, and the template is imported more than once in tests
    # and by admins/sellers, so the example row leaves the sku blank.
    first["sku"] = ""
    rows = [list(CSV_HEADERS), [first[h] for h in CSV_HEADERS], [_SECOND_EXAMPLE.get(h, "") for h in CSV_HEADERS]]
    return _write_csv(rows)


def _fmt_number(value: Any) -> str:
    if value is None or value == "":
        return ""
    text = format(Decimal(str(value)).normalize(), "f")
    return text


def _fmt_bool(value: Any) -> str:
    return "" if value is None else ("true" if value else "false")


def export_products_csv() -> str:
    """All products in the canonical CSV format (re-importable)."""
    sb = get_supabase()
    products = sb.table("products").select("*").order("created_at", desc=True).execute().data or []
    category_slugs = {c["id"]: c["slug"] for c in (sb.table("categories").select("id, slug").execute().data or [])}
    images_by_product: dict[str, list[dict]] = {}
    for img in sb.table("product_images").select("product_id, url, sort_order").execute().data or []:
        images_by_product.setdefault(img["product_id"], []).append(img)

    rows: list[list[Any]] = [list(CSV_HEADERS)]
    for p in products:
        images = [i["url"] for i in sorted(images_by_product.get(p["id"], []), key=lambda i: i.get("sort_order") or 0)]
        row = {
            "title": p.get("title"),
            "description": p.get("description"),
            "category": category_slugs.get(p.get("category_id")) or "",
            "brand": p.get("brand"),
            "unit_label": p.get("unit_label"),
            "pack_size": p.get("pack_size"),
            "country_of_origin": p.get("country_of_origin"),
            "slug": p.get("slug"),
            "sku": p.get("sku"),
            "mrp": _fmt_number(p.get("mrp")),
            "sale_price": _fmt_number(p.get("sale_price")),
            "is_returnable": _fmt_bool(p.get("is_returnable")),
            "return_policy": p.get("return_policy"),
            "cod_available": _fmt_bool(p.get("cod_available")),
            "weight_kg": _fmt_number(p.get("weight_kg")),
            "shipping_charge": _fmt_number(p.get("shipping_charge")),
            "dispatch_hours": p.get("dispatch_hours"),
            "stock_total": p.get("stock_total"),
            "image_urls": "|".join(images),
        }
        rows.append([csv_safe_cell("" if row[h] is None else row[h]) for h in CSV_HEADERS])
    return _write_csv(rows)


# ---------------------------------------------------------------------------
# Parsing
# ---------------------------------------------------------------------------


@dataclass
class CsvRow:
    number: int                     # spreadsheet row number (header = 1)
    values: dict[str, str] | None   # canonical column -> raw text; None when the row itself is unreadable
    error: str | None = None


@dataclass
class ParsedCsv:
    headers: list[str]
    rows: list[CsvRow]


async def read_csv_upload(file: UploadFile) -> bytes:
    """Read an uploaded CSV with the size cap and a basic filename check."""
    name = (file.filename or "").lower()
    if name and not name.endswith(".csv"):
        raise HTTPException(400, "Please upload a .csv file")
    data = await file.read(CSV_MAX_BYTES + 1)
    if len(data) > CSV_MAX_BYTES:
        raise HTTPException(413, f"CSV file is too large (maximum {CSV_MAX_BYTES // (1024 * 1024)} MB)")
    return data


def _decode(content: bytes) -> str:
    if len(content) > CSV_MAX_BYTES:
        raise HTTPException(413, f"CSV file is too large (maximum {CSV_MAX_BYTES // (1024 * 1024)} MB)")
    if not content.strip():
        raise HTTPException(400, "The CSV file is empty")
    if b"\x00" in content:
        raise HTTPException(400, "This doesn't look like a text CSV file (it contains binary data)")
    try:
        return content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise HTTPException(400, "The file isn't valid UTF-8. In Excel choose Save As → \"CSV UTF-8 (Comma delimited)\".")


def _check_headers(raw_headers: list[str]) -> tuple[list[str | None], list[str]]:
    """-> (canonical header per column, None for blank-header columns; file-level problems)."""
    problems: list[str] = []
    canonical: list[str | None] = []
    seen: dict[str, str] = {}
    for original in raw_headers:
        if is_blank(original):
            canonical.append(None)
            continue
        key = canonical_key(original)
        if key in OWNERSHIP_FIELDS:
            problems.append(
                f"Column '{original.strip()}' is not allowed: product ownership is set from the logged-in account, not from the file"
            )
            canonical.append(None)
            continue
        if key not in CSV_KEYS:
            problems.append(f"Unknown column '{original.strip()}'. Download the template to see the supported columns")
            canonical.append(None)
            continue
        if key in seen:
            problems.append(f"Column '{key}' appears twice (as '{seen[key]}' and '{original.strip()}')")
            canonical.append(None)
            continue
        seen[key] = original.strip()
        canonical.append(key)
    missing = [h for h in REQUIRED_CSV_HEADERS if h not in seen]
    if missing:
        problems.append("Missing required column(s): " + ", ".join(missing))
    return canonical, problems


def parse_csv(content: bytes) -> ParsedCsv:
    """The one CSV parser for admin and seller imports. Raises HTTPException for
    file-level problems (size, encoding, malformed CSV, bad header, too many rows)."""
    text = _decode(content)
    reader = csv.reader(io.StringIO(text, newline=""), strict=True)

    records: list[list[str]] = []
    try:
        for record in reader:
            records.append(record)
            if len(records) > CSV_MAX_ROWS + 1 + 1000:  # stop reading absurd files early (blank-row padding etc.)
                break
    except csv.Error as exc:
        raise HTTPException(400, f"The file isn't valid CSV (near row {len(records) + 1}): {exc}")

    if not records or all(is_blank(c) for c in records[0]):
        raise HTTPException(400, "The first row must be the header row (column names)")

    canonical, problems = _check_headers(records[0])
    if problems:
        raise HTTPException(400, "; ".join(problems))

    data_records = [(i + 1, r) for i, r in enumerate(records[1:], start=1) if any(not is_blank(c) for c in r)]
    if not data_records:
        raise HTTPException(400, "The file has a header but no product rows")
    if len(data_records) > CSV_MAX_ROWS:
        raise HTTPException(400, f"Found {len(data_records)} product rows — the maximum is {CSV_MAX_ROWS} per upload. Split the file.")

    rows: list[CsvRow] = []
    for number, cells in data_records:
        extra = [c for c in cells[len(canonical):] if not is_blank(c)]
        values: dict[str, str] = {}
        error = None
        for index, key in enumerate(canonical):
            cell = cells[index] if index < len(cells) else ""
            if key is None:
                if not is_blank(cell):
                    error = "a value was found in a column that has no header"
                continue
            values[key] = cell.strip()
        if extra:
            error = "the row has more values than the header has columns (unquoted comma in a value?)"
        rows.append(CsvRow(number=number, values=None if error else values, error=error))
    return ParsedCsv(headers=[c for c in canonical if c], rows=rows)


# ---------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------


def _row_result(row: CsvRow, title: str, errors: list[FieldError]) -> dict[str, Any]:
    return {
        "row": row.number,
        "title": title,
        "success": False,
        "errors": [e.as_dict() for e in errors],
        "error": "; ".join(e.message for e in errors),
    }


def import_products_from_csv(content: bytes, actor: ActorContext) -> dict[str, Any]:
    """Create products from a CSV. Row-by-row (a bad row never blocks the good
    ones — the same behaviour both old importers had); every row goes through the
    canonical pipeline; nothing here knows or cares who the actor is."""
    parsed = parse_csv(content)
    refs = ReferenceData()
    _ = refs.categories  # fail the whole request (500) if reference data can't load, instead of once per row

    results: list[dict[str, Any]] = []
    seen_slugs: dict[str, int] = {}
    created = 0

    for row in parsed.rows:
        values = row.values or {}
        title = values.get("title", "")
        if row.error:
            results.append(_row_result(row, title, [FieldError("row", row.error)]))
            continue
        try:
            product, errors = prepare_product(values, actor, refs)
            if not errors and product.slug in seen_slugs:
                errors = [FieldError("slug", f"slug '{product.slug}' is repeated — it is already used by row {seen_slugs[product.slug]} of this file", product.slug)]
            if errors:
                results.append(_row_result(row, title, errors))
                continue
            made = create_product(product, actor)
            seen_slugs[product.slug] = row.number
            created += 1
            results.append({"row": row.number, "title": product.title, "success": True, "product_id": made.id, "slug": made.slug})
        except ProductInputError as exc:
            results.append(_row_result(row, title, exc.errors))
        except Exception:
            logger.exception("Unexpected error importing CSV row %s", row.number)
            results.append(_row_result(row, title, [FieldError("row", "Unexpected error — please try this row again")]))

    failed = len(results) - created
    verb = "created" if actor.is_admin else "submitted for approval"
    flat_errors: list[str] = []
    for r in results:
        for e in r.get("errors", []):
            suffix = f" (value: {e['value']})" if "value" in e else ""
            flat_errors.append(f"Row {r['row']} · {e['field']}: {e['message']}{suffix}")
    return {
        "message": f"{created} of {len(results)} products {verb}",
        "created": created,
        "failed": failed,
        "total": len(results),
        "results": results,
        "errors": flat_errors,
    }
