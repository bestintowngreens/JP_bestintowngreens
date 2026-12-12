"""
Tests for the approval & moderation integrity work:
- app.core.product_fields.classify_and_diff (server-side change classification —
  the replacement for trusting the client's change_type/auto_approve claim)
- app.core.moderation.decide_change_request (the wrapper around the atomic
  moderation_decide_change_request() DB function)
- seller.py's request_product_edit / delete_my_product
- admin_sellers.py's approve/reject/request-revision endpoints
- products.py / collections.py public visibility filtering

Where a test needs to verify a DB-level guarantee (row locking, an atomic
transaction, an actual stale-version check) that only really exists inside
the Postgres function in supabase/migrations/006_moderation_integrity.sql,
these tests instead verify that the *backend* asks for that guarantee
correctly — the right RPC, the right arguments, the right handling of every
result the function can return — since there's no real Postgres in this
test environment to run the function itself against. See
APPROVAL_MODERATION_VERIFICATION.md for how the SQL side was checked.
"""
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from app.core.product_fields import classify_and_diff, PRODUCT_TABLE_FIELDS
from app.core.moderation import decide_change_request


# ============================================================================
# Helpers
# ============================================================================

_CHAIN_METHODS = [
    "select", "eq", "in_", "gt", "gte", "lt", "lte", "ilike", "or_",
    "order", "range", "limit", "maybe_single", "single",
    "insert", "update", "delete",
]


def chainable_mock(execute_result=None):
    """A MagicMock shaped like the supabase-py query builder: every chain
    method (select/eq/in_/order/... ) returns the SAME mock, so
    `.table(...).select(...).eq(...).eq(...).execute()` chains correctly
    however many filters the implementation adds — while still recording
    every call, so a test can assert exactly which filters (e.g.
    `.eq("approval_status", "approved")`) were actually applied.

    `.is_` and `.not_` are handled separately below because supabase-py's
    `.not_` is a plain attribute (not a call) that itself exposes `.is_`/
    `.eq`/etc, whereas `.is_` IS a call — both need to end up chaining back
    to the same mock either way.
    """
    m = MagicMock()
    for method in _CHAIN_METHODS:
        getattr(m, method).return_value = m
    m.is_.return_value = m
    m.not_ = m  # attribute, not a call
    m.execute.return_value = execute_result if execute_result is not None else MagicMock(data=None, count=None)
    return m


def queued_chainable_mock(results):
    """Like chainable_mock, but `.execute()` pops a different result each
    call — for a table that's queried more than once in the same request
    (e.g. product_change_requests: once for the previous-request lookup,
    once for the insert).
    """
    m = MagicMock()
    for method in _CHAIN_METHODS:
        getattr(m, method).return_value = m
    m.is_.return_value = m
    m.not_ = m
    queue = list(results)
    m.execute.side_effect = lambda: queue.pop(0) if queue else MagicMock(data=None, count=None)
    return m


def route_tables(mock_supabase, table_mocks: dict):
    """Makes `sb.table("x")` return a different pre-configured mock per
    table name, falling back to an empty-result mock for anything not
    listed (so an unexpected extra query fails loudly with AttributeError/
    assertion mismatches rather than silently returning garbage).
    """
    default = chainable_mock(MagicMock(data=None, count=0))
    mock_supabase.table.side_effect = lambda name: table_mocks.get(name, default)


def auth_as(mock_supabase, user_id="user-1"):
    mock_supabase.auth.get_user.return_value = MagicMock(user=MagicMock(id=user_id))


def auth_headers():
    return {"Authorization": "Bearer fake-jwt-token"}


# ============================================================================
# classify_and_diff — the server-side replacement for client change_type
# ============================================================================

