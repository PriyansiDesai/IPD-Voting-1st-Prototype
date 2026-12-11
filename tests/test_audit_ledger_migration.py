from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from voting.audit_ledger import (
    GENESIS_PREV_HASH,
    compute_encrypted_payload_hash,
    compute_ledger_block_hash,
)
import voting.postgres_db as postgres_db


MIGRATION_007_PATH = (
    PROJECT_ROOT / "voting" / "migrations" / "007_audit_ledger_hash_chain.sql"
)


def _pg_sql_backfill_equivalent(rows):
    """
    Mirrors the exact SQL algorithm in 007_audit_ledger_hash_chain.sql so unit tests
    can verify row preservation, genesis resets, gap failure, and byte-exact
    hash parity with voting.audit_ledger without connecting to a live database.
    """
    working = [dict(row) for row in rows]
    ordered = sorted(working, key=lambda r: (r["session_id"], r["block_index"]))

    current_session = None
    expected_index = 0
    prev_hash = GENESIS_PREV_HASH

    for row in ordered:
        sid = row["session_id"]
        idx = row["block_index"]
        if not isinstance(sid, str) or not sid or sid != sid.strip():
            raise RuntimeError(
                f'audit_ledger migration 007 aborted: invalid blank or whitespace-padded session_id {sid!r} at block_index {idx}.'
            )
        if sid != current_session:
            current_session = sid
            expected_index = 0
            prev_hash = GENESIS_PREV_HASH

        if idx is None or idx != expected_index:
            raise RuntimeError(
                f'audit_ledger migration 007 aborted: session "{sid}" has '
                f"non-contiguous or inconsistent block_index {idx} (expected {expected_index})."
            )
        if not row.get("encrypted_vote_payload"):
            raise RuntimeError(
                f'audit_ledger migration 007 aborted: session "{sid}" block_index {idx} has empty payload.'
            )
        ts = row.get("timestamp")
        if ts is None:
            raise RuntimeError(
                f'audit_ledger migration 007 aborted: session "{sid}" block_index {idx} has NULL timestamp.'
            )

        payload_bytes = row["encrypted_vote_payload"].encode("utf-8")
        payload_hash = hashlib.sha256(payload_bytes).hexdigest()
        ts_utc = ts.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f+00:00")
        canonical_json = (
            "{"
            f'"block_index":{idx},'
            f'"payload_hash":{json.dumps(payload_hash)},'
            f'"prev_hash":{json.dumps(prev_hash)},'
            f'"session_id":{json.dumps(sid, ensure_ascii=False)},'
            f'"timestamp":{json.dumps(ts_utc)}'
            "}"
        )
        block_hash = hashlib.sha256(canonical_json.encode("utf-8")).hexdigest()

        existing_p = row.get("payload_hash")
        existing_prev = row.get("prev_hash")
        existing_b = row.get("block_hash")
        if existing_p is not None or existing_prev is not None or existing_b is not None:
            if existing_p != payload_hash or existing_prev != prev_hash or existing_b != block_hash:
                raise RuntimeError(
                    f'audit_ledger migration 007 aborted: session "{sid}" block_index {idx} '
                    "already has hash values inconsistent with canonical M6 hashes."
                )
        else:
            row["payload_hash"] = payload_hash
            row["prev_hash"] = prev_hash
            row["block_hash"] = block_hash

        prev_hash = block_hash
        expected_index += 1

    return working


class _FakeMigrationCursor:
    def __init__(self, conn):
        self.conn = conn
        self._results = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def execute(self, query, params=None):
        q = query.strip()
        if "FROM information_schema.columns" in q:
            self._results = [("version",), ("name",), ("hash",), ("applied_at",)]
        elif q.startswith("SELECT version, hash FROM schema_migrations"):
            self._results = sorted(
                [(v, meta["hash"]) for v, meta in self.conn.applied.items()]
            )
        elif q.startswith("INSERT INTO schema_migrations"):
            version, name, file_hash = params
            self.conn.pending_inserts[version] = {"name": name, "hash": file_hash}
        elif q.startswith("UPDATE schema_migrations SET hash"):
            file_hash, version = params
            self.conn.pending_updates[version] = file_hash
        elif "CREATE TABLE IF NOT EXISTS schema_migrations" in q:
            pass
        else:
            self.conn.executed_sql.append(query)
            if self.conn.fail_on_sql and self.conn.fail_on_sql in query:
                raise RuntimeError("simulated migration failure")


    def fetchall(self):
        return list(self._results)


