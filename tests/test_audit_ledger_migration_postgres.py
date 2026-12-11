"""
tests/test_audit_ledger_migration_postgres.py
Focused PostgreSQL integration tests for voting/migrations/007_audit_ledger_hash_chain.sql.

Safety Guarantees:
- Requires TEST_DATABASE_URL and rejects any target database name other than `test_ipd_voting`.
- Verifies `SELECT current_database()` equals `'test_ipd_voting'` before executing any DDL/DML.
- Runs exclusively inside an explicit transaction using `CREATE TEMP TABLE audit_ledger` and
  `SET LOCAL search_path TO pg_temp, public` so `pg_temp.audit_ledger` shadows `public.audit_ledger`.
- Never calls `run_migrations()`, never commits, and rolls back every transaction in `finally`.
"""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import sys
import unittest
from urllib.parse import urlparse

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from voting.audit_ledger import (
    GENESIS_PREV_HASH,
    compute_encrypted_payload_hash,
    compute_ledger_block_hash,
)

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
HAS_TEST_POSTGRES = bool(TEST_DATABASE_URL)

if HAS_TEST_POSTGRES:
    import psycopg2
    from psycopg2 import errors as pg_errors

MIGRATION_007_PATH = (
    PROJECT_ROOT / "voting" / "migrations" / "007_audit_ledger_hash_chain.sql"
)


