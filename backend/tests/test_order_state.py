"""
Unit tests for app.core.order_state — the single source of truth for which
order-status transitions are legal. Pure functions, no mocking needed.
"""
import pytest
from app.core.order_state import (
    assert_valid_transition,
    ALLOWED_TRANSITIONS,
    ORDER_STATUSES,
    CUSTOMER_CANCELLABLE_FROM,
)


class TestValidTransitions:
    @pytest.mark.parametrize(
        "current,target",
        [
            ("pending", "paid"),
            ("pending", "cancelled"),
            ("paid", "processing"),
            ("paid", "cancelled"),
            ("processing", "shipped"),
            ("processing", "cancelled"),
            ("shipped", "delivered"),
            ("delivered", "refunded"),
            ("cancelled", "refunded"),
        ],
    )
    def test_allowed_transition_does_not_raise(self, current, target):
        assert_valid_transition(current, target)  # should not raise


class TestInvalidTransitions:
    @pytest.mark.parametrize(
        "current,target",
        [
            ("pending", "shipped"),        # can't skip straight to shipped
            ("pending", "delivered"),      # can't skip to delivered
            ("shipped", "cancelled"),      # can't cancel after dispatch — must go through delivered/refund
            ("shipped", "processing"),     # no going backwards
            ("delivered", "shipped"),      # no going backwards
            ("delivered", "cancelled"),    # delivered items can't be "cancelled", only refunded
            ("refunded", "paid"),          # refunded is terminal
            ("refunded", "pending"),       # refunded is terminal
            ("cancelled", "paid"),         # cancelled can't be resurrected as paid directly
        ],
    )
    def test_disallowed_transition_raises(self, current, target):
        with pytest.raises(ValueError):
            assert_valid_transition(current, target)

    def test_refunded_is_fully_terminal(self):
        """Every other status has at least one allowed next step; refunded
        must have none — this is the one true dead end in the lifecycle."""
        assert ALLOWED_TRANSITIONS["refunded"] == set()

    def test_unrecognized_target_status_raises(self):
        with pytest.raises(ValueError, match="not a recognized order status"):
            assert_valid_transition("pending", "definitely_not_a_real_status")

    def test_unrecognized_current_status_has_no_allowed_transitions(self):
        # A garbage/unknown current status should not accidentally allow
        # anything — ALLOWED_TRANSITIONS.get(..., set()) should protect this.
        with pytest.raises(ValueError):
            assert_valid_transition("some_typo_status", "paid")


class TestStateMachineIntegrity:
    def test_every_transition_target_is_a_known_status(self):
        """Guards against a future edit introducing a typo'd target status
        that would silently never be reachable via assert_valid_transition's
        own validity check, but would corrupt the intended graph."""
        for current, targets in ALLOWED_TRANSITIONS.items():
            assert current in ORDER_STATUSES, f"'{current}' key not in ORDER_STATUSES"
            for t in targets:
                assert t in ORDER_STATUSES, f"'{t}' target from '{current}' not in ORDER_STATUSES"

    def test_customer_cancellable_states_can_actually_reach_cancelled(self):
        """CUSTOMER_CANCELLABLE_FROM is maintained separately from
        ALLOWED_TRANSITIONS on purpose (see module docstring), but it would
        be a real bug if it ever listed a status that the state machine
        itself doesn't permit moving to 'cancelled' from."""
        for status in CUSTOMER_CANCELLABLE_FROM:
            assert "cancelled" in ALLOWED_TRANSITIONS.get(status, set()), (
                f"CUSTOMER_CANCELLABLE_FROM includes '{status}', but the state "
                f"machine doesn't allow '{status}' -> 'cancelled'"
            )

    def test_shipped_is_not_customer_cancellable(self):
        """Explicit regression guard for the documented business rule:
        once shipped, a customer cannot self-service cancel."""
        assert "shipped" not in CUSTOMER_CANCELLABLE_FROM
