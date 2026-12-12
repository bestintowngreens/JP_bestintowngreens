from pydantic_settings import BaseSettings
from typing import List


class Settings(BaseSettings):
    SUPABASE_URL: str
    SUPABASE_SERVICE_KEY: str  # server-side key, never exposed to frontend
    SERVICEABLE_PINCODES: str = ""  # comma-separated 6-digit PIN codes; empty means checkout is disabled
    RAZORPAY_KEY_ID: str = ""
    RAZORPAY_KEY_SECRET: str = ""
    RAZORPAY_WEBHOOK_SECRET: str = ""  # separate secret, set in Razorpay Dashboard > Webhooks
    COURIER_WEBHOOK_SECRET: str = ""   # shared HMAC-SHA256 secret for POST /api/orders/webhooks/courier (F-2). Empty = endpoint disabled (503)
    # F-2 safety net: an item can sit "shipped" forever if the customer never
    # taps "Confirm received" and no courier webhook is wired up, which would
    # otherwise mean its seller payout never gets queued at all. Set to 0 to
    # disable the sweep entirely (an admin can still deliver by hand).
    AUTO_CONFIRM_DELIVERY_DAYS: int = 14
    STOCK_RELEASE_SECRET: str = ""     # protects /release-expired-reservations from public calls; you invent this string yourself
    CRON_SECRET: str = ""              # auto-provisioned by Vercel when you add a `crons` entry to vercel.json — you don't set this one yourself
    BREVO_API_KEY: str = ""         # from Brevo dashboard: Settings > SMTP & API > API Keys
    BREVO_SENDER_EMAIL: str = ""    # must be a verified sender in your Brevo account — see Settings > Senders
    BREVO_SENDER_NAME: str = "JP's Best in Town"
    ADMIN_NOTIFY_EMAIL: str = ""   # where new-order emails get sent
    TOKEN_ENCRYPTION_KEY: str = ""  # Fernet key protecting temporarily-held session tokens — see app/core/crypto.py
    TRUSTED_DEVICE_COOKIE_NAME: str = "jpbt_device"
    TRUSTED_DEVICE_DAYS: int = 30
    SELLER_FIELD_ENCRYPTION_KEY: str = ""  # Fernet key for encrypting sellers.bank_account_number/pan_number/gst_number at rest
    # --- Phone OTP (signin/signup) via Supabase Auth + 2Factor SMS delivery ---
    SUPABASE_SMS_HOOK_SECRET: str = ""  # 'v1,whsec_...' — shown once when you create the Send SMS hook in Supabase Dashboard > Authentication > Hooks
    TWO_FACTOR_API_KEY: str = ""        # 2Factor.in dashboard > API key
    TWO_FACTOR_OTP_TEMPLATE: str = ""   # DLT-approved template name for OTP delivery (2Factor "SMS OTP" module, "send with your own OTP" mode) — text must match your DLT registration exactly
    # --- Order-lifecycle SMS (placed/shipped/delivered) — separate from the OTP path above ---
    TWO_FACTOR_TRANSACTIONAL_TEMPLATE: str = ""  # DLT-approved template name for order-update SMS
    TWO_FACTOR_SENDER_ID: str = ""               # your approved DLT sender ID (6-char alphanumeric, e.g. JPBT)
    # --- Product-creation business limits (see app/core/product_schema.py and PRODUCT_CREATION_ARCHITECTURE.md) ---
    # One place for every product-rule limit, so the admin form, seller form,
    # admin CSV, seller CSV and the JSON API can never disagree about them.
    # None of these existed before the product-creation unification; they are
    # deliberately generous starting points for the owner to tighten.
    PRODUCT_CSV_MAX_BYTES: int = 2 * 1024 * 1024     # 2 MB upload cap (200 rows is ~100-200 KB in practice)
    PRODUCT_CSV_MAX_ROWS: int = 200                  # Same cap the seller bulk endpoint already had
    PRODUCT_MAX_SHIPPING_CHARGE: int = 10000         # INR; per-product delivery charge upper bound (0 is always allowed)
    # --- Batch 1 security settings ---------------------------------------
    # Max KYC proof documents stored per seller/application (both the
    # pre-login applicant upload and the logged-in seller upload).
    KYC_MAX_DOCUMENTS_PER_SELLER: int = 12
    # --- Checkout abuse limits (POST /api/orders) -----------------------------
    # Creating an order reserves stock for RESERVATION_MINUTES before any
    # payment happens, so an unbounded checkout endpoint lets one account
    # lock up a whole catalog. These bound how much a single account can hold.
    # Set MAX_OPEN_PENDING_ORDERS to 0 to switch the open-order cap off.
    MAX_OPEN_PENDING_ORDERS: int = 3     # unpaid orders one customer may have in flight
    MAX_ORDER_LINES: int = 25            # distinct product lines per order
    MAX_QTY_PER_LINE: int = 10           # units of one product per order
    # Applicants have no account yet, so /seller/register hands back a
    # signed, seller-bound upload token. How long it stays valid:
    APPLICANT_UPLOAD_TOKEN_TTL_SECONDS: int = 3600
    # Optional dedicated HMAC secret for that token. If empty, one is
    # derived (domain-separated) from SUPABASE_SERVICE_KEY.
    APPLICANT_TOKEN_SECRET: str = ""
    # Which proxy sits in front of the app, for client-IP detection in
    # app/core/rate_limit.py. "" = auto (Vercel if the VERCEL env var is
    # set, otherwise none). Explicit values: "none", "vercel".
    TRUSTED_PROXY: str = ""
    # Optional comma-separated CIDRs that replace the built-in Cloudflare
    # edge ranges when deciding whether CF-Connecting-IP may be trusted.
    TRUSTED_PROXY_CIDRS: str = ""
    SENTRY_DSN: str = ""                   # error monitoring — see https://sentry.io
    UPSTASH_REDIS_URL: str = ""            # rediss://default:<password>@<endpoint>:<port> — from Upstash console, "Redis Connect" tab (TCP, not the REST URL). Backs the rate limiter across serverless instances; if unset, falls back to in-memory (per-instance only, see rate_limit.py)
    CORS_ORIGINS: List[str] = [
        "http://localhost:5173",
        "https://persu-ecom.vercel.app",
        "https://YOUR-DOMAIN.example",
        "https://YOUR-DOMAIN.example",
    ]

    class Config:
        env_file = ".env"


settings = Settings()