@unittest.skipUnless(
    HAS_TEST_POSTGRES,
    "PostgreSQL is unavailable; set TEST_DATABASE_URL targeting test_ipd_voting to run.",
)
class TestAuditLedgerMigration007Postgres(unittest.TestCase):
    @contextmanager
    def _shadowed_legacy_ledger_tx(self):
        parsed_db_name = urlparse(TEST_DATABASE_URL).path.lstrip("/")
        if parsed_db_name != "test_ipd_voting":
            raise ValueError(
                f"Refusing to run against '{parsed_db_name}'; TEST_DATABASE_URL must target 'test_ipd_voting'."
            )

        conn = psycopg2.connect(TEST_DATABASE_URL)
        try:
            conn.autocommit = True
            with conn.cursor() as cur:
                cur.execute("SELECT current_database()")
                connected_db = cur.fetchone()[0]
                self.assertEqual(
                    connected_db,
                    "test_ipd_voting",
                    f"Connected to '{connected_db}' instead of 'test_ipd_voting'.",
                )

            conn.autocommit = False
            with conn.cursor() as cur:
                cur.execute("BEGIN")
                cur.execute(
                    """
                    CREATE TEMP TABLE audit_ledger (
                        session_id TEXT NOT NULL,
                        block_index INTEGER NOT NULL,
                        timestamp TIMESTAMP WITH TIME ZONE NOT NULL,
                        encrypted_vote_payload TEXT NOT NULL,
                        PRIMARY KEY (session_id, block_index)
                    ) ON COMMIT DROP
                    """
                )
                cur.execute("SET LOCAL search_path TO pg_temp, public")

                cur.execute(
                    """
                    SELECT to_regclass('audit_ledger')::oid,
                           to_regclass('pg_temp.audit_ledger')::oid,
                           to_regclass('public.audit_ledger')::oid,
                           pg_my_temp_schema(),
                           c.relnamespace
                    FROM pg_class c
                    WHERE c.oid = to_regclass('audit_ledger')
                    """
                )
                row = cur.fetchone()
                self.assertIsNotNone(row, "Temporary audit_ledger table did not resolve.")
                resolved_oid, temp_oid, public_oid, temp_schema_oid, rel_ns_oid = row
                self.assertIsNotNone(temp_oid)
                self.assertEqual(resolved_oid, temp_oid)
                self.assertEqual(rel_ns_oid, temp_schema_oid)
                if public_oid is not None:
                    self.assertNotEqual(resolved_oid, public_oid)

                yield cur
        finally:
            try:
                conn.rollback()
            finally:
                conn.close()

    def _run_migration_007_sql(self, cur):
        sql = MIGRATION_007_PATH.read_text(encoding="utf-8")
        cur.execute(sql)

    def test_empty_table_migration_and_safe_rerun(self):
        with self._shadowed_legacy_ledger_tx() as cur:
            self._run_migration_007_sql(cur)
            # Rerun the exact migration SQL idempotently inside the same transaction
            self._run_migration_007_sql(cur)

            cur.execute("SELECT COUNT(*) FROM audit_ledger")
            self.assertEqual(cur.fetchone()[0], 0)

            cur.execute(
                """
                SELECT column_name, is_nullable
                FROM information_schema.columns
                WHERE table_schema = (SELECT nspname FROM pg_namespace WHERE oid = pg_my_temp_schema())
                  AND table_name = 'audit_ledger'
                """
            )
            cols = {name: nullable for name, nullable in cur.fetchall()}
            for required_col in ("payload_hash", "prev_hash", "block_hash"):
                self.assertIn(required_col, cols)
                self.assertEqual(cols[required_col], "NO")

    def test_valid_multi_session_backfill_matches_python_and_enforces_constraints(self):
        ist = timezone(timedelta(hours=5, minutes=30))
        est = timezone(timedelta(hours=-5))
        rows = [
            ("SESS-PG-B", 0, datetime(2026, 12, 11, 11, 0, 0, 0, tzinfo=timezone.utc), "fernet_hex_b0"),
            ("SESS-PG-A", 1, datetime(2026, 12, 11, 15, 31, 5, 4321, tzinfo=ist), '{"ct":"a1"}'),
            ("SESS-PG-A", 0, datetime(2026, 12, 11, 10, 0, 0, 0, tzinfo=timezone.utc), '{"ct":"a0"}'),
            ("SESS-PG-A", 2, datetime(2026, 12, 11, 5, 2, 0, 999999, tzinfo=est), '{"ct":"a2"}'),
        ]

        with self._shadowed_legacy_ledger_tx() as cur:
            for sid, idx, ts, payload in rows:
                cur.execute(
                    """
                    INSERT INTO audit_ledger (session_id, block_index, timestamp, encrypted_vote_payload)
                    VALUES (%s, %s, %s, %s)
                    """,
                    (sid, idx, ts, payload),
                )

            self._run_migration_007_sql(cur)

            cur.execute(
                """
                SELECT session_id, block_index, timestamp, encrypted_vote_payload,
                       payload_hash, prev_hash, block_hash
                FROM audit_ledger
                ORDER BY session_id ASC, block_index ASC
                """
            )
            migrated = cur.fetchall()
            self.assertEqual(len(migrated), 4)

            prev_by_session = {}
            expected_indices = {}
            for sid, idx, ts, payload, payload_h, prev_h, block_h in migrated:
                exp_idx = expected_indices.get(sid, 0)
                exp_prev = prev_by_session.get(sid, GENESIS_PREV_HASH)
                exp_payload_h = compute_encrypted_payload_hash(payload)
                exp_block_h = compute_ledger_block_hash(
                    session_id=sid,
                    block_index=idx,
                    timestamp=ts,
                    payload_hash=exp_payload_h,
                    prev_hash=exp_prev,
                )

                self.assertEqual(idx, exp_idx)
                self.assertEqual(payload_h, exp_payload_h)
                self.assertEqual(prev_h, exp_prev)
                self.assertEqual(block_h, exp_block_h)

                prev_by_session[sid] = block_h
                expected_indices[sid] = exp_idx + 1

            # Verify rerun preserves hashes and succeeds cleanly
            self._run_migration_007_sql(cur)

            # Verify CHECK and UNIQUE constraints reject bad hashes, bad session IDs, and forks
            valid_ts = datetime(2026, 12, 11, 12, 0, 0, tzinfo=timezone.utc)
            valid_p = "payload_constraint_test"
            valid_ph = compute_encrypted_payload_hash(valid_p)
            last_a_hash = prev_by_session["SESS-PG-A"]
            valid_bh = compute_ledger_block_hash("SESS-PG-A", 3, valid_ts, valid_ph, last_a_hash)

            bad_inserts = [
                # Non-hex / short / uppercase hashes
                ("SESS-PG-A", 3, valid_ts, valid_p, "not-64-hex", last_a_hash, valid_bh, pg_errors.CheckViolation),
                ("SESS-PG-A", 3, valid_ts, valid_p, valid_ph, last_a_hash.upper(), valid_bh, pg_errors.CheckViolation),
                ("SESS-PG-A", 3, valid_ts, valid_p, valid_ph, last_a_hash, "0" * 63, pg_errors.CheckViolation),
                # Negative block_index and invalid session_id
                ("SESS-PG-A", -1, valid_ts, valid_p, valid_ph, last_a_hash, valid_bh, pg_errors.CheckViolation),
                ("", 0, valid_ts, valid_p, valid_ph, GENESIS_PREV_HASH, valid_bh, pg_errors.CheckViolation),
                (" SESS-PAD", 0, valid_ts, valid_p, valid_ph, GENESIS_PREV_HASH, valid_bh, pg_errors.CheckViolation),
                # Duplicate prev_hash (chain fork) and duplicate block_hash
                ("SESS-PG-A", 3, valid_ts, valid_p, valid_ph, GENESIS_PREV_HASH, valid_bh, pg_errors.UniqueViolation),
                ("SESS-PG-A", 3, valid_ts, valid_p, valid_ph, last_a_hash, last_a_hash, pg_errors.UniqueViolation),
            ]
            for sid, idx, ts, payload, ph, prev_h, bh, exc_type in bad_inserts:
                cur.execute("SAVEPOINT sp_constraint")
                with self.assertRaises(exc_type):
                    cur.execute(
                        """
                        INSERT INTO audit_ledger
                            (session_id, block_index, timestamp, encrypted_vote_payload, payload_hash, prev_hash, block_hash)
                        VALUES (%s, %s, %s, %s, %s, %s, %s)
                        """,
                        (sid, idx, ts, payload, ph, prev_h, bh),
                    )
                cur.execute("ROLLBACK TO SAVEPOINT sp_constraint")
                cur.execute("RELEASE SAVEPOINT sp_constraint")

    def test_rejects_gaps_and_blank_or_whitespace_padded_session_ids(self):
        ts = datetime(2026, 12, 11, 10, 0, 0, tzinfo=timezone.utc)

        # 1. Gap [0, 2]
        with self._shadowed_legacy_ledger_tx() as cur:
            cur.execute(
                "INSERT INTO audit_ledger (session_id, block_index, timestamp, encrypted_vote_payload) VALUES (%s, %s, %s, %s)",
                ("SESS-GAP", 0, ts, "p0"),
            )
            cur.execute(
                "INSERT INTO audit_ledger (session_id, block_index, timestamp, encrypted_vote_payload) VALUES (%s, %s, %s, %s)",
                ("SESS-GAP", 2, ts, "p2"),
            )
            with self.assertRaises(pg_errors.RaiseException):
                self._run_migration_007_sql(cur)

        # 2. Missing genesis block [1]
        with self._shadowed_legacy_ledger_tx() as cur:
            cur.execute(
                "INSERT INTO audit_ledger (session_id, block_index, timestamp, encrypted_vote_payload) VALUES (%s, %s, %s, %s)",
                ("SESS-NO0", 1, ts, "p1"),
            )
            with self.assertRaises(pg_errors.RaiseException):
                self._run_migration_007_sql(cur)

        # 3. Blank or whitespace-padded session_ids
        for bad_sid in ("", "   ", " SESS-LEAD", "SESS-TRAIL ", "\tSESS-TAB"):
            with self._shadowed_legacy_ledger_tx() as cur:
                cur.execute(
                    "INSERT INTO audit_ledger (session_id, block_index, timestamp, encrypted_vote_payload) VALUES (%s, %s, %s, %s)",
                    (bad_sid, 0, ts, "p0"),
                )
                with self.assertRaises(pg_errors.RaiseException):
                    self._run_migration_007_sql(cur)


if __name__ == "__main__":
    unittest.main()
