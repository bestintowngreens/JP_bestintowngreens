r"""Single source of truth for the order status state machine.

Used by both the customer-facing cancel endpoint (routers/orders.py) and
the admin order-management endpoint (routers/admin.py), so the two can
never drift into allowing different transitions for the same statuses —
before this module existed, each one had its own separate, hardcoded
rule.

Modeled on the Flipkart/Amazon-style order lifecycle:

    pending --> paid --> processing --> shipped --> delivered
       \          \            \
        \          \            \--> cancelled
         \          \--> cancelled
          \--> cancelled

    delivered --> refunded   (post-delivery return completing as a refund)
    cancelled --> refunded   (a cancelled order that had already been paid)
    refunded  --> (terminal, no further transitions)

Once an order is shipped, it can no longer be cancelled outright -
that's intentional and matches how Flipkart/Amazon work: after
dispatch, the path is a return/refund, not a cancellation, since the
item is already physically in transit.
"""

ORDER_STATUSES = {"pending", "paid", "processing", "shipped", "delivered", "cancelled", "refunded"}

# current_status -> set of statuses it's allowed to move to next.
ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "pending":    {"paid", "cancelled"},
    "paid":       {"processing", "cancelled"},
    "processing": {"shipped", "cancelled"},
    "shipped":    {"delivered"},
    "delivered":  {"refunded"},
    "cancelled":  {"refunded"},
    "refunded":   set(),
}

# Statuses a *customer* (not admin) is allowed to self-service cancel from.
# Kept separate from ALLOWED_TRANSITIONS because "can this status legally
# become cancelled" and "should a customer be allowed to trigger that
# themselves, without support/admin involvement" are different questions.
# Customers may cancel only until an item is packed. "processing" means every
# item is packed, so it is no longer cancellable by the customer.
CUSTOMER_CANCELLABLE_FROM = {"pending", "paid"}


def reachable(current: str, target: str) -> bool:
    """True if `target` can be reached from `current` via zero or more
    *legal* hops in ALLOWED_TRANSITIONS (BFS over the same graph
    assert_valid_transition checks a single hop against).

    Used for computed rollups (see compute_order_rollup_status below),
    where we want to jump an order straight to the status its items'
    fulfillment already implies — e.g. a fast seller can go
    pending->packed->shipped->delivered on an item between two polls of
    the order, and the order should be allowed to land on 'delivered'
    directly rather than being blocked because there's no single-hop
    'paid' -> 'delivered' edge. This still refuses anything that isn't a
    real forward path through the state machine (e.g. 'cancelled' ->
    'delivered' returns False), it just doesn't require walking there one
    hop per DB write.
    """
    if current == target:
        return True
    seen = {current}
    frontier = [current]
    while frontier:
        next_frontier = []
        for state in frontier:
            for neighbor in ALLOWED_TRANSITIONS.get(state, ()):
                if neighbor == target:
                    return True
                if neighbor not in seen:
                    seen.add(neighbor)
                    next_frontier.append(neighbor)
        frontier = next_frontier
    return False


# order_items.seller_fulfillment_status values, least to most advanced.
# Mirrors the check in seller.py's update_fulfillment (["packed","shipped",
# "delivered"]) plus the DB default "pending" for an item no seller has
# touched yet.
FULFILLMENT_STATUSES = ("pending", "packed", "shipped", "delivered")


def compute_order_rollup_status(item_statuses: list[str]) -> str | None:
    """Derives the order-level status implied by every item's
    seller_fulfillment_status — the multi-seller equivalent of Amazon
    showing an order as 'Items to Ship' vs 'Fully-Shipped' by looking at
    every seller's shipment, not one field a single seller can set.

    Returns None when there's nothing to roll up to (no items yet
    packed/shipped/delivered) — callers should leave the order's current
    status untouched in that case, not treat None as "downgrade it".

      - every item delivered         -> "delivered"
      - any item shipped or delivered (not all delivered) -> "shipped"
      - every item at least packed (none still "pending")  -> "processing"
      - otherwise (nothing packed yet)                     -> None
    """
    if not item_statuses:
        return None
    if all(s == "delivered" for s in item_statuses):
        return "delivered"
    if any(s in ("shipped", "delivered") for s in item_statuses):
        return "shipped"
    if all(s in ("packed", "shipped", "delivered") for s in item_statuses):
        return "processing"
    return None


def assert_valid_transition(current: str, target: str) -> None:
    """Raises ValueError with a clear message if `current -> target` isn't
    an allowed order-status transition. Callers should catch ValueError
    and turn it into an HTTPException(400, str(e)) — kept as a plain
    exception here so this module has no FastAPI dependency and can be
    unit tested or reused outside a request context.
    """
    if target not in ORDER_STATUSES:
        raise ValueError(f"'{target}' is not a recognized order status")
    allowed = ALLOWED_TRANSITIONS.get(current, set())
    if target not in allowed:
        raise ValueError(
            f"Cannot move an order from '{current}' to '{target}'. "
            f"Allowed next steps from '{current}': {sorted(allowed) or 'none — this is a terminal state'}"
        )
