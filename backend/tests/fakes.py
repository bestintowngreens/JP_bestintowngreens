"""A small in-memory stand-in for the supabase-py client.

Why not MagicMock chains? A MagicMock happily returns whatever you
configured no matter what the code asks for, so a test like "the wrong
user's order stays unchanged" can't actually prove anything. This fake
stores real rows, applies .eq()/.in_()/... filters, and records every
write, so tests assert on final DB state and on "no write happened".

It mirrors one real supabase-py quirk on purpose: maybe_single().execute()
returns None (not an empty response) when zero rows match.
"""
import copy
import uuid
from types import SimpleNamespace


class Result:
    def __init__(self, data=None, count=None):
        self.data = data
        self.count = count


def _sort_key(value):
    # NULLs sort first ascending (PostgreSQL's DESC default puts them last in
    # ASC terms; tests here never depend on NULL placement).
    return (0, 0) if value is None else (1, value)


class FakeQuery:
    def __init__(self, db, table):
        self.db, self.table = db, table
        self.op = "select"
        self.payload = None
        self.filters = []
        self._single = None
        self._count = None
        self._limit = None
        self._on_conflict = None
        self._order = []          # [(column, desc)] in the order the code applied them
        self._range = None        # (start, end) inclusive, PostgREST-style

    # -- builders
    def select(self, cols="*", count=None):
        self.op, self._count = "select", count
        return self

    def insert(self, payload):
        self.op, self.payload = "insert", payload
        return self

    def update(self, payload):
        self.op, self.payload = "update", payload
        return self

    def delete(self):
        self.op = "delete"
        return self

    def upsert(self, payload, on_conflict=None):
        self.op, self.payload, self._on_conflict = "upsert", payload, on_conflict
        return self

    def eq(self, col, val):
        self.filters.append(("eq", col, val)); return self

    def neq(self, col, val):
        self.filters.append(("neq", col, val)); return self

    def in_(self, col, vals):
        self.filters.append(("in", col, list(vals))); return self

    def is_(self, col, val):
        self.filters.append(("is", col, None if val == "null" else val)); return self

    def ilike(self, col, val):
        self.filters.append(("ilike", col, val)); return self

    def gt(self, col, val):
        self.filters.append(("gt", col, val)); return self

    def gte(self, col, val):
        self.filters.append(("gte", col, val)); return self

    def lte(self, col, val):
        self.filters.append(("lte", col, val)); return self

    def overlaps(self, col, vals):
        self.filters.append(("ov", col, list(vals))); return self

    def lt(self, col, val):
        self.filters.append(("lt", col, val)); return self

    def order(self, col, desc=False, **_):
        self._order.append((col, bool(desc))); return self

    def range(self, start, end):
        self._range = (start, end); return self

    def limit(self, n):
        self._limit = n; return self

    def maybe_single(self):
        self._single = "maybe"; return self

    def single(self):
        self._single = "single"; return self

    # -- execution
    def _match(self, row):
        for op, col, val in self.filters:
            cur = self._get(row, col)
            if op == "eq" and not (cur == val): return False
            if op == "neq" and cur == val: return False
            if op == "in" and cur not in val: return False
            if op == "is" and cur != val: return False
            if op == "ilike":
                pat = str(val).replace("\\\\", "\x00").replace("\\%", "%").replace("\\_", "_").replace("\x00", "\\")
                if str(cur).lower() != pat.lower(): return False
            if op == "gt" and not (cur is not None and cur > val): return False
            if op == "lt" and not (cur is not None and cur < val): return False
            if op == "gte" and not (cur is not None and cur >= val): return False
            if op == "lte" and not (cur is not None and cur <= val): return False
            if op == "ov" and not (cur and set(cur) & set(val)): return False
        return True

    @staticmethod
    def _get(row, col):
        """Supports a dotted column path (e.g. "products.is_active") for
        filtering an *embedded* relation, the way PostgREST's own
        `.eq("related_table.column", ...)` does against a `!inner` embed.
        Only a single level of nesting is needed anywhere in this codebase."""
        if "." in col:
            head, _, rest = col.partition(".")
            nested = row.get(head)
            return nested.get(rest) if isinstance(nested, dict) else None
        return row.get(col)

    def execute(self):
        rows = self.db.tables.setdefault(self.table, [])
        self.db.log.append((self.table, self.op, copy.deepcopy(self.payload),
                            [tuple(f) for f in self.filters]))
        if self.op == "select":
            found = [copy.deepcopy(r) for r in rows if self._match(r)]
            total = len(found)  # exact count is taken before ordering/paging, as PostgREST does
            for col, desc in reversed(self._order):
                found.sort(key=lambda r, c=col: _sort_key(self._get(r, c)), reverse=desc)
            if self._range is not None:
                start, end = self._range
                found = found[start:end + 1]
            if self._limit is not None:
                found = found[: self._limit]
            if self._single:
                if not found:
                    if self._single == "maybe":
                        return None  # real postgrest-py behaviour
                    raise Exception("The result contains 0 rows")
                return Result(found[0])
            return Result(found, count=total if self._count else None)

        if self.op == "insert":
            if self.table in self.db.fail_on:
                raise self.db.fail_on[self.table]
            items = self.payload if isinstance(self.payload, list) else [self.payload]
            out = []
            for it in items:
                row = copy.deepcopy(it)
                row.setdefault("id", str(uuid.uuid4()))
                rows.append(row)
                out.append(copy.deepcopy(row))
            return Result(out)

        if self.op == "update":
            out = []
            for r in rows:
                if self._match(r):
                    r.update(copy.deepcopy(self.payload))
                    out.append(copy.deepcopy(r))
            return Result(out)

        if self.op == "upsert":
            keys = [k.strip() for k in (self._on_conflict or "id").split(",")]
            for r in rows:
                if all(r.get(k) == self.payload.get(k) for k in keys):
                    r.update(copy.deepcopy(self.payload))
                    return Result([copy.deepcopy(r)])
            row = copy.deepcopy(self.payload)
            row.setdefault("id", str(uuid.uuid4()))
            rows.append(row)
            return Result([copy.deepcopy(row)])

        if self.op == "delete":
            gone = [r for r in rows if self._match(r)]
            self.db.tables[self.table] = [r for r in rows if r not in gone]
            if self.table == "products":
                self._cascade_delete_children([r.get("id") for r in gone])
            return Result([copy.deepcopy(r) for r in gone])
        raise AssertionError(self.op)

    # Mirrors the `ON DELETE CASCADE` foreign keys onto products.id in
    # supabase/000_FRESH_SUPABASE_SETUP_JP_BEST_IN_TOWN.sql. A real delete
    # against products cascades these automatically; the fake has to do it
    # explicitly so tests that delete/rollback a product see the same
    # "no orphaned child rows" result a real Postgres delete would give.
    # order_items is deliberately NOT here — its FK is `ON DELETE NO ACTION`
    # (an order must keep its line items even after the product is gone).
    _CASCADE_CHILD_TABLES = (
        "product_images", "product_tags",
        "cart_items",
        "wishlist_items", "product_change_requests",
    )

    def _cascade_delete_children(self, product_ids):
        ids = {pid for pid in product_ids if pid is not None}
        if not ids:
            return
        for table in self._CASCADE_CHILD_TABLES:
            rows = self.db.tables.get(table)
            if rows:
                self.db.tables[table] = [r for r in rows if r.get("product_id") not in ids]


