# JP's Best in Town backend test suite

Covers the three highest-stakes areas of the app — the places where a bug
means real money or real stock gets mishandled:

| File | What it guards |
|---|---|
| `test_order_state.py` | The order status state machine (`core/order_state.py`) — every allowed/disallowed transition, terminal states, and the customer-cancellable subset. Pure logic, no mocking. |
| `test_payment_security.py` | Razorpay HMAC signature verification on both `/verify-payment` (client callback) and `/webhooks/razorpay` (gateway-initiated) — forged signatures, mismatched bodies, and the idempotency guard that stops a double-paid-order from being processed twice. |
| `test_rate_limiting.py` | Confirms `app.state.limiter` and slowapi's exception handler/middleware are actually registered on the app, and that hitting `/api/auth/login` past its limit returns 429 (enforced) rather than 500 (misconfigured) or 200 (inert). This exists specifically because that wiring was previously missing — the whole rate limiter was silently inactive. |

| `test_product_creation.py` / `test_product_csv.py` | Product-creation unification: five-path consistency, canonical validation, seller ownership, identical Admin/Seller CSV, CSV safety. Use `tests/fake_supabase.py` (in-memory). |

| `test_f2_delivery_confirmation.py` | F-2: sellers cannot mark an item delivered; customer confirmation, the signed courier webhook, the daily stale-shipment sweep, and an admin manual override are the only ways, with exactly one payout. |
| `test_f3_coupon_per_customer.py` | F-3: the API around the per-customer coupon cap (early check, cart preview, race handling). The atomic guarantee itself is in `test_sql_atomicity_postgres.py::TestPerCustomerCouponCap`. |
| `test_verify_rls_postgres.py` | F-6: the post-setup guard `supabase/verify_no_public_policies.sql`, against a real Postgres (needs `JP's Best in Town_TEST_DATABASE_URL`). |

## Running

Everything runs offline against mocked Supabase/Razorpay — no real
credentials, no network calls, no Upstash instance needed.

```bash
cd backend
pip install -r requirements-dev.txt
pytest tests/ -v
```

## What's intentionally NOT covered yet

- OTP/trusted-device login flow end-to-end (mocking Supabase's `auth.admin`
  surface plus the Fernet-encrypted `pending_logins` round-trip is worth a
  dedicated pass rather than bolting onto this suite)
- Stock reservation race conditions under concurrency (`002_stock_reservation.sql`'s
  RPC logic lives in Postgres, not Python — this needs a test that runs
  against a real/local Supabase instance, not something mockable)
- Frontend (checkout timer, `usePendingActionExecutor`, cart sync)

Worth doing before going fully live, but these three files cover the
paths where a silent bug is most expensive: money moving, orders
changing state, and abuse protection working.
