"""Central place to report an exception you're deliberately NOT letting
crash the request. This app has ~14 `except Exception: pass`-style blocks
by design — an order confirmation email failing shouldn't fail the order
that already succeeded, a "notify the admin" call failing shouldn't fail
the thing it was notifying about. That's the right call. The problem is
those failures were previously completely invisible: if Brevo's API key
expired, or Razorpay started rejecting refund requests, nobody would find
out until a customer complained — possibly a customer who was owed money
and never got it (see the refund-failure path in orders.py, the single
most financially dangerous silent failure in this codebase before this
file existed).

capture() reports the exception to Sentry (if SENTRY_DSN is configured —
a no-op otherwise, safe to call in every environment including local dev)
WITHOUT re-raising, so call sites keep their original "don't let this
break the real operation" behavior. Only call this for failures an
operator should actually find out about — not for routine, expected
failures like an invalid login token or a caught race-condition retry
(see the two call sites in this codebase that deliberately do NOT use
this, with comments explaining why).
"""
import sentry_sdk


def capture(exc: Exception, **context) -> None:
    """Report exc to Sentry with extra key/value context (order_id,
    payment_id, whatever's relevant at the call site) tagged onto the
    event, so an operator looking at Sentry doesn't just see a bare
    stack trace with no idea which order/customer was affected."""
    with sentry_sdk.push_scope() as scope:
        for key, value in context.items():
            scope.set_extra(key, value)
        sentry_sdk.capture_exception(exc)
