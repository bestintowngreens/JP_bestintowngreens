"""Guards against ambiguous PostgREST embeds.

Migration 025 added a composite foreign key that gives orders two
relationships to addresses:

    orders      -> addresses        (address_id)  and (address_id, user_id)

PostgREST refuses a bare embed such as ``addresses(...)`` inside an
``orders`` select when more than one relationship exists (PGRST201), and
the API turns that into a 500. The in-memory fakes used by the rest of the
suite ignore select strings entirely, so nothing else here would notice.

This test is static: it reads the router source and fails if those embeds
are written without a disambiguating hint (``addresses!address_id(...)``).
"""
import pathlib
import re

ROUTERS = pathlib.Path(__file__).resolve().parent.parent / "app" / "routers"

# (bare embed pattern, required hint)
AMBIGUOUS = (re.compile(r"(?<![!\w])addresses\("), "addresses!address_id(...)")


def _select_strings_for(table: str):
    """Yield (file, lineno, text) for each .table("<table>").select(...) call."""
    call = re.compile(r'\.table\("%s"\)\s*\.select\((.*?)\)\s*(?:\.|\n\s*\.|$)' % table, re.S)
    for path in sorted(ROUTERS.glob("*.py")):
        src = path.read_text()
        for m in call.finditer(src):
            yield path.name, src.count("\n", 0, m.start()) + 1, m.group(1)


def test_orders_selects_do_not_embed_addresses_ambiguously():
    bad = [
        f"{f}:{ln}"
        for f, ln, text in _select_strings_for("orders")
        if AMBIGUOUS[0].search(text)
    ]
    assert not bad, f"bare addresses(...) embed on orders (use {AMBIGUOUS[1]}): {bad}"


def test_the_known_endpoints_use_the_hints():
    admin = (ROUTERS / "admin.py").read_text()
    orders = (ROUTERS / "orders.py").read_text()
    assert admin.count("addresses!address_id(") == 2  # list + CSV export
    assert "addresses!address_id(" in orders