class TestClassifyAndDiff:
    def test_plain_price_decrease_is_auto_approvable(self):
        current = {"sale_price": 999, "title": "Tomatoes"}
        proposed = {"sale_price": 799}
        auto, diff = classify_and_diff(current, proposed)
        assert auto is True
        assert diff == {"sale_price": {"old": 999, "new": 799}}

    def test_price_increase_requires_review(self):
        current = {"sale_price": 999}
        proposed = {"sale_price": 1099}
        auto, diff = classify_and_diff(current, proposed)
        assert auto is False
        assert diff == {"sale_price": {"old": 999, "new": 1099}}

    def test_price_decrease_plus_any_other_field_requires_review(self):
        """The core fix: a client can no longer bundle an unrelated change
        (title, images, category, ...) with a price decrease and have the
        server auto-approve the whole request because of the price field
        alone."""
        current = {"sale_price": 999, "title": "Tomatoes"}
        proposed = {"sale_price": 799, "title": "Printed Tomatoes"}
        auto, diff = classify_and_diff(current, proposed)
        assert auto is False
        assert set(diff.keys()) == {"sale_price", "title"}

    def test_client_supplied_change_type_is_irrelevant(self):
        """Nothing in classify_and_diff even accepts a change_type
        argument — proving the decision can't be steered by whatever label
        the client attaches to the request."""
        current = {"title": "Tomatoes"}
        proposed = {"title": "Printed Tomatoes"}
        auto, diff = classify_and_diff(current, proposed)
        assert auto is False
        assert diff == {"title": {"old": "Tomatoes", "new": "Printed Tomatoes"}}

    def test_no_actual_change_is_a_trivial_no_op(self):
        current = {"sale_price": 999}
        proposed = {"sale_price": 999}
        auto, diff = classify_and_diff(current, proposed)
        assert diff == {}

    def test_admin_only_fields_in_payload_are_ignored_not_diffed(self):
        """A stray approval_status/seller_id/admin_notes/version key in a
        seller's payload must never be diffed or applied — it's simply not
        in PRODUCT_TABLE_FIELDS/RELATED_TABLE_FIELDS at all."""
        current = {"title": "Tomatoes", "approval_status": "approved"}
        proposed = {"title": "Tomatoes", "approval_status": "rejected", "seller_id": "someone-elses-id"}
        auto, diff = classify_and_diff(current, proposed)
        assert diff == {}
        assert "approval_status" not in diff
        assert "seller_id" not in diff

    def test_stock_remaining_is_not_a_diffable_field(self):
        """stock_remaining is a live, order-driven counter — see
        product_fields.py's comment on why it's excluded from
        PRODUCT_TABLE_FIELDS entirely. A seller (or a forged payload)
        including it must never have it flow through to an approval."""
        assert "stock_remaining" not in PRODUCT_TABLE_FIELDS
        current = {"stock_remaining": 5}
        proposed = {"stock_remaining": 500}
        auto, diff = classify_and_diff(current, proposed)
        assert diff == {}

    def test_price_decrease_bundled_with_image_change_requires_review(self):
        current = {"sale_price": 999, "image_urls": ["a.jpg"]}
        proposed = {"sale_price": 799, "image_urls": ["a.jpg", "b.jpg"]}
        auto, diff = classify_and_diff(current, proposed)
        assert auto is False
        assert set(diff.keys()) == {"sale_price", "image_urls"}


# ============================================================================
# moderation.decide_change_request — RPC result -> HTTP response mapping
# ============================================================================