class _FakeMigrationConn:
    def __init__(self, fail_on_sql=None):
        self.applied = {}
        self.pending_inserts = {}
        self.pending_updates = {}
        self.executed_sql = []
        self.rollbacks = 0
        self.commits = 0
        self.fail_on_sql = fail_on_sql

    def cursor(self):
        return _FakeMigrationCursor(self)

    def commit(self):
        self.commits += 1
        self.applied.update(self.pending_inserts)
        for v, h in self.pending_updates.items():
            if v in self.applied:
                self.applied[v]["hash"] = h
        self.pending_inserts.clear()
        self.pending_updates.clear()

    def rollback(self):
        self.rollbacks += 1
        self.pending_inserts.clear()
        self.pending_updates.clear()


class TestAuditLedgerMigration007(unittest.TestCase):
    def test_migration_007_sql_structure_safety_and_caveat(self):
        sql = MIGRATION_007_PATH.read_text(encoding="utf-8")

        # Documents legacy tamper-evidence caveat clearly
        self.assertIn("does NOT retroactively prove", sql)
        self.assertIn("at migration time", sql)

        # Preserves rows & never runs destructive or unrelated permission/retention changes
        upper_sql = sql.upper()
        for forbidden in ("DROP TABLE", "TRUNCATE", "DELETE FROM", "GRANT ", "REVOKE ", "PRUNE_RETAINED_DATA"):
            self.assertNotIn(forbidden, upper_sql)

        # Adds required columns idempotently and constrains them
        for col in ("payload_hash", "prev_hash", "block_hash"):
            self.assertIn(f"ADD COLUMN IF NOT EXISTS {col} TEXT", sql)
            self.assertIn(f"ALTER COLUMN {col} SET NOT NULL", sql)
            self.assertIn(f"{col} ~ '^[0-9a-f]{{64}}$'", sql)

        self.assertIn("repeat('0', 64)", sql)
        self.assertIn("ORDER BY session_id ASC, block_index ASC", sql)
        self.assertIn("block_index <> v_expected_index", sql)
        self.assertIn("RAISE EXCEPTION", sql)
        self.assertIn("uq_audit_ledger_session_block_hash", sql)
        self.assertIn("uq_audit_ledger_session_prev_hash", sql)
        self.assertIn("chk_audit_ledger_session_id_valid", sql)
        self.assertIn("invalid blank or whitespace-padded session_id", sql)

        # Canonical JSON key ordering matches voting/audit_ledger.py sorted keys
        self.assertIn(
            'to_char(r.timestamp AT TIME ZONE \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.US"+00:00"\')',
            sql,
        )
        key_order = re.findall(r'"(block_index|payload_hash|prev_hash|session_id|timestamp)":', sql)
        self.assertEqual(
            key_order,
            ["block_index", "payload_hash", "prev_hash", "session_id", "timestamp"],
        )

    def test_run_migrations_discovers_applies_and_skips_007_idempotently(self):
        fake_conn = _FakeMigrationConn()
        fake_pool = MagicMock()
        fake_pool.getconn.return_value = fake_conn

        fake_pg = MagicMock()
        fake_pg.pool.SimpleConnectionPool.return_value = fake_pool

        with patch.object(postgres_db, "psycopg2", fake_pg):
            repo = postgres_db.PostgresVotingRepository("postgresql://unused/unused")
            repo.run_migrations()

            self.assertIn(7, fake_conn.applied)
            self.assertEqual(fake_conn.applied[7]["name"], "007_audit_ledger_hash_chain.sql")
            expected_hash = hashlib.sha256(
                MIGRATION_007_PATH.read_text(encoding="utf-8").encode("utf-8")
            ).hexdigest()
            self.assertEqual(fake_conn.applied[7]["hash"], expected_hash)
            exec_count_after_first = len(fake_conn.executed_sql)
            self.assertEqual(exec_count_after_first, 7)

            # Rerun skips all already-applied migrations including 007
            repo.run_migrations()
            self.assertEqual(len(fake_conn.executed_sql), exec_count_after_first)

            # Tampered SQL hash triggers migration runner error
            fake_conn.applied[7]["hash"] = "0" * 64
            with self.assertRaises(ValueError) as ctx:
                repo.run_migrations()
            self.assertIn("007_audit_ledger_hash_chain.sql", str(ctx.exception))

    def test_run_migrations_rolls_back_on_007_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            mig_dir = Path(tmp)
            failing_sql = MIGRATION_007_PATH.read_text(encoding="utf-8")
            (mig_dir / "007_audit_ledger_hash_chain.sql").write_text(failing_sql, encoding="utf-8")

            fake_conn = _FakeMigrationConn(fail_on_sql="$migration_007$")
            fake_pool = MagicMock()
            fake_pool.getconn.return_value = fake_conn

            fake_pg = MagicMock()
            fake_pg.pool.SimpleConnectionPool.return_value = fake_pool

            with patch.object(postgres_db, "psycopg2", fake_pg):
                repo = postgres_db.PostgresVotingRepository("postgresql://unused/unused")
                with self.assertRaises(RuntimeError) as ctx:
                    repo.run_migrations(custom_migrations_dir=mig_dir)

            self.assertIn("007_audit_ledger_hash_chain.sql", str(ctx.exception))
            self.assertNotIn(7, fake_conn.applied)
            self.assertEqual(fake_conn.rollbacks, 1)

    def test_backfill_empty_and_multi_session_chains_match_audit_ledger_module(self):
        # Empty table succeeds
        self.assertEqual(_pg_sql_backfill_equivalent([]), [])

        ist = timezone(timedelta(hours=5, minutes=30))
        t0 = datetime(2026, 12, 11, 10, 0, 0, 0, tzinfo=timezone.utc)
        t1 = datetime(2026, 12, 11, 15, 31, 5, 4321, tzinfo=ist)
        t2 = datetime(2026, 12, 11, 10, 2, 0, 999999, tzinfo=timezone.utc)
        tb0 = datetime(2026, 12, 11, 11, 0, 0, 0, tzinfo=timezone.utc)

        legacy_rows = [
            {
                "session_id": "SESS-B",
                "block_index": 0,
                "timestamp": tb0,
                "encrypted_vote_payload": "fernet_hex_payload_b0",
            },
            {
                "session_id": "SESS-A",
                "block_index": 1,
                "timestamp": t1,
                "encrypted_vote_payload": '{"ciphertext":"ct1","version":"m5-mlkem-aes256gcm-v1"}',
            },
            {
                "session_id": "SESS-A",
                "block_index": 0,
                "timestamp": t0,
                "encrypted_vote_payload": '{"ciphertext":"ct0","version":"m5-mlkem-aes256gcm-v1"}',
            },
            {
                "session_id": "SESS-A",
                "block_index": 2,
                "timestamp": t2,
                "encrypted_vote_payload": '{"ciphertext":"ct2","version":"m5-mlkem-aes256gcm-v1"}',
            },
        ]

        migrated = _pg_sql_backfill_equivalent(legacy_rows)

        # Original block_index, timestamp, and payload preserved for every row
        by_key = {(r["session_id"], r["block_index"]): r for r in migrated}
        self.assertEqual(len(by_key), 4)
        self.assertEqual(by_key[("SESS-A", 1)]["timestamp"], t1)
        self.assertEqual(by_key[("SESS-A", 0)]["encrypted_vote_payload"], legacy_rows[2]["encrypted_vote_payload"])

        # Each session chains independently from GENESIS_PREV_HASH and matches voting/audit_ledger.py
        for sid, indices in [("SESS-A", [0, 1, 2]), ("SESS-B", [0])]:
            expected_prev = GENESIS_PREV_HASH
            for idx in indices:
                row = by_key[(sid, idx)]
                expected_payload_h = compute_encrypted_payload_hash(row["encrypted_vote_payload"])
                expected_block_h = compute_ledger_block_hash(
                    session_id=sid,
                    block_index=idx,
                    timestamp=row["timestamp"],
                    payload_hash=expected_payload_h,
                    prev_hash=expected_prev,
                )
                self.assertEqual(row["payload_hash"], expected_payload_h)
                self.assertEqual(row["prev_hash"], expected_prev)
                self.assertEqual(row["block_hash"], expected_block_h)
                expected_prev = expected_block_h

        # Rerun verification on already-backfilled rows succeeds identically
        rerun = _pg_sql_backfill_equivalent(migrated)
        self.assertEqual(rerun, migrated)

    def test_backfill_rejects_gaps_missing_zero_negative_indices_and_inconsistent_hashes(self):
        ts = datetime(2026, 12, 11, 10, 0, 0, tzinfo=timezone.utc)

        # Gap: [0, 2]
        with self.assertRaises(RuntimeError) as gap_ctx:
            _pg_sql_backfill_equivalent(
                [
                    {"session_id": "S-GAP", "block_index": 0, "timestamp": ts, "encrypted_vote_payload": "p0"},
                    {"session_id": "S-GAP", "block_index": 2, "timestamp": ts, "encrypted_vote_payload": "p2"},
                ]
            )
        self.assertIn("non-contiguous or inconsistent block_index 2 (expected 1)", str(gap_ctx.exception))

        # Missing block 0: [1, 2]
        with self.assertRaises(RuntimeError) as no_zero_ctx:
            _pg_sql_backfill_equivalent(
                [
                    {"session_id": "S-NO0", "block_index": 1, "timestamp": ts, "encrypted_vote_payload": "p1"},
                    {"session_id": "S-NO0", "block_index": 2, "timestamp": ts, "encrypted_vote_payload": "p2"},
                ]
            )
        self.assertIn("block_index 1 (expected 0)", str(no_zero_ctx.exception))

        # Negative index: [-1, 0]
        with self.assertRaises(RuntimeError) as neg_ctx:
            _pg_sql_backfill_equivalent(
                [
                    {"session_id": "S-NEG", "block_index": -1, "timestamp": ts, "encrypted_vote_payload": "pm1"},
                    {"session_id": "S-NEG", "block_index": 0, "timestamp": ts, "encrypted_vote_payload": "p0"},
                ]
            )
        self.assertIn("block_index -1 (expected 0)", str(neg_ctx.exception))

        # Pre-existing inconsistent hash rejected instead of silently overwritten
        with self.assertRaises(RuntimeError) as bad_hash_ctx:
            _pg_sql_backfill_equivalent(
                [
                    {
                        "session_id": "S-BADHASH",
                        "block_index": 0,
                        "timestamp": ts,
                        "encrypted_vote_payload": "p0",
                        "payload_hash": "f" * 64,
                        "prev_hash": GENESIS_PREV_HASH,
                        "block_hash": "e" * 64,
                    }
                ]
            )
        self.assertIn("inconsistent with canonical M6 hashes", str(bad_hash_ctx.exception))

        # Blank and whitespace-padded session_id rejected
        for bad_sid in ["", "   ", " SESS-1", "SESS-1 ", "\tSESS-1"]:
            with self.assertRaises(RuntimeError) as bad_sid_ctx:
                _pg_sql_backfill_equivalent(
                    [
                        {
                            "session_id": bad_sid,
                            "block_index": 0,
                            "timestamp": ts,
                            "encrypted_vote_payload": "p0",
                        }
                    ]
                )
            self.assertIn("invalid blank or whitespace-padded session_id", str(bad_sid_ctx.exception))

    def test_postgres_migration_test_rejects_non_test_ipd_voting_database_url(self):
        import tests.test_audit_ledger_migration_postgres as pg_mod

        case = pg_mod.TestAuditLedgerMigration007Postgres("test_empty_table_migration_and_safe_rerun")
        with patch.object(pg_mod, "TEST_DATABASE_URL", "postgresql://user:pass@localhost:5432/ipd_voting_prod"):
            with self.assertRaises(ValueError) as ctx:
                with case._shadowed_legacy_ledger_tx():
                    pass
        self.assertIn("must target 'test_ipd_voting'", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
