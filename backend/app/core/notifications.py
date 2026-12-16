import html as _html

import requests
from app.core.config import settings

def _e(value) -> str:
    """HTML-escape a value before it goes into an email body. Product titles,
    business names, tracking numbers and customer text are all typed by users."""
    return _html.escape("" if value is None else str(value))


BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email"


def _send_brevo_email(to_email: str, to_name: str | None, subject: str, html: str) -> None:
    """Single shared sender for every transactional email in the app —
    all three notification functions below call this instead of each
    hitting the Brevo API independently, so there's one place to fix if
    the provider or payload shape ever changes again.

    Requires BREVO_API_KEY and BREVO_SENDER_EMAIL to be set. The sender
    email MUST be a verified sender in your Brevo account (Brevo rejects
    sends from unverified addresses) — see Settings > Senders in the
    Brevo dashboard.

    Raises on any failure (missing config, network error, non-2xx from
    Brevo) rather than swallowing it — callers that consider their email
    "nice to have" (order confirmations, admin alerts) already wrap their
    calls in try/except at the call site in orders.py. The one caller
    that CANNOT treat this as optional — send_otp_email, since a failed
    send means the person has no way to ever get their code — relies on
    this raising to know the send genuinely didn't happen, rather than
    silently reporting success.
    """
    if not settings.BREVO_API_KEY or not settings.BREVO_SENDER_EMAIL:
        raise RuntimeError("Brevo is not configured (missing BREVO_API_KEY or BREVO_SENDER_EMAIL)")

    resp = requests.post(
        BREVO_ENDPOINT,
        headers={
            "api-key": settings.BREVO_API_KEY,
            "accept": "application/json",
            "content-type": "application/json",
        },
        json={
            "sender": {"name": settings.BREVO_SENDER_NAME, "email": settings.BREVO_SENDER_EMAIL},
            "to": [{"email": to_email, **({"name": to_name} if to_name else {})}],
            "subject": subject,
            "htmlContent": html,
        },
        timeout=10,
    )
    if resp.status_code >= 400:
        # requests' raise_for_status() only gives a generic "401 Client
        # Error" string — Brevo's actual response body almost always
        # contains the real reason (e.g. "key_not_found", "unauthorized",
        # or an account-not-activated message), which is what actually
        # matters for diagnosing this. Surface that instead of the
        # generic wrapper.
        raise RuntimeError(f"Brevo API error {resp.status_code}: {resp.text}")


def send_otp_email(to_email: str, otp_code: str):
    """Sends the 6-digit verification code for the trusted-device login
    flow. Unlike the other notification functions, a failure here is NOT
    safe to swallow — the caller (auth.py) deliberately lets this raise,
    since without the email the person has no way to receive their code
    at all.
    """
    html = f"""
    <h2>Your DailyGrabs verification code</h2>
    <p style="font-size:28px;font-weight:bold;letter-spacing:4px;">{otp_code}</p>
    <p>This code expires in 10 minutes. If you didn't request this, you can safely ignore this email.</p>
    """
    _send_brevo_email(to_email, None, f"{otp_code} is your DailyGrabs verification code", html)


def _item_li(item: dict) -> str:
    """One order line. A pack line also lists what is inside it."""
    base = f"<li>{_e(item['title_snapshot'])} × {item['quantity']} — ₹{item['price_snapshot']}"
    contents = item.get("pack_contents") or []
    if contents:
        names = ", ".join(_e(c["title"]) for c in contents)
        base += f"<br><small>Includes: {names}. Amounts are approximate.</small>"
    return base + "</li>"


def send_new_order_email(order: dict, order_items: list[dict]):
    """Emails the admin when an order is confirmed paid.
    Failure here should never break checkout — always call this in a try/except.
    """
    if not settings.ADMIN_NOTIFY_EMAIL:
        return

    items_html = "".join(
        _item_li(item)
        for item in order_items
    )

    html = f"""
    <h2>New order on DailyGrabs</h2>
    <p><strong>Order Number:</strong> {order.get('order_number') or order['id']}</p>
    <p><strong>Total:</strong> ₹{order['total']}</p>
    <ul>{items_html}</ul>
    <p>Check the Supabase dashboard for full order and shipping details.</p>
    """

    _send_brevo_email(settings.ADMIN_NOTIFY_EMAIL, None, f"New order — ₹{order['total']}", html)


def send_seller_approved_email(to_email: str, business_name: str, temp_password: str | None):
    """Sent when an admin approves a seller application. Previously
    admin_sellers.py's /approve endpoint just returned the temp password in
    the API response and assumed a human would copy-paste it to the seller
    manually — there was no actual email. That's a real gap once approvals
    aren't happening one at a time by the same person who built this.
    Failure here should never block the approval itself — call in try/except.
    """
    if temp_password:
        credentials_html = f"""
        <p>Your login email: <strong>{to_email}</strong></p>
        <p>Temporary password: <strong>{_e(temp_password)}</strong></p>
        <p>Please log in and change this password immediately from your seller settings page.</p>
        """
    else:
        credentials_html = "<p>You can log in with your existing DailyGrabs account.</p>"

    html = f"""
    <h2>Your DailyGrabs seller application has been approved!</h2>
    <p>Congratulations, {_e(business_name)} — you're now an approved seller on DailyGrabs.</p>
    {credentials_html}
    <p>Once logged in, you can start listing products from your seller dashboard.</p>
    """
    _send_brevo_email(to_email, business_name, "Your DailyGrabs seller application is approved", html)