class TestDecideChangeRequestWrapper:
    def test_approved_result_passes_through(self, mock_supabase):
        mock_supabase.rpc.return_value.execute.return_value = MagicMock(
            data={"result": "approved", "new_version": 2}
        )
        result = decide_change_request("req-1", "approved", actor_type="admin", actor_id="admin-1")
        assert result == {"result": "approved", "new_version": 2}

        # The actual RPC call is the thing that matters here — this is
        # the ONLY place in the backend that's allowed to call it.
        args, kwargs = mock_supabase.rpc.call_args
        assert args[0] == "moderation_decide_change_request"
        assert args[1] == {
            "p_request_id": "req-1",
            "p_decision": "approved",
            "p_actor_type": "admin",
            "p_actor_id": "admin-1",
            "p_notes": None,
        }

    def test_already_processed_becomes_409(self, mock_supabase):
        mock_supabase.rpc.return_value.execute.return_value = MagicMock(
            data={"result": "already_processed", "status": "rejected"}
        )
        with pytest.raises(HTTPException) as exc:
            decide_change_request("req-1", "approved", actor_type="admin", actor_id="admin-1")
        assert exc.value.status_code == 409
        assert "rejected" in exc.value.detail

    def test_stale_version_conflict_becomes_409_with_explanation(self, mock_supabase):
        mock_supabase.rpc.return_value.execute.return_value = MagicMock(
            data={
                "result": "stale", "reason": "version_conflict",
                "expected_version": 3, "current_version": 5,
            }
        )
        with pytest.raises(HTTPException) as exc:
            decide_change_request("req-1", "approved", actor_type="admin", actor_id="admin-1")
        assert exc.value.status_code == 409
        assert "3" in exc.value.detail and "5" in exc.value.detail

    def test_stale_deleted_product_becomes_409(self, mock_supabase):
        mock_supabase.rpc.return_value.execute.return_value = MagicMock(
            data={"result": "stale", "reason": "product_deleted"}
        )
        with pytest.raises(HTTPException) as exc:
            decide_change_request("req-1", "approved", actor_type="admin", actor_id="admin-1")
        assert exc.value.status_code == 409
        assert "deleted" in exc.value.detail.lower()

    def test_request_not_found_becomes_404(self, mock_supabase):
        mock_supabase.rpc.return_value.execute.side_effect = Exception("request_not_found")
        with pytest.raises(HTTPException) as exc:
            decide_change_request("nope", "approved", actor_type="admin", actor_id="admin-1")
        assert exc.value.status_code == 404

    def test_not_authorized_becomes_403(self, mock_supabase):
        """This is the DB function's OWN re-check of p_actor_id against
        admin_users, independent of require_admin() already having run in
        Python — see the migration's comment on why both checks exist."""
        mock_supabase.rpc.return_value.execute.side_effect = Exception("not_authorized")
        with pytest.raises(HTTPException) as exc:
            decide_change_request("req-1", "approved", actor_type="admin", actor_id="not-really-an-admin")
        assert exc.value.status_code == 403

    def test_invalid_decision_rejected_before_any_rpc_call(self, mock_supabase):
        with pytest.raises(HTTPException) as exc:
            decide_change_request("req-1", "deleted_forever", actor_type="admin", actor_id="admin-1")
        assert exc.value.status_code == 400
        mock_supabase.rpc.assert_not_called()


# ============================================================================
# seller.py — request_product_edit / delete_my_product
# ============================================================================

