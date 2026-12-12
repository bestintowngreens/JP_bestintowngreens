#!/usr/bin/env python3
"""Static (AST) route-shadowing scan.

Starlette/FastAPI match routes in registration order. If a dynamic route
such as  GET /products/{product_id}  is registered before a static route
such as  GET /products/export.csv , the static route is unreachable — the
request is captured by the dynamic one with product_id="export.csv".

This script never imports the app. It parses backend/app/main.py for the
include_router() prefixes and order, parses every router module for its
@router.<method>("path") decorators in source order, flattens them into the
real registration order, and reports every pair where an EARLIER dynamic
route would capture a LATER route (same HTTP method).

Usage:  python scripts/check_route_shadowing.py      (exit code 1 on findings)
"""
from __future__ import annotations

import ast
import re
import sys
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
METHODS = {"get", "post", "put", "patch", "delete", "head", "options"}
PARAM = re.compile(r"^\{[^}]+\}$")
PATH_PARAM = re.compile(r"^\{[^}:]+:path\}$")


def _const_str(node) -> str | None:
    return node.value if isinstance(node, ast.Constant) and isinstance(node.value, str) else None


def module_routes(path: Path) -> tuple[str, list[tuple[str, str, int]]]:
    """Returns (router_prefix, [(METHOD, path, lineno), ...]) in source order."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    prefix = ""
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Assign)
            and isinstance(node.value, ast.Call)
            and getattr(node.value.func, "id", None) == "APIRouter"
        ):
            for kw in node.value.keywords:
                if kw.arg == "prefix":
                    prefix = _const_str(kw.value) or ""
    routes = []
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for dec in node.decorator_list:
                if (
                    isinstance(dec, ast.Call)
                    and isinstance(dec.func, ast.Attribute)
                    and dec.func.attr in METHODS
                    and dec.args
                ):
                    p = _const_str(dec.args[0])
                    if p is not None:
                        routes.append((dec.func.attr.upper(), p, dec.lineno))
    return prefix, routes


def mounted_routers(main_py: Path) -> list[tuple[str, str]]:
    """[(router_module_file, mount_prefix)] in include_router() order."""
    tree = ast.parse(main_py.read_text(encoding="utf-8"))
    alias_to_module: dict[str, str] = {}
    for node in tree.body:
        if isinstance(node, ast.ImportFrom) and node.module == "app.routers":
            for a in node.names:
                alias_to_module[a.asname or a.name] = a.name
        elif isinstance(node, ast.ImportFrom) and node.module and node.module.startswith("app.routers."):
            mod = node.module.split(".")[-1]
            for a in node.names:
                if a.name == "router":
                    alias_to_module[a.asname or a.name] = mod
    mounts = []
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "include_router"
            and node.args
        ):
            arg = node.args[0]
            if isinstance(arg, ast.Attribute) and isinstance(arg.value, ast.Name):
                module = alias_to_module.get(arg.value.id, arg.value.id)
            elif isinstance(arg, ast.Name):
                module = alias_to_module.get(arg.id, arg.id)
            else:
                continue
            prefix = ""
            for kw in node.keywords:
                if kw.arg == "prefix":
                    prefix = _const_str(kw.value) or ""
            mounts.append((node.lineno, module, prefix))
    mounts.sort()
    return [(m, p) for _, m, p in mounts]


def full_path(*parts: str) -> str:
    joined = "/".join(p.strip("/") for p in parts if p and p.strip("/"))
    return "/" + joined


def captures(earlier: str, later: str) -> bool:
    """True if a request to the literal-ish path `later` would be matched by
    the route pattern `earlier`. `later` may itself contain {params}; a
    param segment in `later` is treated as an arbitrary value (so a dynamic
    route registered before another dynamic route that it fully covers is
    flagged only when the covered segments are literals — see below)."""
    e = earlier.strip("/").split("/")
    l = later.strip("/").split("/")
    for i, seg in enumerate(e):
        if PATH_PARAM.match(seg):
            return True  # {x:path} swallows the rest
        if i >= len(l):
            return False
        if PARAM.match(seg):
            continue  # matches any single non-slash segment
        if seg != l[i]:
            return False
    return len(e) == len(l)


def is_static(path: str) -> bool:
    return "{" not in path


def scan() -> list[str]:
    flat = []  # (METHOD, full_path, file, lineno)
    for module, mount in mounted_routers(APP / "main.py"):
        f = APP / "routers" / f"{module}.py"
        if not f.exists():
            continue
        rprefix, routes = module_routes(f)
        for method, path, lineno in routes:
            flat.append((method, full_path(mount, rprefix, path), f.name, lineno))

    findings = []
    for j, (m2, p2, f2, l2) in enumerate(flat):
        for m1, p1, f1, l1 in flat[:j]:
            if m1 != m2 or is_static(p1):
                continue
            # earlier dynamic route p1 vs later route p2. Only report when p2
            # has a literal segment where p1 has a parameter (i.e. p2 is the
            # more specific route being swallowed), or p2 is fully static.
            if not captures(p1, p2):
                continue
            e = p1.strip("/").split("/")
            l = p2.strip("/").split("/")
            more_specific = any(
                PARAM.match(a) and not PARAM.match(b) for a, b in zip(e, l)
            )
            if is_static(p2) or more_specific:
                findings.append(
                    f"{m2} {p2}  ({f2}:{l2}) is shadowed by earlier {m1} {p1}  ({f1}:{l1})"
                )
    return findings


def main() -> int:
    findings = scan()
    if findings:
        print("ROUTE SHADOWING FOUND:")
        for f in findings:
            print("  -", f)
        return 1
    print("OK: no static route is shadowed by an earlier dynamic route.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
