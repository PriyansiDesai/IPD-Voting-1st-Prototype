from datetime import datetime, timezone
import os
from pathlib import Path
import sys
import threading
import time
import unittest
from unittest.mock import MagicMock, patch
from urllib.parse import urlparse
import uuid

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from voting.audit_ledger import (
    GENESIS_PREV_HASH,
    LedgerHashError,
    compute_encrypted_payload_hash,
    compute_ledger_block_hash,
)
import voting.postgres_db as postgres_db


class _FakeTransactionalDB:
    """
    In-memory transactional model of PostgreSQL `voter_participation`, `ballots`,
    `audit_ledger`, and transaction-scoped `pg_advisory_xact_lock(int, int)`.
    """

    def __init__(self, fail_on_ledger_insert=False):
        self.meta_lock = threading.Lock()
        self.advisory_locks = {}
        self.fail_on_ledger_insert = fail_on_ledger_insert
        self.participation = {}  # (sid, vid) -> dict
        self.ballots = []
        self.audit_ledger = []

    def get_advisory_lock(self, key_tuple):
        with self.meta_lock:
            if key_tuple not in self.advisory_locks:
                self.advisory_locks[key_tuple] = threading.Lock()
            return self.advisory_locks[key_tuple]


class _FakeTxCursor:
    def __init__(self, conn, cursor_factory=None):
        self.conn = conn
        self.cursor_factory = cursor_factory
        self.rowcount = 0
        self._one = None

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def execute(self, query, params=None):
        q = " ".join(query.split())
        self.conn.statements.append((q, params))
        self.rowcount = 0
        self._one = None
        db = self.conn.db

        if q.startswith("UPDATE voter_participation SET status = 'COMMITTED'"):
            sid, vid, token = params
            with db.meta_lock:
                row = self.conn.staged_participation.get((sid, vid)) or db.participation.get((sid, vid))
                if (
                    row
                    and row["status"] == "PENDING"
                    and row["reservation_token"] == token
                ):
                    updated = dict(row)
                    updated["status"] = "COMMITTED"
                    updated["reservation_token"] = None
                    self.conn.staged_participation[(sid, vid)] = updated
                    self.rowcount = 1
        elif q.startswith("INSERT INTO ballots"):
            sid, payload = params
            bid = len(db.ballots) + len(self.conn.staged_ballots) + 1
            self.conn.staged_ballots.append(
                {"ballot_id": bid, "session_id": sid, "encrypted_vote_payload": payload}
            )
            self.rowcount = 1
            self._one = {"ballot_id": bid}
        elif q.startswith("SELECT pg_advisory_xact_lock("):
            # Enforce exact 2-arg signature in SQL
            if "hashtext('audit_ledger'), hashtext(%s)" not in q:
                raise AssertionError(f"Unexpected advisory lock SQL: {q}")
            lock_obj = db.get_advisory_lock(("audit_ledger", params[0]))
            lock_obj.acquire()
            self.conn.held_locks.append(lock_obj)
            self._one = {"pg_advisory_xact_lock": ""}
        elif q.startswith("SELECT block_index, block_hash FROM audit_ledger"):
            sid = params[0]
            with db.meta_lock:
                rows = [
                    r for r in (db.audit_ledger + self.conn.staged_ledger)
                    if r["session_id"] == sid
                ]
            if rows:
                latest = max(rows, key=lambda r: r["block_index"])
                self._one = {
                    "block_index": latest["block_index"],
                    "block_hash": latest["block_hash"],
                }
            # Brief yield after tail read so any missing-lock race would collide on insert
            time.sleep(0.01)
        elif q.startswith("INSERT INTO audit_ledger"):
            if db.fail_on_ledger_insert:
                raise RuntimeError("Simulated PostgreSQL audit_ledger insert failure")
            sid, idx, ts, payload, payload_hash, prev_hash, block_hash = params
            with db.meta_lock:
                existing = [r for r in (db.audit_ledger + self.conn.staged_ledger) if r["session_id"] == sid]
                if any(r["block_index"] == idx for r in existing):
                    raise RuntimeError(f"UniqueViolation on (session_id, block_index)=({sid}, {idx})")
                if any(r["prev_hash"] == prev_hash for r in existing):
                    raise RuntimeError(f"UniqueViolation on (session_id, prev_hash)=({sid}, {prev_hash})")
            self.conn.staged_ledger.append(
                {
                    "session_id": sid,
                    "block_index": idx,
                    "timestamp": ts,
                    "encrypted_vote_payload": payload,
                    "payload_hash": payload_hash,
                    "prev_hash": prev_hash,
                    "block_hash": block_hash,
                }
            )
            self.rowcount = 1
        elif q.startswith("UPDATE voter_participation SET receipt_id"):
            receipt_id, sid, vid = params
            row = self.conn.staged_participation[(sid, vid)]
            row["receipt_id"] = receipt_id
            self.rowcount = 1
        else:
            raise AssertionError(f"Unexpected SQL statement in finalize_vote: {q}")

    def fetchone(self):
        return self._one