class TestRequestProductEdit:
    def test_cannot_edit_another_sellers_product(self, app_client, mock_supabase):
        """IDOR guard: the product lookup is scoped by seller_id derived
        from the authenticated session, never trusted from the URL alone."""
        auth_as(mock_supabase, "user-1")
        route_tables(mock_supabase, {
            "sellers": chainable_mock(MagicMock(data={"id": "seller-1", "status": "approved"})),
            "products": chainable_mock(MagicMock(data=None)),  # scoped query finds nothing
        })
        resp = app_client.put(
            "/api/seller/products/someone-elses-product",
            json={"proposed_data": {"sale_price": 100}},
            headers=auth_headers(),
        )
        assert resp.status_code == 404

    def test_price_increase_never_auto_approves_even_if_client_claims_price_change(self, app_client, mock_supabase):
        current_product = {
            "id": "prod-1", "seller_id": "seller-1", "version": 4, "deleted_at": None,
            "mrp": 2000, "sale_price": 999, "approval_status": "approved",
        }
        auth_as(mock_supabase, "user-1")
        route_tables(mock_supabase, {
            "sellers": chainable_mock(MagicMock(data={"id": "seller-1", "status": "approved"})),
            "products": chainable_mock(MagicMock(data=current_product)),
            "product_change_requests": queued_chainable_mock([
                MagicMock(data=[]),  # previous-request lookup: none
                MagicMock(data=[{"id": "req-1"}]),  # insert result
            ]),
        })
        resp = app_client.put(
            "/api/seller/products/prod-1",
            # client falsely claims this is an auto-approvable price_change
            json={"change_type": "price_change", "proposed_data": {"sale_price": 1099}},
            headers=auth_headers(),
        )
        assert resp.status_code == 200
        assert "submitted for approval" in resp.json()["message"].lower()
        mock_supabase.rpc.assert_not_called()  # never auto-applied

    def test_price_decrease_bundled_with_title_change_requires_review(self, app_client, mock_supabase):
        current_product = {
            "id": "prod-1", "seller_id": "seller-1", "version": 4, "deleted_at": None,
            "mrp": 2000, "sale_price": 999, "title": "Tomatoes", "approval_status": "approved",
        }
        auth_as(mock_supabase, "user-1")
        route_tables(mock_supabase, {
            "sellers": chainable_mock(MagicMock(data={"id": "seller-1", "status": "approved"})),
            "products": chainable_mock(MagicMock(data=current_product)),
            "product_change_requests": queued_chainable_mock([
                MagicMock(data=[]),
                MagicMock(data=[{"id": "req-2"}]),
            ]),
        })
        resp = app_client.put(
            "/api/seller/products/prod-1",
            json={"change_type": "price_change", "proposed_data": {"sale_price": 799, "title": "New title"}},
            headers=auth_headers(),
        )
        assert resp.status_code == 200
        assert "submitted for approval" in resp.json()["message"].lower()
        mock_supabase.rpc.assert_not_called()

    def test_plain_price_decrease_auto_applies_via_the_atomic_function(self, app_client, mock_supabase):
        current_product = {
            "id": "prod-1", "seller_id": "seller-1", "version": 4, "deleted_at": None,
            "mrp": 2000, "sale_price": 999, "approval_status": "approved",
        }
        auth_as(mock_supabase, "user-1")
        route_tables(mock_supabase, {
            "sellers": chainable_mock(MagicMock(data={"id": "seller-1", "status": "approved"})),
            "products": chainable_mock(MagicMock(data=current_product)),
            "product_change_requests": queued_chainable_mock([
                MagicMock(data=[]),
                MagicMock(data=[{"id": "req-3"}]),
            ]),
        })
        mock_supabase.rpc.return_value.execute.return_value = MagicMock(
            data={"result": "approved", "new_version": 5}
        )
        resp = app_client.put(
            "/api/seller/products/prod-1",
            json={"proposed_data": {"sale_price": 799}},
            headers=auth_headers(),
        )
        assert resp.status_code == 200
        body = resp.json()
        assert "applied automatically" in body["message"].lower()
        assert body["new_version"] == 5

        rpc_args, rpc_kwargs = mock_supabase.rpc.call_args
        assert rpc_args[0] == "moderation_decide_change_request"
        assert rpc_args[1]["p_actor_type"] == "system"
        assert rpc_args[1]["p_actor_id"] is None
        assert rpc_args[1]["p_decision"] == "approved"


class TestDeleteMyProduct:
    def test_soft_deletes_without_touching_approval_status(self, app_client, mock_supabase):
        """Regression guard for the old behavior of setting
        approval_status='rejected' on delete, which made a seller-deleted
        product indistinguishable from an admin-rejected one."""
        auth_as(mock_supabase, "user-1")
        products_mock = chainable_mock(MagicMock(data=[{"id": "prod-1"}]))
        route_tables(mock_supabase, {
            "sellers": chainable_mock(MagicMock(data={"id": "seller-1", "status": "approved"})),
            "products": products_mock,
        })
        resp = app_client.delete("/api/seller/products/prod-1", headers=auth_headers())
        assert resp.status_code == 200

        update_call = products_mock.update.call_args
        assert update_call is not None
        updates = update_call[0][0]
        assert updates["is_active"] is False
        assert "deleted_at" in updates
        assert "approval_status" not in updates


