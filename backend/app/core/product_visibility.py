"""Single definition of "is this product visible to the public?".

Before this module the storefront list/search endpoints filtered on
is_active alone, the product-detail (PDP) endpoint filtered on nothing,
and add-to-cart/checkout only looked at is_active in one place. A product
that was hidden, unapproved, rejected or awaiting revision could still be
opened by slug or bought by id. Every public product read and every
"can this be bought?" check now goes through these two helpers so the rule
can only be changed here.

Rule: is_active = true AND approval_status = 'approved' AND deleted_at is null.

BUGFIX: `deleted_at` (added by supabase/migrations/006_moderation_integrity.sql
to give "this product was deleted" its own unambiguous signal, separate from
approval_status) was never added here, even though collections.py's embedded
product filter already checks it. In practice a soft-deleted product also
gets is_active=false (see seller.py's delete_my_product), so this was masked
for the ordinary delete path — but any future or admin-side path that sets
deleted_at without also flipping is_active would leak a "deleted" product
through list/search/PDP. This closes that gap and matches collections.py.
"""

PUBLIC_APPROVAL_STATUS = "approved"


def apply_public_visibility(query):
    """Adds the public-visibility filters to a PostgREST query builder on
    the `products` table."""
    return (
        query.eq("is_active", True)
        .eq("approval_status", PUBLIC_APPROVAL_STATUS)
        .is_("deleted_at", "null")
    )


def is_publicly_visible(product: dict | None) -> bool:
    """Same rule for a product row already in memory (needs is_active,
    approval_status and deleted_at to have been selected)."""
    if not product:
        return False
    return (
        product.get("is_active") is True
        and product.get("approval_status") == PUBLIC_APPROVAL_STATUS
        and product.get("deleted_at") is None
    )
