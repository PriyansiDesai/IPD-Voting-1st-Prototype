"""
cli/ledger_cli.py
Read-only operator CLI for M6 persistent audit-ledger integrity verification.

Connects via DATABASE_URL, verifies a session's hash-chained audit_ledger and
ballot multiset parity inside a read-only REPEATABLE READ snapshot, closes the
connection pool, and prints sanitized JSON without database credentials,
ballot payloads, or voter data.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Any, Dict, List, Optional

from voting.audit_ledger import LedgerHashError, validate_session_id
from voting.postgres_db import PostgresVotingRepository


def _format_cli_output(result: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "session_id": result["session_id"],
        "valid": bool(result["valid"]),
        "block_count": int(result["block_count"]),
        "ballot_count": int(result["ballot_count"]),
        "missing_in_ledger_count": int(result["missing_in_ledger_count"]),
        "extra_in_ledger_count": int(result["extra_in_ledger_count"]),
        "error_category": result.get("error_category"),
        "block_index": result.get("block_index"),
    }


def verify_command(session_id: str) -> int:
    try:
        sid = validate_session_id(session_id)
    except LedgerHashError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    db_url = (os.environ.get("DATABASE_URL") or "").strip()
    if not db_url:
        print("Error: DATABASE_URL environment variable is required.", file=sys.stderr)
        return 1

    repo: Optional[PostgresVotingRepository] = None
    try:
        repo = PostgresVotingRepository(db_url)
        result = repo.verify_session_ledger(sid)
    except Exception as exc:
        # Never echo DATABASE_URL, credentials, payloads, or raw driver DSN details.
        print(
            f"Error: Ledger verification failed due to a configuration or database error ({type(exc).__name__}).",
            file=sys.stderr,
        )
        return 1
    finally:
        if repo is not None:
            pool = getattr(repo, "pool", None)
            if pool is not None and not getattr(pool, "closed", False):
                pool.closeall()

    summary = _format_cli_output(result)
    print(json.dumps(summary, indent=2, sort_keys=True))
    return 0 if summary["valid"] else 2


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Read-only operator CLI for M6 PostgreSQL audit-ledger verification."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    verify_cmd = subparsers.add_parser(
        "verify",
        help="Verify the hash chain and ballot parity of a voting session ledger (read-only).",
    )
    verify_cmd.add_argument("session_id", help="Voting session ID to verify")
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "verify":
        return verify_command(args.session_id)
    parser.error(f"Unknown command: {args.command}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