# ============================================================================
# admin_sellers.py — approve / reject / request-revision
# ============================================================================

class TestAdminModerationEndpoints:
    def _mock_admin_auth(self, mock_supabase, admin_id="admin-1", is_admin=True):
        auth_as(mock_supabase, admin_id)
        admin_row = {"id": admin_id} if is_admin else None
        return chainable_mock(MagicMock(data=admin_row))

    def test_non_admin_cannot_approve(self, app_client, mock_supabase):
        admin_users_mock = self._mock_admin_auth(mock_supabase, "user-1", is_admin=False)
        route_tables(mock_supabase, {"admin_users": admin_users_mock})
        resp = app_client.put(
            "/api/admin/sellers/products/requests/req-1/approve",
            headers=auth_headers(),
        )
        assert resp.status_code == 403
        mock_supabase.rpc.assert_not_called()

    def test_approve_calls_atomic_function_with_admin_actor(self, app_client, mock_supabase):
        admin_users_mock = self._mock_admin_auth(mock_supabase, "admin-1", is_admin=True)
        request_row = {
            "id": "req-1", "product_id": "prod-1", "seller_id": "seller-1",
            "change_type": "edit", "proposed_data": {"sale_price": 799},
        }
        route_tables(mock_supabase, {
            "admin_users": admin_users_mock,
            "product_change_requests": chainable_mock(MagicMock(data=request_row)),
        })
        mock_supabase.rpc.return_value.execute.return_value = MagicMock(
            data={"result": "approved", "new_version": 2}
        )
        resp = app_client.put(
            "/api/admin/sellers/products/requests/req-1/approve",
            headers=auth_headers(),
        )
        assert resp.status_code == 200
        rpc_args, _ = mock_supabase.rpc.call_args
        assert rpc_args[1]["p_actor_type"] == "admin"
        assert rpc_args[1]["p_actor_id"] == "admin-1"
        assert rpc_args[1]["p_decision"] == "approved"

    def test_approve_surfaces_stale_conflict_as_409(self, app_client, mock_supabase):
        """Two admins approving the same (or a superseded) request: the
        second one gets a clear conflict, not a silently-applied change."""
        admin_users_mock = self._mock_admin_auth(mock_supabase, "admin-1", is_admin=True)
        request_row = {
            "id": "req-1", "product_id": "prod-1", "seller_id": "seller-1",
            "change_type": "edit", "proposed_data": {},
        }
        route_tables(mock_supabase, {
            "admin_users": admin_users_mock,
            "product_change_requests": chainable_mock(MagicMock(data=request_row)),
        })
        mock_supabase.rpc.return_value.execute.return_value = MagicMock(
            data={"result": "already_processed", "status": "approved"}
        )
        resp = app_client.put(
            "/api/admin/sellers/products/requests/req-1/approve",
            headers=auth_headers(),
        )
        assert resp.status_code == 409

    def test_request_revision_requires_a_note(self, app_client, mock_supabase):
        admin_users_mock = self._mock_admin_auth(mock_supabase, "admin-1", is_admin=True)
        route_tables(mock_supabase, {"admin_users": admin_users_mock})
        resp = app_client.put(
            "/api/admin/sellers/products/requests/req-1/request-revision",
            params={"admin_notes": "   "},
            headers=auth_headers(),
        )
        assert resp.status_code == 400
        mock_supabase.rpc.assert_not_called()

    def test_request_revision_calls_atomic_function_with_needs_revision_decision(self, app_client, mock_supabase):
        admin_users_mock = self._mock_admin_auth(mock_supabase, "admin-1", is_admin=True)
        route_tables(mock_supabase, {"admin_users": admin_users_mock})
        mock_supabase.rpc.return_value.execute.return_value = MagicMock(data={"result": "needs_revision"})
        resp = app_client.put(
            "/api/admin/sellers/products/requests/req-1/request-revision",
            params={"admin_notes": "Please use a plain white background for photos."},
            headers=auth_headers(),
        )
        assert resp.status_code == 200
        rpc_args, _ = mock_supabase.rpc.call_args
        assert rpc_args[1]["p_decision"] == "needs_revision"
        assert rpc_args[1]["p_notes"] == "Please use a plain white background for photos."

    def test_reject_calls_atomic_function_with_rejected_decision(self, app_client, mock_supabase):
        admin_users_mock = self._mock_admin_auth(mock_supabase, "admin-1", is_admin=True)
        route_tables(mock_supabase, {"admin_users": admin_users_mock})
        mock_supabase.rpc.return_value.execute.return_value = MagicMock(data={"result": "rejected"})
        resp = app_client.put(
            "/api/admin/sellers/products/requests/req-1/reject",
            params={"admin_notes": "Doesn't meet quality guidelines."},
            headers=auth_headers(),
        )
        assert resp.status_code == 200
        rpc_args, _ = mock_supabase.rpc.call_args
        assert rpc_args[1]["p_decision"] == "rejected"