class _FakeTxConn:
    def __init__(self, db):
        self.db = db
        self.statements = []
        self.held_locks = []
        self.staged_participation = {}
        self.staged_ballots = []
        self.staged_ledger = []
        self.committed = False
        self.rolled_back = False

    def cursor(self, cursor_factory=None):
        return _FakeTxCursor(self, cursor_factory=cursor_factory)

    def commit(self):
        with self.db.meta_lock:
            self.db.participation.update(self.staged_participation)
            self.db.ballots.extend(self.staged_ballots)
            self.db.audit_ledger.extend(self.staged_ledger)
        self.committed = True
        self._clear_stage_and_release_locks()

    def rollback(self):
        self.rolled_back = True
        self._clear_stage_and_release_locks()

    def _clear_stage_and_release_locks(self):
        self.staged_participation.clear()
        self.staged_ballots.clear()
        self.staged_ledger.clear()
        while self.held_locks:
            self.held_locks.pop().release()


class _FakeTxPool:
    def __init__(self, db):
        self.db = db
        self.conns = []

    def getconn(self):
        conn = _FakeTxConn(self.db)
        self.conns.append(conn)
        return conn

    def putconn(self, conn):
        pass


class TestFinalizeVoteHashChainUnit(unittest.TestCase):
    def _make_repo(self, db):
        fake_pool = _FakeTxPool(db)
        fake_pg = MagicMock()
        fake_pg.pool.SimpleConnectionPool.return_value = fake_pool
        with patch.object(postgres_db, "psycopg2", fake_pg):
            repo = postgres_db.PostgresVotingRepository("postgresql://mock/mock")
        return repo, fake_pool

    def test_first_and_subsequent_blocks_chain_and_commit_together(self):
        db = _FakeTransactionalDB()
        tok1 = str(uuid.uuid4())
        tok2 = str(uuid.uuid4())
        db.participation[("SESS-M6", "V1")] = {"status": "PENDING", "reservation_token": tok1}
        db.participation[("SESS-M6", "V2")] = {"status": "PENDING", "reservation_token": tok2}

        repo, pool = self._make_repo(db)

        payload1 = '{"mode":"mlkem_aes256gcm","ciphertext":"ct-1"}'
        receipt1 = repo.finalize_vote("SESS-M6", "V1", tok1, payload1)
        payload2 = '{"mode":"mlkem_aes256gcm","ciphertext":"ct-2"}'
        receipt2 = repo.finalize_vote("SESS-M6", "V2", tok2, payload2)

        self.assertEqual(len(db.ballots), 2)
        self.assertEqual(len(db.audit_ledger), 2)
        self.assertTrue(pool.conns[0].committed)
        self.assertFalse(pool.conns[0].rolled_back)
        self.assertTrue(pool.conns[1].committed)
        self.assertEqual(db.participation[("SESS-M6", "V1")]["status"], "COMMITTED")
        self.assertEqual(db.participation[("SESS-M6", "V1")]["receipt_id"], receipt1)
        self.assertEqual(db.participation[("SESS-M6", "V2")]["receipt_id"], receipt2)

        # Lock acquired BEFORE reading tail in both transactions, using valid 2-arg signature
        for conn in pool.conns:
            sqls = [q for q, _ in conn.statements]
            lock_idx = next(i for i, q in enumerate(sqls) if "pg_advisory_xact_lock" in q)
            tail_idx = next(i for i, q in enumerate(sqls) if "SELECT block_index, block_hash" in q)
            self.assertLess(lock_idx, tail_idx)
            self.assertIn("pg_advisory_xact_lock(hashtext('audit_ledger'), hashtext(%s))", sqls[lock_idx])

        b0, b1 = db.audit_ledger
        self.assertEqual(b0["block_index"], 0)
        self.assertEqual(b0["prev_hash"], GENESIS_PREV_HASH)
        self.assertEqual(b0["payload_hash"], compute_encrypted_payload_hash(payload1))
        self.assertIsNotNone(b0["timestamp"].tzinfo)
        self.assertEqual(
            b0["block_hash"],
            compute_ledger_block_hash("SESS-M6", 0, b0["timestamp"], b0["payload_hash"], GENESIS_PREV_HASH),
        )

        self.assertEqual(b1["block_index"], 1)
        self.assertEqual(b1["prev_hash"], b0["block_hash"])
        self.assertEqual(b1["payload_hash"], compute_encrypted_payload_hash(payload2))
        self.assertEqual(
            b1["block_hash"],
            compute_ledger_block_hash("SESS-M6", 1, b1["timestamp"], b1["payload_hash"], b0["block_hash"]),
        )

    def test_rollback_on_ledger_failure_and_input_validation(self):
        db = _FakeTransactionalDB(fail_on_ledger_insert=True)
        tok = str(uuid.uuid4())
        db.participation[("SESS-FAIL", "V1")] = {"status": "PENDING", "reservation_token": tok}
        repo, pool = self._make_repo(db)

        with self.assertRaises(RuntimeError):
            repo.finalize_vote("SESS-FAIL", "V1", tok, "payload-fail")

        # Complete rollback: participation remains PENDING, no ballot or ledger row persisted
        self.assertEqual(len(pool.conns), 1)
        self.assertTrue(pool.conns[0].rolled_back)
        self.assertFalse(pool.conns[0].committed)
        self.assertEqual(db.participation[("SESS-FAIL", "V1")]["status"], "PENDING")
        self.assertEqual(db.participation[("SESS-FAIL", "V1")]["reservation_token"], tok)
        self.assertEqual(db.ballots, [])
        self.assertEqual(db.audit_ledger, [])

        # Invalid payload / whitespace session_id fail before touching connection pool
        with self.assertRaises(LedgerHashError):
            repo.finalize_vote("SESS-FAIL", "V1", tok, "")
        with self.assertRaises(LedgerHashError):
            repo.finalize_vote(" SESS-FAIL", "V1", tok, "data")
        self.assertEqual(len(pool.conns), 1)

    def test_concurrent_appends_in_one_session_serialize_cleanly(self):
        db = _FakeTransactionalDB()
        num_voters = 8
        tokens = []
        for i in range(num_voters):
            tok = str(uuid.uuid4())
            tokens.append((f"V{i}", tok, f"enc-payload-{i}"))
            db.participation[("SESS-CONC", f"V{i}")] = {
                "status": "PENDING",
                "reservation_token": tok,
            }

        repo, _ = self._make_repo(db)
        barrier = threading.Barrier(num_voters)
        errors = []
        receipts = []
        results_lock = threading.Lock()

        def worker(vid, tok, payload):
            try:
                barrier.wait(timeout=5)
                rcpt = repo.finalize_vote("SESS-CONC", vid, tok, payload)
                with results_lock:
                    receipts.append(rcpt)
            except Exception as exc:
                with results_lock:
                    errors.append(exc)

        threads = [threading.Thread(target=worker, args=item) for item in tokens]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=10)

        self.assertEqual(errors, [])
        self.assertEqual(len(receipts), num_voters)
        self.assertEqual(len(db.ballots), num_voters)
        self.assertEqual(len(db.audit_ledger), num_voters)

        ordered = sorted(db.audit_ledger, key=lambda r: r["block_index"])
        expected_prev = GENESIS_PREV_HASH
        for i, row in enumerate(ordered):
            self.assertEqual(row["block_index"], i)
            self.assertEqual(row["prev_hash"], expected_prev)
            self.assertEqual(row["payload_hash"], compute_encrypted_payload_hash(row["encrypted_vote_payload"]))
            self.assertEqual(
                row["block_hash"],
                compute_ledger_block_hash(
                    "SESS-CONC",
                    row["block_index"],
                    row["timestamp"],
                    row["payload_hash"],
                    row["prev_hash"],
                ),
            )
            expected_prev = row["block_hash"]


TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
HAS_TEST_POSTGRES = bool(TEST_DATABASE_URL)

if HAS_TEST_POSTGRES:
    import psycopg2


@unittest.skipUnless(
    HAS_TEST_POSTGRES,
    "PostgreSQL is unavailable; set TEST_DATABASE_URL targeting test_ipd_voting to run.",
)
class TestFinalizeVoteHashChainPostgres(unittest.TestCase):
    def _require_test_ipd_voting(self):
        parsed_db_name = urlparse(TEST_DATABASE_URL).path.lstrip("/")
        if parsed_db_name != "test_ipd_voting":
            raise ValueError(
                f"Refusing to run against '{parsed_db_name}'; TEST_DATABASE_URL must target 'test_ipd_voting'."
            )

    def _seed_unique_session(self, num_voters=3):
        uid = uuid.uuid4().hex[:12]
        session_id = f"M6_APPEND_SESS_{uid}"
        candidate_id = f"M6_APPEND_CAND_{uid}"
        session_choice_id = str(uuid.uuid4())
        voter_ids = [f"M6_APPEND_VOTER_{uid}_{i}" for i in range(num_voters)]

        conn = psycopg2.connect(TEST_DATABASE_URL)
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT current_database()")
                connected_db = cur.fetchone()[0]
                self.assertEqual(connected_db, "test_ipd_voting")

                for col in ("payload_hash", "prev_hash", "block_hash"):
                    cur.execute(
                        """
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = 'audit_ledger' AND column_name = %s
                        """,
                        (col,),
                    )
                    if cur.fetchone() is None:
                        raise RuntimeError(
                            f"public.audit_ledger missing M6 column '{col}'; apply migration 007 on test_ipd_voting first."
                        )

                cur.execute(
                    "INSERT INTO candidates (candidate_id, candidate_name) VALUES (%s, %s)",
                    (candidate_id, f"M6 Cand {uid}"),
                )
                cur.execute(
                    """
                    INSERT INTO voting_sessions
                        (session_id, title, question, session_type, start_time, end_time, status)
                    VALUES
                        (%s, %s, NULL, 'candidate_election',
                         CURRENT_TIMESTAMP - INTERVAL '1 hour',
                         CURRENT_TIMESTAMP + INTERVAL '1 hour',
                         'DRAFT')
                    """,
                    (session_id, f"M6 Append Test {uid}"),
                )
                cur.execute(
                    """
                    INSERT INTO session_choices
                        (session_choice_id, session_id, session_type, candidate_id)
                    VALUES (%s, %s, 'candidate_election', %s)
                    """,
                    (session_choice_id, session_id, candidate_id),
                )
                for vid in voter_ids:
                    cur.execute(
                        "INSERT INTO voters (voter_id, name, department, role) VALUES (%s, %s, %s, %s)",
                        (vid, f"M6 Voter {vid}", "QA", "Tester"),
                    )
                    cur.execute(
                        "INSERT INTO session_voters (session_id, voter_id) VALUES (%s, %s)",
                        (session_id, vid),
                    )
                cur.execute(
                    "UPDATE voting_sessions SET status = 'ACTIVE' WHERE session_id = %s",
                    (session_id,),
                )
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

        return {
            "session_id": session_id,
            "candidate_id": candidate_id,
            "session_choice_id": session_choice_id,
            "voter_ids": voter_ids,
        }

    def _cleanup_unique_session(self, fx):
        conn = psycopg2.connect(TEST_DATABASE_URL)
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT current_database()")
                if cur.fetchone()[0] != "test_ipd_voting":
                    raise RuntimeError("Cleanup aborted: connected database is not test_ipd_voting.")
                sid = fx["session_id"]
                cur.execute("DELETE FROM audit_ledger WHERE session_id = %s", (sid,))
                cur.execute("DELETE FROM ballots WHERE session_id = %s", (sid,))
                cur.execute("DELETE FROM voter_participation WHERE session_id = %s", (sid,))
                cur.execute("DELETE FROM security_audit_log WHERE session_id = %s", (sid,))
                cur.execute("DELETE FROM session_voters WHERE session_id = %s", (sid,))
                cur.execute("UPDATE voting_sessions SET status = 'DRAFT' WHERE session_id = %s", (sid,))
                cur.execute(
                    "DELETE FROM session_choices WHERE session_choice_id = %s AND session_id = %s",
                    (fx["session_choice_id"], sid),
                )
                cur.execute("DELETE FROM voting_sessions WHERE session_id = %s", (sid,))
                cur.execute("DELETE FROM candidates WHERE candidate_id = %s", (fx["candidate_id"],))
                for vid in fx["voter_ids"]:
                    cur.execute("DELETE FROM voters WHERE voter_id = %s", (vid,))
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def test_postgres_sequential_concurrent_and_rollback_appends(self):
        self._require_test_ipd_voting()
        fx = self._seed_unique_session(num_voters=6)
        repo = postgres_db.PostgresVotingRepository(TEST_DATABASE_URL)
        sid = fx["session_id"]
        try:
            # 1. Rollback on mid-transaction failure during ledger write leaves participation PENDING and 0 ballots
            ok, tok0, _ = repo.reserve_vote(sid, fx["voter_ids"][0], str(uuid.uuid4()))
            self.assertTrue(ok)
            with patch.object(
                postgres_db,
                "compute_ledger_block_hash",
                side_effect=RuntimeError("Injected mid-transaction hash failure"),
            ):
                with self.assertRaises(RuntimeError):
                    repo.finalize_vote(sid, fx["voter_ids"][0], tok0, "payload-should-rollback")

            verify_conn = psycopg2.connect(TEST_DATABASE_URL)
            try:
                with verify_conn.cursor() as cur:
                    cur.execute(
                        "SELECT status FROM voter_participation WHERE session_id = %s AND voter_id = %s",
                        (sid, fx["voter_ids"][0]),
                    )
                    self.assertEqual(cur.fetchone()[0], "PENDING")
                    cur.execute("SELECT COUNT(*) FROM ballots WHERE session_id = %s", (sid,))
                    self.assertEqual(cur.fetchone()[0], 0)
                    cur.execute("SELECT COUNT(*) FROM audit_ledger WHERE session_id = %s", (sid,))
                    self.assertEqual(cur.fetchone()[0], 0)
            finally:
                verify_conn.close()

            # 2. First block + subsequent block sequentially
            rcpt0 = repo.finalize_vote(sid, fx["voter_ids"][0], tok0, "payload-0")
            self.assertTrue(rcpt0)
            ok1, tok1, _ = repo.reserve_vote(sid, fx["voter_ids"][1], str(uuid.uuid4()))
            self.assertTrue(ok1)
            repo.finalize_vote(sid, fx["voter_ids"][1], tok1, "payload-1")

            # 3. Concurrent appends for remaining 4 voters in the same session
            tokens = []
            for vid in fx["voter_ids"][2:]:
                ok_v, tok_v, _ = repo.reserve_vote(sid, vid, str(uuid.uuid4()))
                self.assertTrue(ok_v)
                tokens.append((vid, tok_v, f"concurrent-payload-{vid}"))

            barrier = threading.Barrier(len(tokens))
            errors = []
            err_lock = threading.Lock()

            def worker(vid, tok, payload):
                try:
                    barrier.wait(timeout=5)
                    repo.finalize_vote(sid, vid, tok, payload)
                except Exception as exc:
                    with err_lock:
                        errors.append(exc)

            threads = [threading.Thread(target=worker, args=item) for item in tokens]
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=15)
            self.assertEqual(errors, [])

            # Verify full 6-block PostgreSQL hash chain against voting/audit_ledger.py
            check_conn = psycopg2.connect(TEST_DATABASE_URL)
            try:
                with check_conn.cursor() as cur:
                    cur.execute("SELECT COUNT(*) FROM ballots WHERE session_id = %s", (sid,))
                    self.assertEqual(cur.fetchone()[0], 6)

                    cur.execute(
                        """
                        SELECT block_index, timestamp, encrypted_vote_payload, payload_hash, prev_hash, block_hash
                        FROM audit_ledger
                        WHERE session_id = %s
                        ORDER BY block_index ASC
                        """,
                        (sid,),
                    )
                    ledger_rows = cur.fetchall()
            finally:
                check_conn.close()

            self.assertEqual(len(ledger_rows), 6)
            expected_prev = GENESIS_PREV_HASH
            for expected_idx, (idx, ts, payload, payload_h, prev_h, block_h) in enumerate(ledger_rows):
                self.assertEqual(idx, expected_idx)
                self.assertEqual(payload_h, compute_encrypted_payload_hash(payload))
                self.assertEqual(prev_h, expected_prev)
                self.assertEqual(
                    block_h,
                    compute_ledger_block_hash(sid, idx, ts, payload_h, prev_h),
                )
                expected_prev = block_h
        finally:
            if repo.pool and not repo.pool.closed:
                repo.pool.closeall()
            self._cleanup_unique_session(fx)


if __name__ == "__main__":
    unittest.main()
