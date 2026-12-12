"""Batch 1 / Item 6 — client-IP resolution for the rate limiter.

Proxy headers are only believed when they could only have been written by
a proxy we trust. The regression being guarded: a direct caller sending
`CF-Connecting-IP: <anything>` used to get a fresh rate-limit bucket per
request and was effectively unlimited.
"""
import pytest
from starlette.requests import Request

from app.core import rate_limit
from app.core.config import settings

ATTACKER = "203.0.113.7"       # documentation range, definitely not Cloudflare
CF_EDGE_V4 = "172.71.10.20"    # inside 172.64.0.0/13
CF_EDGE_V6 = "2606:4700:10::1"


def req(headers=None, peer="10.0.0.1"):
    scope = {
        "type": "http", "method": "GET", "path": "/", "query_string": b"",
        "headers": [(k.lower().encode(), v.encode()) for k, v in (headers or {}).items()],
        "client": (peer, 5555) if peer else None,
    }
    return Request(scope)


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch):
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.setattr(settings, "TRUSTED_PROXY", "")
    monkeypatch.setattr(settings, "TRUSTED_PROXY_CIDRS", "")


@pytest.fixture
def on_vercel(monkeypatch):
    monkeypatch.setenv("VERCEL", "1")


class TestNoTrustedProxy:
    def test_normal_client_uses_the_peer_address(self):
        assert rate_limit.get_real_client_ip(req(peer="198.51.100.9")) == "198.51.100.9"

    def test_spoofed_proxy_headers_are_ignored(self):
        r = req({"CF-Connecting-IP": "1.2.3.4", "X-Forwarded-For": "5.6.7.8, 9.9.9.9",
                 "X-Real-IP": "8.8.8.8"}, peer="198.51.100.9")
        assert rate_limit.get_real_client_ip(r) == "198.51.100.9"

    def test_missing_peer_does_not_crash(self):
        assert rate_limit.get_real_client_ip(req(peer=None)) == "unknown"


class TestOnVercel:
    def test_uses_the_ip_vercel_sets(self, on_vercel):
        assert rate_limit.get_real_client_ip(req({"X-Forwarded-For": "198.51.100.9"})) == "198.51.100.9"

    def test_client_injected_leftmost_hops_are_ignored(self, on_vercel):
        r = req({"X-Forwarded-For": "1.1.1.1, 2.2.2.2, 198.51.100.9"})
        assert rate_limit.get_real_client_ip(r) == "198.51.100.9"

    def test_direct_attacker_cannot_spoof_cf_connecting_ip(self, on_vercel):
        # Not behind Cloudflare: the hop Vercel saw is the attacker's own IP.
        r = req({"X-Forwarded-For": ATTACKER, "CF-Connecting-IP": "1.2.3.4"})
        assert rate_limit.get_real_client_ip(r) == ATTACKER

    @pytest.mark.parametrize("edge", [CF_EDGE_V4, CF_EDGE_V6])
    def test_behind_cloudflare_the_real_visitor_ip_is_used(self, on_vercel, edge):
        r = req({"X-Forwarded-For": edge, "CF-Connecting-IP": "198.51.100.5"})
        assert rate_limit.get_real_client_ip(r) == "198.51.100.5"

    def test_invalid_cf_connecting_ip_falls_back_to_the_hop(self, on_vercel):
        r = req({"X-Forwarded-For": CF_EDGE_V4, "CF-Connecting-IP": "not-an-ip"})
        assert rate_limit.get_real_client_ip(r) == CF_EDGE_V4

    def test_garbage_forwarded_for_falls_back_to_the_peer(self, on_vercel):
        assert rate_limit.get_real_client_ip(req({"X-Forwarded-For": "<script>"}, peer="10.9.9.9")) == "10.9.9.9"

    def test_missing_headers_fall_back_to_the_peer(self, on_vercel):
        assert rate_limit.get_real_client_ip(req(peer="10.9.9.9")) == "10.9.9.9"

    def test_ipv4_cf_header_does_not_match_v6_only_ranges(self, on_vercel, monkeypatch):
        monkeypatch.setattr(settings, "TRUSTED_PROXY_CIDRS", "2606:4700::/32")
        r = req({"X-Forwarded-For": CF_EDGE_V4, "CF-Connecting-IP": "198.51.100.5"})
        assert rate_limit.get_real_client_ip(r) == CF_EDGE_V4

    def test_cidr_override_replaces_builtin_ranges(self, on_vercel, monkeypatch):
        monkeypatch.setattr(settings, "TRUSTED_PROXY_CIDRS", "198.51.100.0/24")
        r = req({"X-Forwarded-For": "198.51.100.77", "CF-Connecting-IP": "192.0.2.5"})
        assert rate_limit.get_real_client_ip(r) == "192.0.2.5"
        r2 = req({"X-Forwarded-For": CF_EDGE_V4, "CF-Connecting-IP": "192.0.2.5"})
        assert rate_limit.get_real_client_ip(r2) == CF_EDGE_V4


