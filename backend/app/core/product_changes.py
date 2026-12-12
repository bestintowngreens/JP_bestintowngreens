"""Server-side classification of a seller's product edit request.

Why this exists: the seller edit endpoint used to trust a client-supplied
`change_type`. A seller could send `change_type="price_change"` together
with a changed title/shipping/stock and have the whole payload written to
the live product without moderation. The client label is now ignored
entirely — the server compares the proposed values with the product's
current values, works out which fields ACTUALLY changed, and decides
auto-approval from that alone.

The one and only auto-approvable change is a lower `sale_price` where
nothing else changed. Everything else (any other field, any unknown key,
any related-table change such as images) needs moderation.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation

from app.core.product_fields import PRODUCT_TABLE_FIELDS

# Related-table keys a seller may send. Compared against the live
# related rows; anything else that is not a products column is an
# unknown/protected key and always counts as a change.
RELATED_FIELDS = {"image_urls"}

_NUMERIC_FIELDS = {"mrp", "sale_price", "weight_kg", "shipping_charge"}
_INT_FIELDS = {"stock_total", "stock_remaining", "dispatch_hours"}

# products.approval_status value that means "live/approved". Only an
# approved product may have a price change auto-applied.
APPROVED = "approved"


@dataclass
class EditClassification:
    changed_fields: set[str] = field(default_factory=set)
    auto_approvable: bool = False
    new_sale_price: float | None = None
    old_sale_price: float | None = None

    @property
    def change_type(self) -> str:
        """Server-derived label stored on the change request. Never the
        client's claim."""
        return "price_change" if self.changed_fields == {"sale_price"} else "edit"


def _to_decimal(value) -> Decimal | None:
    if isinstance(value, bool) or value is None:
        return None
    if not isinstance(value, (int, float, Decimal, str)):
        return None
    try:
        d = Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        return None
    return d if d.is_finite() else None


def _blank(value) -> bool:
    return value is None or (isinstance(value, str) and value.strip() == "")


def _scalar_equal(name: str, current, proposed) -> bool:
    if name in _NUMERIC_FIELDS or name in _INT_FIELDS:
        a, b = _to_decimal(current), _to_decimal(proposed)
        return a is not None and b is not None and a == b
    if isinstance(current, bool) or isinstance(proposed, bool):
        return isinstance(current, bool) and isinstance(proposed, bool) and current == proposed
    if _blank(current) and _blank(proposed):
        return True
    return current == proposed


def _related_equal(name: str, current, proposed) -> bool:
    if current is None:
        return False
    if name == "image_urls":
        return isinstance(proposed, list) and list(current) == list(proposed)
    return False


def compute_changed_fields(current: dict, proposed: dict, related: dict | None = None) -> set[str]:
    """Which keys of `proposed` genuinely differ from the live product.

    - keys in PRODUCT_TABLE_FIELDS: compared to the live column value
    - keys in RELATED_FIELDS: compared to `related[key]` (live rows); if the
      live rows weren't supplied the key is treated as changed
    - any other key (is_active, approval_status, seller_id, id, ...): not an
      editable field at all -> always counts as changed (never auto-approved)
    """
    related = related or {}
    changed: set[str] = set()
    for key, new in proposed.items():
        if key in PRODUCT_TABLE_FIELDS:
            if key not in current or not _scalar_equal(key, current.get(key), new):
                changed.add(key)
        elif key in RELATED_FIELDS:
            if not _related_equal(key, related.get(key), new):
                changed.add(key)
        else:
            changed.add(key)
    return changed


def needs_related_rows(proposed: dict) -> set[str]:
    return {k for k in proposed if k in RELATED_FIELDS}


def classify_product_edit(current: dict, proposed: dict, related: dict | None = None) -> EditClassification:
    """Decide, from server-side data only, whether this edit may be
    auto-approved. `current` is the live products row."""
    changed = compute_changed_fields(current, proposed, related)
    result = EditClassification(changed_fields=changed)

    if changed != {"sale_price"}:
        return result
    if current.get("approval_status") != APPROVED:
        return result

    new = _to_decimal(proposed.get("sale_price"))
    old = _to_decimal(current.get("sale_price"))
    mrp = _to_decimal(current.get("mrp"))
    if new is None or old is None or mrp is None:
        return result
    # A genuine reduction, still a sane price, and never above MRP.
    if not (Decimal(0) < new < old and new <= mrp):
        return result

    result.auto_approvable = True
    result.new_sale_price = float(new)
    result.old_sale_price = float(old)
    return result
