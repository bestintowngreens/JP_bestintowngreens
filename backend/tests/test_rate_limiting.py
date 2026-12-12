"""
Regression tests for the rate-limiter wiring bug: app.state.limiter and the
slowapi exception handler/middleware were previously never registered on
the FastAPI app, which meant every @limiter.limit(...) decorator would
raise at request time instead of enforcing a limit. This suite exists so
that bug (or a reintroduction of it) fails loudly in CI rather than only
being discovered in production traffic.
"""
from unittest.mock import MagicMock


class TestLimiterIsWiredIntoApp:
    def test_app_state_has_limiter(self):
        from app.main import app
        from app.core.rate_limit import limiter

        assert getattr(app.state, "limiter", None) is limiter, (
            "app.state.limiter is not set to the shared Limiter instance — "
            "@limiter.limit(...) decorators will raise at request time."
        )

    def test_rate_limit_exceeded_handler_is_registered(self):
        from app.main import app
        from slowapi.errors import RateLimitExceeded

        assert RateLimitExceeded in app.exception_handlers, (
            "No exception handler registered for RateLimitExceeded — a "
            "client that hits the limit will get an unhandled 500 instead "
            "of a proper 429."
        )

    def test_slowapi_middleware_is_installed(self):
        from app.main import app

        middleware_classes = [m.cls.__name__ for m in app.user_middleware]
        assert "SlowAPIMiddleware" in middleware_classes


class TestLoginEndpointEnforcesLimit:
    def test_exceeding_login_limit_returns_429_not_500(self, app_client, mock_supabase):
        """/api/auth/login is decorated @limiter.limit('10/minute'). Fire
        past that limit and confirm the caller gets a 429 (limit enforced),
        not a 500 (limiter misconfigured) and not a 200 (limiter inert)."""
        # Make every login attempt fail authentication fast (400/401) so
        # this test is purely about whether the limiter intercepts BEFORE
        # that logic runs — slowapi's decorator checks the limit prior to
        # executing the route body.
        mock_supabase.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.side_effect = Exception(
            "should not reach this far once rate-limited"
        )

        statuses = []
        for _ in range(15):  # limit is 10/minute
            resp = app_client.post(
                "/api/auth/login",
                json={"email": "attacker@example.com", "password": "guess"},
            )
            statuses.append(resp.status_code)

        assert 429 in statuses, (
            f"Expected a 429 somewhere after exceeding 10/minute, got statuses: {statuses}"
        )
        assert 500 not in statuses, (
            "Got a 500 — the limiter is likely not wired correctly "
            "(app.state.limiter missing) rather than actually rate-limiting."
        )