class TestModeSelection:
    def test_explicit_none_overrides_vercel_detection(self, on_vercel, monkeypatch):
        monkeypatch.setattr(settings, "TRUSTED_PROXY", "none")
        r = req({"X-Forwarded-For": "5.6.7.8"}, peer="10.0.0.9")
        assert rate_limit.get_real_client_ip(r) == "10.0.0.9"

    def test_explicit_vercel_without_env_var(self, monkeypatch):
        monkeypatch.setattr(settings, "TRUSTED_PROXY", "vercel")
        assert rate_limit.get_real_client_ip(req({"X-Forwarded-For": "5.6.7.8"})) == "5.6.7.8"

    def test_unknown_value_falls_back_to_auto(self, monkeypatch):
        monkeypatch.setattr(settings, "TRUSTED_PROXY", "cloudflare-please")
        assert rate_limit._proxy_mode() == "none"

    def test_builtin_cloudflare_ranges_match_the_published_list(self):
        v4 = [n for n in rate_limit._cloudflare_networks() if n.version == 4]
        v6 = [n for n in rate_limit._cloudflare_networks() if n.version == 6]
        assert len(v4) == 15 and len(v6) == 7


class TestEndToEndAgainstARealLimitedEndpoint:
    """Uses the KYC upload endpoint (10/minute, and a bad-token 401 is cheap)."""

    def _hit(self, client, headers):
        return client.post("/api/seller/register/00000000-0000-0000-0000-000000000000/documents?document_type=pan_card",
                           files={"file": ("a.jpg", b"x", "image/jpeg")}, headers=headers).status_code

    def test_normal_client_is_served_then_limited(self, client):
        codes = [self._hit(client, {}) for _ in range(12)]
        assert codes[:10] == [401] * 10 and codes[10:] == [429, 429]

    def test_rotating_cf_connecting_ip_does_not_bypass_the_limit(self, client):
        codes = [self._hit(client, {"CF-Connecting-IP": f"1.2.3.{i}"}) for i in range(12)]
        assert 429 in codes

    def test_rotating_x_forwarded_for_does_not_bypass_the_limit(self, client):
        codes = [self._hit(client, {"X-Forwarded-For": f"9.9.9.{i}"}) for i in range(12)]
        assert 429 in codes

    def test_on_vercel_spoofed_cf_header_still_cannot_bypass(self, client, on_vercel):
        # Vercel overwrites XFF with the attacker's real IP; only CF-Connecting-IP rotates.
        codes = [self._hit(client, {"X-Forwarded-For": ATTACKER, "CF-Connecting-IP": f"1.2.3.{i}"}) for i in range(12)]
        assert 429 in codes

    def test_on_vercel_different_real_visitors_get_separate_buckets(self, client, on_vercel):
        for _ in range(10):
            assert self._hit(client, {"X-Forwarded-For": "198.51.100.1"}) == 401
        assert self._hit(client, {"X-Forwarded-For": "198.51.100.1"}) == 429
        assert self._hit(client, {"X-Forwarded-For": "198.51.100.2"}) == 401
