"""Product deletion, in one place.

* ``delete_or_archive_product`` — used for every admin delete (single, bulk) and
  for the admin approval of a seller's deletion request. A product that has
  order history can't be erased (order_items.product_id is ON DELETE NO ACTION,
  and past orders must stay intact), so it is *archived* instead: unpublished and
  marked rejected — the same state the old seller "Remove" button produced.
  Everything else is erased for real (images, collection rows, cart/wishlist
  rows and change requests cascade).
* ``request_product_deletions`` — the seller side: a seller never deletes
  directly; each owned product gets a pending ``change_type = "delete"`` request
  that an admin approves (product erased) or rejects (product untouched).
"""
from __future__ import annotations

from typing import Any

MAX_BULK_DELETE = 200


def clean_ids(ids: Any) -> list[str]:
    if not isinstance(ids, list) or not ids:
        return []
    out: list[str] = []
    for i in ids:
        if isinstance(i, str) and i.strip() and i.strip() not in out:
            out.append(i.strip())
    return out


def delete_or_archive_product(sb: Any, product_id: str) -> str:
    """-> "deleted" | "archived" | "not_found"."""
    found = sb.table("products").select("id").eq("id", product_id).execute().data or []
    if not found:
        return "not_found"
    has_orders = sb.table("order_items").select("id").eq("product_id", product_id).limit(1).execute().data or []
    if has_orders:
        sb.table("products").update({"is_active": False, "approval_status": "rejected"}).eq("id", product_id).execute()
        return "archived"
    sb.table("products").delete().eq("id", product_id).execute()
    return "deleted"


def bulk_delete_or_archive(sb: Any, ids: list[str]) -> dict[str, Any]:
    results = []
    for pid in ids:
        try:
            outcome = delete_or_archive_product(sb, pid)
        except Exception:
            outcome = "failed"
        results.append({"id": pid, "outcome": outcome})
    count = lambda o: sum(1 for r in results if r["outcome"] == o)  # noqa: E731
    return {
        "deleted": count("deleted"),
        "archived": count("archived"),
        "not_found": count("not_found"),
        "failed": count("failed"),
        "results": results,
    }


def request_product_deletions(sb: Any, seller_id: str, ids: list[str]) -> dict[str, Any]:
    """Create one pending delete request per owned product (skipping ones already awaiting deletion)."""
    owned = sb.table("products").select("id").eq("seller_id", seller_id).in_("id", ids).execute().data or []
    owned_ids = {r["id"] for r in owned}
    pending = (
        sb.table("product_change_requests")
        .select("product_id")
        .eq("seller_id", seller_id)
        .eq("change_type", "delete")
        .eq("status", "pending")
        .in_("product_id", ids)
        .execute()
        .data
        or []
    )
    already = {r["product_id"] for r in pending}
    results = []
    for pid in ids:
        if pid not in owned_ids:
            results.append({"id": pid, "outcome": "not_found"})
        elif pid in already:
            results.append({"id": pid, "outcome": "already_requested"})
        else:
            sb.table("product_change_requests").insert(
                {"product_id": pid, "seller_id": seller_id, "change_type": "delete", "proposed_data": {}, "status": "pending"}
            ).execute()
            results.append({"id": pid, "outcome": "requested"})
    count = lambda o: sum(1 for r in results if r["outcome"] == o)  # noqa: E731
    return {"requested": count("requested"), "already_requested": count("already_requested"), "not_found": count("not_found"), "results": results}
