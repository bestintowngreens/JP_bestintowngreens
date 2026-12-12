#!/usr/bin/env python3
"""Run supabase/verify_no_public_policies.sql against a database (F-6).

    python scripts/verify_rls.py "postgresql://user:pass@host:5432/dbname"
    JP's Best in Town_DATABASE_URL=... python scripts/verify_rls.py

Exit code 0 = pass, 1 = the check failed (the reasons are printed), 2 = could
not run it (bad connection string, driver missing). Read-only. Point it at any
database you have just set up - a scratch one in CI, or production after a
migration batch. Needs psycopg2 (`pip install psycopg2-binary`).
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

SQL_FILE = Path(__file__).resolve().parents[2] / "supabase" / "verify_no_public_policies.sql"


def run(dsn: str) -> tuple[bool, str]:
    """Returns (passed, message). Raises only for problems that are not a check failure."""
    import psycopg2

    conn = psycopg2.connect(dsn)
    try:
        conn.autocommit = True
        with conn.cursor() as cur:
            try:
                cur.execute(SQL_FILE.read_text(encoding="utf-8"))
            except psycopg2.errors.RaiseException as e:
                return False, (e.diag.message_primary or str(e)).strip()
        notices = [n.strip() for n in conn.notices if "verify_no_public_policies" in n]
        return True, (notices[-1].removeprefix("NOTICE:").strip() if notices else "verify_no_public_policies: OK")
    finally:
        conn.close()


def main(argv: list[str]) -> int:
    dsn = argv[1] if len(argv) > 1 else os.environ.get("JP's Best in Town_DATABASE_URL", "")
    if not dsn:
        print(__doc__)
        return 2
    try:
        passed, message = run(dsn)
    except ImportError:
        print("psycopg2 is required: pip install psycopg2-binary")
        return 2
    except Exception as e:  # connection problems etc.
        print(f"Could not run the check: {e}")
        return 2
    print(message)
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