class _Bucket:
    def __init__(self, db, name):
        self.db, self.name = db, name

    def upload(self, path, contents, file_options=None):
        self.db.uploads.append({"bucket": self.name, "path": path, "bytes": contents, "opts": file_options})

    def remove(self, paths):
        self.db.removed.extend(paths)

    def create_signed_url(self, path, expires):
        return {"signedURL": f"https://signed.example/{self.name}/{path}?exp={expires}"}


class _Storage:
    def __init__(self, db):
        self.db = db

    def from_(self, name):
        return _Bucket(self.db, name)

    def get_bucket(self, name):
        return SimpleNamespace(public=self.db.bucket_public.get(name, False))


class _Admin:
    def __init__(self, db):
        self.db = db

    def update_user_by_id(self, uid, attrs):
        self.db.password_updates.append((uid, attrs))


class _Auth:
    def __init__(self, db):
        self.db = db
        self.admin = _Admin(db)

    def get_user(self, token):
        uid = self.db.tokens.get(token)
        if uid is None:
            raise Exception("invalid jwt")
        return SimpleNamespace(user=SimpleNamespace(id=uid))

    def sign_in_with_password(self, *a, **k):
        raise AssertionError(
            "sb.auth.sign_in_with_password() must never be called on the "
            "privileged backend client (it replaces the service-role session)"
        )


class _Rpc:
    def __init__(self, db, name, params):
        self.db, self.name, self.params = db, name, params

    def execute(self):
        self.db.rpc_calls.append((self.name, self.params))
        handler = self.db.rpc_handlers.get(self.name)
        if handler:
            return Result(handler(self.params))
        if self.name == "moderation_decide_change_request":
            return Result(_moderation_decide_change_request(self.db, self.params))
        return Result(None)