def send_seller_rejected_email(to_email: str, business_name: str, admin_notes: str = ""):
    """Sent when an admin rejects a seller application. Failure here should
    never block the rejection itself — call in try/except."""
    notes_html = f"<p><strong>Reason:</strong> {_e(admin_notes)}</p>" if admin_notes else ""
    html = f"""
    <h2>Update on your DailyGrabs seller application</h2>
    <p>Thanks for your interest in selling on DailyGrabs, {_e(business_name)}. After review, we're
    not able to approve your application at this time.</p>
    {notes_html}
    <p>If you believe this was a mistake, reply to this email and we'll take another look.</p>
    """
    _send_brevo_email(to_email, business_name, "Update on your DailyGrabs seller application", html)


def send_seller_info_requested_email(to_email: str, business_name: str, admin_notes: str, requested_fields: list[str]):
    """Sent when an admin requests more documentation/clarification before
    approving a seller. Failure here should never block the request itself
    — call in try/except."""
    fields_html = (
        f"<p><strong>Specifically needed:</strong> {', '.join(_e(f) for f in requested_fields)}</p>"
        if requested_fields else ""
    )
    html = f"""
    <h2>We need a bit more information</h2>
    <p>Hi {_e(business_name)}, before we can approve your DailyGrabs seller application we need
    a little more information from you.</p>
    <p>{_e(admin_notes)}</p>
    {fields_html}
    <p>Reply to this email with the details and we'll continue the review.</p>
    """
    _send_brevo_email(to_email, business_name, "Action needed on your DailyGrabs seller application", html)


def send_seller_suspended_email(to_email: str, business_name: str):
    """Sent when an admin suspends an approved seller (all their products
    get hidden at the same time). Failure here should never block the
    suspension itself — call in try/except."""
    html = f"""
    <h2>Your DailyGrabs seller account has been suspended</h2>
    <p>Hi {_e(business_name)}, your seller account and all your product listings have been
    suspended by DailyGrabs's team.</p>
    <p>If you have questions about this, please reply to this email.</p>
    """
    _send_brevo_email(to_email, business_name, "Your DailyGrabs seller account has been suspended", html)


def send_admin_alert_email(subject: str, message: str):
    """For urgent operational issues that need a human to look, not a
    routine order notification — e.g. a payment succeeding for stock that
    turned out to be unavailable. Failure here should never break the
    request that triggered it — always call in a try/except.
    """
    if not settings.ADMIN_NOTIFY_EMAIL:
        return

    _send_brevo_email(settings.ADMIN_NOTIFY_EMAIL, None, f"[DailyGrabs ALERT] {subject}", f"<p>{_e(message)}</p>")


def send_order_confirmation_email(customer_email: str, order: dict, order_items: list[dict]):
    """Emails the customer a receipt once their order is confirmed paid.
    Failure here should never break checkout — always call this in a try/except.

    Unlike Resend's free unverified sender (which could only deliver to
    the account owner's own inbox), Brevo's free tier can send to any
    real customer address once BREVO_SENDER_EMAIL is a verified sender in
    your Brevo account — this is what actually makes customer-facing
    order confirmation emails work in production, not just for testing.
    """
    if not customer_email:
        return

    items_html = "".join(
        _item_li(item)
        for item in order_items
    )

    html = f"""
    <h2>Thanks for your order!</h2>
    <p>Your DailyGrabs order is confirmed.</p>
    <p><strong>Order Number:</strong> {order.get('order_number') or order['id']}</p>
    <p><strong>Total:</strong> ₹{order['total']}</p>
    <ul>{items_html}</ul>
    <p>We'll email you again once it ships.</p>
    """

    _send_brevo_email(customer_email, None, "Your DailyGrabs order is confirmed", html)


def send_order_shipped_email(customer_email: str, order: dict, tracking_number: str | None, carrier: str | None):
    """Emails the customer once an admin marks their order 'shipped' with
    a tracking number. Failure here should never block the admin's status
    update — always call this in a try/except at the call site.
    """
    if not customer_email:
        return

    tracking_html = f"<p><strong>Tracking number:</strong> {_e(tracking_number)}</p>" if tracking_number else ""
    carrier_html = f"<p><strong>Courier:</strong> {_e(carrier)}</p>" if carrier else ""

    html = f"""
    <h2>Your DailyGrabs order has shipped!</h2>
    <p><strong>Order Number:</strong> {order.get('order_number') or order['id']}</p>
    {carrier_html}
    {tracking_html}
    <p>We'll email you again once it's delivered.</p>
    """
    _send_brevo_email(customer_email, None, "Your DailyGrabs order has shipped", html)