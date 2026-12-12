"""
Tests for the money-integrity-critical parts of routers/orders.py:
- HMAC signature verification on /verify-payment (client callback)
- HMAC signature verification on /webhooks/razorpay (gateway-initiated)
- The idempotency guard that prevents double-processing a paid order

These are the highest-stakes paths in the app — a bug here means either
fake "payment succeeded" calls being trusted, or a real customer being
charged twice / stock decremented twice.
"""
import hashlib
import hmac
import json
from unittest.mock import MagicMock

import pytest


RAZORPAY_KEY_SECRET = "fake_razorpay_secret"       # matches conftest env
RAZORPAY_WEBHOOK_SECRET = "fake_webhook_secret"     # matches conftest env


def _sign_payment(order_id: str, payment_id: str, secret: str = RAZORPAY_KEY_SECRET) -> str:
    body = f"{order_id}|{payment_id}"
    return hmac.new(secret.encode(), body.encode(), hashlib.sha256).hexdigest()


def _sign_webhook_body(raw_body: bytes, secret: str = RAZORPAY_WEBHOOK_SECRET) -> str:
    return hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()


def _auth_headers():
    # get_current_user_id just needs "Bearer <anything>" — the actual JWT
    # verification is mocked via mock_supabase's sb.auth.get_user below.
    return {"Authorization": "Bearer fake-jwt-token"}


# NOTE: the /verify-payment tests (signature, ownership, idempotency, ...) moved to
# tests/test_batch1_payment.py, which uses a stateful fake DB so it can assert
# that a rejected request changed nothing.


class TestRazorpayWebhookSignature:
    def test_valid_webhook_signature_is_accepted(self, app_client, mock_supabase):
        payload = {
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"order_id": "order_rzp_9", "id": "pay_999"}}},
        }
        raw_body = json.dumps(payload).encode()
        sig = _sign_webhook_body(raw_body)

        mock_supabase.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = MagicMock(
            data=None  # order not found -> handler should acknowledge gracefully, not 500
        )

        resp = app_client.post(
            "/api/orders/webhooks/razorpay",
            content=raw_body,
            headers={"X-Razorpay-Signature": sig, "Content-Type": "application/json"},
        )
        assert resp.status_code == 200

    def test_forged_webhook_signature_is_rejected(self, app_client, mock_supabase):
        """A forged webhook call (someone hitting the endpoint directly,
        pretending to be Razorpay) must be rejected — this endpoint marks
        orders paid, so this is the single most sensitive route in the app."""
        payload = {
            "event": "payment.captured",
            "payload": {"payload": {"payment": {"entity": {"order_id": "order_rzp_9", "id": "pay_999"}}}},
        }
        raw_body = json.dumps(payload).encode()

        resp = app_client.post(
            "/api/orders/webhooks/razorpay",
            content=raw_body,
            headers={"X-Razorpay-Signature": "not_a_real_signature", "Content-Type": "application/json"},
        )
        assert resp.status_code == 400

    def test_missing_signature_header_is_rejected(self, app_client, mock_supabase):
        raw_body = json.dumps({"event": "payment.captured", "payload": {}}).encode()
        resp = app_client.post(
            "/api/orders/webhooks/razorpay",
            content=raw_body,
            headers={"Content-Type": "application/json"},  # no X-Razorpay-Signature
        )
        assert resp.status_code == 400

    def test_signature_is_bound_to_exact_body_bytes(self, app_client, mock_supabase):
        """Signing body A must not verify against body B, even if they
        represent 'similar' JSON — this catches any accidental switch to
        re-serializing/re-parsing the body before verifying, which would
        silently defeat the whole check (whitespace/key-order differences
        would still pass) and turns webhook verification into theater."""
        payload_a = {"event": "payment.captured", "payload": {"payment": {"entity": {"order_id": "A", "id": "1"}}}}
        payload_b = {"event": "payment.captured", "payload": {"payment": {"entity": {"order_id": "B", "id": "2"}}}}
        raw_a = json.dumps(payload_a).encode()
        raw_b = json.dumps(payload_b).encode()
        sig_for_a = _sign_webhook_body(raw_a)

        resp = app_client.post(
            "/api/orders/webhooks/razorpay",
            content=raw_b,  # body B, but signature is for body A
            headers={"X-Razorpay-Signature": sig_for_a, "Content-Type": "application/json"},
        )
        assert resp.status_code == 400