# Fake implementation of supabase/migrations/006_moderation_integrity.sql's
# moderation_decide_change_request() Postgres function, for tests that
# exercise the real request -> approve/reject/request-revision flow through
# FakeSupabase end-to-end (as opposed to test_moderation_integrity.py, which
# mocks the RPC response directly). Mirrors that function's logic closely
# enough to be a faithful stand-in: same status checks, same version/
# deleted_at staleness rules, same column set applied on approval.
_MODERATION_APPLIED_COLUMNS = (
    "title", "slug", "description", "category_id", "brand", "seller_name",
    "mrp", "sale_price", "stock_total", "dispatch_hours", "country_of_origin",
    "weight_kg", "return_policy", "cod_available", "is_returnable",
)


def _moderation_decide_change_request(db, params):
    decision = params.get("p_decision")
    actor_type = params.get("p_actor_type")
    actor_id = params.get("p_actor_id")
    notes = params.get("p_notes")

    if decision not in ("approved", "rejected", "needs_revision"):
        raise Exception(f"invalid_decision: {decision}")
    if actor_type == "admin":
        if actor_id is None or not any(a.get("id") == actor_id for a in db.tables.get("admin_users", [])):
            raise Exception("not_authorized")
    elif actor_type != "system":
        raise Exception(f"invalid_actor_type: {actor_type}")

    request = next((r for r in db.tables.get("product_change_requests", []) if r.get("id") == params.get("p_request_id")), None)
    if request is None:
        raise Exception("request_not_found")

    if request.get("status") != "pending":
        return {"result": "already_processed", "status": request.get("status")}

    product = next((p for p in db.tables.get("products", []) if p.get("id") == request.get("product_id")), None)

    def _stale(reason, **extra):
        request["status"] = "stale"
        request["reviewed_at"] = "now()"
        request["reviewed_by"] = actor_id
        return {"result": "stale", "reason": reason, **extra}

    if product is None:
        return _stale("product_not_found")

    if decision == "approved":
        if product.get("deleted_at") is not None:
            return _stale("product_deleted")
        if request.get("base_version", 1) != product.get("version", 1):
            return _stale("version_conflict", expected_version=request.get("base_version", 1), current_version=product.get("version", 1))

        new_version = product.get("version", 1) + 1
        proposed = request.get("proposed_data") or {}
        for col in _MODERATION_APPLIED_COLUMNS:
            if col in proposed:
                product[col] = proposed[col]
        product["approval_status"] = "approved"
        product["is_active"] = True
        product["version"] = new_version
        product["updated_at"] = "now()"

        request["status"] = "approved"
        request["reviewed_at"] = "now()"
        request["reviewed_by"] = actor_id
        request["internal_notes"] = notes if notes is not None else request.get("internal_notes")
        return {"result": "approved", "new_version": new_version}

    # rejected / needs_revision: product columns are untouched except for a
    # brand-new listing, which has no separate "before" row to leave alone.
    if request.get("change_type") == "new":
        product["approval_status"] = decision
        product["is_active"] = False

    request["status"] = decision
    request["reviewed_at"] = "now()"
    request["reviewed_by"] = actor_id
    request["admin_notes"] = notes
    return {"result": decision}


class FakeSupabase:
    def __init__(self):
        self.tables = {}
        self.log = []
        self.uploads = []
        self.removed = []
        self.password_updates = []
        self.rpc_calls = []
        self.rpc_handlers = {}
        self.tokens = {}            # bearer token -> user id
        self.bucket_public = {}
        self.storage = _Storage(self)
        self.auth = _Auth(self)
        self.fail_on: dict[str, Exception] = {}   # table -> exception raised on insert

    def table(self, name):
        return FakeQuery(self, name)

    def rpc(self, name, params=None):
        return _Rpc(self, name, params or {})

    # -- test helpers
    def seed(self, table, *rows):
        self.tables.setdefault(table, []).extend(copy.deepcopy(list(rows)))

    def rows(self, table):
        return copy.deepcopy(self.tables.get(table, []))

    def one(self, table, **where):
        for r in self.tables.get(table, []):
            if all(r.get(k) == v for k, v in where.items()):
                return copy.deepcopy(r)
        return None

    def writes(self, table=None, ops=("insert", "update", "upsert", "delete")):
        return [e for e in self.log if e[1] in ops and (table is None or e[0] == table)]
