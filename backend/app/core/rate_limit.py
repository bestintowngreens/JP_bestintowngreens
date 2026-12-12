"""Shared rate limiter for endpoints that are cheap to abuse: password
login, OTP verification, coupon-code guessing.

IMPORTANT — serverless caveat: slowapi's default in-memory storage lives
inside a single Python process. On Vercel's serverless Python runtime,
every cold start gets a fresh process (and concurrent invocations may
each get their own), so an in-memory limiter is a real but partial
defense — it throttles bursts hitting the SAME warm instance, but won't
catch a distributed attacker spread across many cold starts.

FIX: storage_uri points at Upstash Redis (settings.UPSTASH_REDIS_URL) when
configured, so the limit counter is shared across every instance regardless
of cold starts. If UPSTASH_REDIS_URL isn't set (e.g. local dev without a
Redis instance handy), this falls back to slowapi's in-memory storage —
fine for local testing, NOT sufficient in production. Set
UPSTASH_REDIS_URL in Vercel's env vars before relying on this in prod.

NOTE: this is the app-layer limiter. It's still worth keeping even if you
later add an edge-level limiter (e.g. Cloudflare Rate Limiting Rules, which
requires proxying your domain's DNS through Cloudflare) — defense in depth,
and it's the only layer active until/unless that's set up.

CLIENT IP (Batch 1 security fix): slowapi's default key_func keys on the raw
TCP peer, which on @vercel/python is Vercel's proxy — every visitor would
share one bucket. The previous replacement trusted CF-Connecting-IP and the
leftmost X-Forwarded-For from ANY caller, so a direct attacker could send
`CF-Connecting-IP: 1.2.3.4` (a new value per request) and never be limited.
get_real_client_ip below now only believes proxy headers that could only
have been written by a proxy we trust — see its docstring for the exact
rules per deployment (Vercel; Vercel behind Cloudflare; no proxy).
"""
import ipaddress
import logging
import os

from fastapi import Request
from slowapi import Limiter

from app.core.config import settings

logger = logging.getLogger("jps.ratelimit")

# Cloudflare's published edge ranges (https://www.cloudflare.com/ips/).
# Only used to decide whether a CF-Connecting-IP header can be believed:
# it is honoured solely when the request's immediate hop is one of these.
# Override with TRUSTED_PROXY_CIDRS (comma-separated) if they ever change.
_CLOUDFLARE_CIDRS = (
    "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
    "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
    "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
    "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
    "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
    "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
)


def _cloudflare_networks():
    raw = [c.strip() for c in settings.TRUSTED_PROXY_CIDRS.split(",") if c.strip()] or _CLOUDFLARE_CIDRS
    nets = []
    for cidr in raw:
        try:
            nets.append(ipaddress.ip_network(cidr, strict=False))
        except ValueError:
            logger.warning("Ignoring invalid TRUSTED_PROXY_CIDRS entry: %r", cidr)
    return nets


def _proxy_mode() -> str:
    """"vercel" or "none". Explicit TRUSTED_PROXY wins; otherwise Vercel is
    detected from the VERCEL env var Vercel sets on every deployment."""
    mode = (settings.TRUSTED_PROXY or "").strip().lower()
    if mode in ("vercel", "none"):
        return mode
    if mode:
        logger.warning("Unknown TRUSTED_PROXY=%r — treating as auto", mode)
    return "vercel" if os.environ.get("VERCEL") else "none"


def _parse_ip(value: str | None):
    if not value:
        return None
    try:
        return ipaddress.ip_address(value.strip())
    except ValueError:
        return None


def get_real_client_ip(request: Request) -> str:
    """Rate-limit key: the visitor's IP, taken only from sources we trust.

    - No trusted proxy (local dev, direct exposure): the TCP peer address.
      Forwarding headers are IGNORED — a direct caller can put anything in
      them.
    - Vercel (production): Vercel's edge overwrites X-Forwarded-For with
      the address it actually saw, so a client cannot inject earlier hops.
      We still take the RIGHTMOST entry (the hop added by the trusted proxy,
      never a client-supplied one further left).
    - Vercel with Cloudflare in front of it: Vercel then sees Cloudflare's
      edge IP, not the visitor's. CF-Connecting-IP is honoured ONLY when
      that immediate hop is inside Cloudflare's published ranges. A direct
      attacker's hop is their own IP, so their CF-Connecting-IP is ignored.

    Anything that isn't a syntactically valid IP is discarded (falls back
    to the peer), so junk values can't be used to mint unlimited buckets.
    """
    peer = request.client.host if request.client else None

    if _proxy_mode() != "vercel":
        return peer or "unknown"

    xff = request.headers.get("x-forwarded-for", "")
    hop = _parse_ip(xff.split(",")[-1]) if xff else None
    if hop is None:
        return peer or "unknown"

    cf_ip = _parse_ip(request.headers.get("cf-connecting-ip"))
    if cf_ip is not None and any(hop in net for net in _cloudflare_networks() if net.version == hop.version):
        return str(cf_ip)

    return str(hop)


# slowapi/limits accepts a plain redis(s):// URL as storage_uri — Upstash's
# "Redis Connect" (TCP + TLS) endpoint works directly, no extra wrapper.
# Falls back to limits' default in-memory storage if unset (see caveat above).
limiter = Limiter(
    key_func=get_real_client_ip,
    storage_uri=settings.UPSTASH_REDIS_URL or None,
)