# ============================================================================
# products.py / collections.py — public visibility
# ============================================================================

class TestPublicVisibility:
    def test_pdp_filters_active_approved_not_deleted(self, mock_supabase):
        """SECURITY REGRESSION GUARD: GET /api/products/{slug} previously
        applied NO visibility filter at all. This asserts the query the
        endpoint builds actually includes every part of the visibility
        rule, not just that *a* query runs.
        """
        products_mock = chainable_mock(MagicMock(data=None))
        route_tables(mock_supabase, {"products": products_mock})

        from app.main import app  # noqa: F401  (ensures routers are loaded)
        from fastapi.testclient import TestClient
        client = TestClient(app)
        resp = client.get("/api/products/some-slug")
        assert resp.status_code == 404

        eq_calls = [c.args for c in products_mock.eq.call_args_list]
        assert ("is_active", True) in eq_calls
        assert ("approval_status", "approved") in eq_calls
        assert ("slug", "some-slug") in eq_calls
        is_calls = [c.args for c in products_mock.is_.call_args_list]
        assert ("deleted_at", "null") in is_calls

    def test_list_products_filters_approval_status_and_deleted(self, mock_supabase):
        products_mock = chainable_mock(MagicMock(data=[], count=0))
        route_tables(mock_supabase, {"products": products_mock})

        from app.main import app
        from fastapi.testclient import TestClient
        client = TestClient(app)
        resp = client.get("/api/products")
        assert resp.status_code == 200

        eq_calls = [c.args for c in products_mock.eq.call_args_list]
        assert ("approval_status", "approved") in eq_calls
        assert ("is_active", True) in eq_calls
        is_calls = [c.args for c in products_mock.is_.call_args_list]
        assert ("deleted_at", "null") in is_calls


class TestCollectionVisibility:
    def test_collection_products_filters_embedded_product_moderation_state(self, mock_supabase):
        """SECURITY REGRESSION GUARD: this endpoint used to embed
        `products(*)` with no filter on the embedded row's own
        is_active/approval_status/deleted_at at all."""
        collections_mock = chainable_mock(MagicMock(data={"id": "coll-1"}))
        collection_products_mock = chainable_mock(MagicMock(data=[]))
        route_tables(mock_supabase, {
            "collections": collections_mock,
            "collection_products": collection_products_mock,
        })

        from app.main import app
        from fastapi.testclient import TestClient
        client = TestClient(app)
        resp = client.get("/api/collections/some-collection/products")
        assert resp.status_code == 200

        eq_calls = [c.args for c in collection_products_mock.eq.call_args_list]
        assert ("products.is_active", True) in eq_calls
        assert ("products.approval_status", "approved") in eq_calls
        is_calls = [c.args for c in collection_products_mock.is_.call_args_list]
        assert ("products.deleted_at", "null") in is_calls

        # select string must use !inner or the filters above are silently
        # ignored by PostgREST against a plain left-embed.
        select_call = collection_products_mock.select.call_args
        assert "products!inner" in select_call.args[0]
