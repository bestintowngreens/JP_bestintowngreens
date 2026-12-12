"""Tiny in-memory stand-in for the Supabase client, just rich enough for the
product-creation code: select/eq/in_/order/limit/single, insert (with UNIQUE
enforcement on the columns the real schema makes unique), delete (with the
ON DELETE CASCADE the schema declares) and update."""
import uuid
from types import SimpleNamespace

UNIQUE = {"products": ["slug"], "collections": ["slug"]}
CASCADE = {"products": [("product_images", "product_id"),
                        ("collection_products", "product_id"),
                        ("product_change_requests", "product_id")]}


class FakeDB:
    def __init__(self):
        self.tables: dict[str, list[dict]] = {}
        self.fail_on: dict[str, Exception] = {}   # table -> exception raised on insert

    def table(self, name):
        return Query(self, name)

    def rows(self, name):
        return self.tables.setdefault(name, [])

    def seed(self, name, rows):
        for r in rows:
            r.setdefault("id", str(uuid.uuid4()))
            self.rows(name).append(r)
        return rows


class Query:
    def __init__(self, db, name):
        self.db, self.name = db, name
        self.op, self.payload, self.filters, self._single = "select", None, [], False

    def select(self, *a, **k): self.op = "select"; return self
    def insert(self, payload): self.op, self.payload = "insert", payload; return self
    def update(self, payload): self.op, self.payload = "update", payload; return self
    def delete(self): self.op = "delete"; return self
    def eq(self, col, val): self.filters.append(lambda r: r.get(col) == val); return self
    def in_(self, col, vals): self.filters.append(lambda r: r.get(col) in list(vals)); return self
    def order(self, *a, **k): return self
    def limit(self, *a): return self
    def maybe_single(self): self._single = True; return self
    def single(self): self._single = True; return self

    def _match(self):
        return [r for r in self.db.rows(self.name) if all(f(r) for f in self.filters)]

    def execute(self):
        rows = self.db.rows(self.name)
        if self.op == "select":
            data = [dict(r) for r in self._match()]
            return SimpleNamespace(data=(data[0] if data else None) if self._single else data, count=len(data))
        if self.op == "insert":
            if self.name in self.db.fail_on:
                raise self.db.fail_on[self.name]
            items = self.payload if isinstance(self.payload, list) else [self.payload]
            out = []
            for item in items:
                item = dict(item)
                for col in UNIQUE.get(self.name, []):
                    if item.get(col) is not None and any(r.get(col) == item[col] for r in rows):
                        raise Exception(f'duplicate key value violates unique constraint "{self.name}_{col}_key" (23505)')
                item.setdefault("id", str(uuid.uuid4()))
                rows.append(item)
                out.append(dict(item))
            return SimpleNamespace(data=out)
        if self.op == "update":
            for r in self._match():
                r.update(self.payload)
            return SimpleNamespace(data=[])
        if self.op == "delete":
            doomed = self._match()
            for r in doomed:
                rows.remove(r)
                for child, col in CASCADE.get(self.name, []):
                    self.db.tables[child] = [c for c in self.db.rows(child) if c.get(col) != r["id"]]
            return SimpleNamespace(data=[])
