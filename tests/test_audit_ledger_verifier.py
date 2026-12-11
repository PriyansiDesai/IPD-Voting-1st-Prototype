from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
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


def _build_valid_chain(session_id: str, payloads):
    t0 = datetime(2026, 12, 11, 14, 0, 0, tzinfo=timezone.utc)
    ledger_rows = []
    ballot_payloads = []
    prev = GENESIS_PREV_HASH
    for idx, payload in enumerate(payloads):
        ts = t0 + timedelta(seconds=idx)
        ph = compute_encrypted_payload_hash(payload)
        bh = compute_ledger_block_hash(session_id, idx, ts, ph, prev)
        ledger_rows.append(
            {
                "block_index": idx,
                "timestamp": ts,
                "encrypted_vote_payload": payload,
                "payload_hash": ph,
                "prev_hash": prev,
                "block_hash": bh,
            }
        )
        ballot_payloads.append(payload)
        prev = bh
    return ledger_rows, ballot_payloads


class _FakeReadCursor:
    def __init__(self, conn):
        self.conn = conn
        self._rows = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def execute(self, query, params=None):
        q = " ".join(query.split())
        self.conn.statements.append((q, params))
        if q.startswith("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"):
            self._rows = []
            self._one = None
        elif "FROM voting_sessions" in q:
            self._one = (1,) if self.conn.session_exists else None
        elif "FROM audit_ledger" in q:
            self._rows = [dict(r) for r in self.conn.ledger_rows]
        elif "FROM ballots" in q:
            self._rows = [{"encrypted_vote_payload": p} for p in self.conn.ballot_payloads]
        else:
            raise AssertionError(f"Unexpected SQL in verify_session_ledger: {q}")

    def fetchone(self):
        return self._one

    def fetchall(self):
        return list(self._rows)


class _FakeReadConn:
    def __init__(self, ledger_rows, ballot_payloads, session_exists=True):
        self.ledger_rows = ledger_rows
        self.ballot_payloads = ballot_payloads
        self.session_exists = session_exists
        self.statements = []
        self.rolled_back = False
        self.committed = False

    def cursor(self, cursor_factory=None):
        return _FakeReadCursor(self)

    def rollback(self):
        self.rolled_back = True

    def commit(self):
        self.committed = True


class TestVerifySessionLedgerUnit(unittest.TestCase):
    def _verify_via_mock_repo(self, session_id, ledger_rows, ballot_payloads, session_exists=True):
        fake_conn = _FakeReadConn(ledger_rows, ballot_payloads, session_exists=session_exists)
        fake_pool = MagicMock()
        fake_pool.getconn.return_value = fake_conn
        fake_pg = MagicMock()
        fake_pg.pool.SimpleConnectionPool.return_value = fake_pool

        with patch.object(postgres_db, "psycopg2", fake_pg):
            repo = postgres_db.PostgresVotingRepository("postgresql://mock/mock")
            result = repo.verify_session_ledger(session_id)

        fake_pool.putconn.assert_called_once_with(fake_conn)
        return result, fake_conn

    def test_valid_empty_and_multi_block_chain_with_read_only_snapshot(self):
        # Nonexistent session is NOT reported as a valid empty election
        missing_res, missing_conn = self._verify_via_mock_repo(
            "SESS-DOES-NOT-EXIST", [], [], session_exists=False
        )
        self.assertFalse(missing_res["valid"])
        self.assertEqual(missing_res["error_category"], "session_not_found")
        self.assertIsNone(missing_res["block_index"])
        self.assertIsNone(missing_res["head_block_hash"])
        self.assertTrue(missing_conn.rolled_back)

        # Real empty session with 0 ballots IS valid
        empty_res, empty_conn = self._verify_via_mock_repo("SESS-EMPTY", [], [], session_exists=True)
        self.assertTrue(empty_res["valid"])
        self.assertEqual(empty_res["block_count"], 0)
        self.assertEqual(empty_res["ballot_count"], 0)
        self.assertIsNone(empty_res["head_block_hash"])
        self.assertIsNone(empty_res["error_category"])
        self.assertIsNone(empty_res["block_index"])
        self.assertTrue(empty_conn.rolled_back)
        self.assertFalse(empty_conn.committed)

        # Multi-block chain including identical encrypted payload strings (multiset test)
        payloads = ["SECRET-PAYLOAD-0", "SECRET-PAYLOAD-1", "SECRET-PAYLOAD-0"]
        ledger_rows, ballot_payloads = _build_valid_chain("SESS-OK", payloads)
        res, conn = self._verify_via_mock_repo("SESS-OK", ledger_rows, ballot_payloads)

        self.assertTrue(res["valid"])
        self.assertEqual(res["session_id"], "SESS-OK")
        self.assertEqual(res["block_count"], 3)
        self.assertEqual(res["ballot_count"], 3)
        self.assertEqual(res["head_block_hash"], ledger_rows[-1]["block_hash"])
        self.assertIsNone(res["error_category"])
        self.assertIsNone(res["block_index"])
        self.assertEqual(res["missing_in_ledger_count"], 0)
        self.assertEqual(res["extra_in_ledger_count"], 0)

        # Consistent read-only REPEATABLE READ snapshot started before SELECTs
        sqls = [q for q, _ in conn.statements]
        self.assertEqual(sqls[0], "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        self.assertIn("FROM voting_sessions", sqls[1])
        self.assertIn("FROM audit_ledger", sqls[2])
        self.assertIn("FROM ballots", sqls[3])
        self.assertTrue(conn.rolled_back)
        self.assertFalse(conn.committed)

        # Result never leaks encrypted payloads or voter data
        serialized = json.dumps(res)
        self.assertNotIn("SECRET-PAYLOAD-0", serialized)
        self.assertNotIn("SECRET-PAYLOAD-1", serialized)
        self.assertNotIn("voter", serialized.lower())

    def test_detects_tampered_payload_hash_link_and_timestamp(self):
        base_ledger, base_ballots = _build_valid_chain("SESS-TAMPER", ["p0", "p1", "p2"])

        # 1. Tampered encrypted payload (payload_hash mismatch)
        rows = [dict(r) for r in base_ledger]
        rows[1]["encrypted_vote_payload"] = "p1-tampered"
        res, _ = self._verify_via_mock_repo("SESS-TAMPER", rows, base_ballots)
        self.assertFalse(res["valid"])
        self.assertEqual(res["error_category"], "payload_hash_mismatch")
        self.assertEqual(res["block_index"], 1)
        self.assertIsNone(res["head_block_hash"])

        # 2. Tampered payload + recomputed payload_hash without updating block_hash
        rows = [dict(r) for r in base_ledger]
        rows[1]["encrypted_vote_payload"] = "p1-tampered"
        rows[1]["payload_hash"] = compute_encrypted_payload_hash("p1-tampered")
        res, _ = self._verify_via_mock_repo("SESS-TAMPER", rows, base_ballots)
        self.assertFalse(res["valid"])
        self.assertEqual(res["error_category"], "block_hash_mismatch")
        self.assertEqual(res["block_index"], 1)

        # 3. Tampered timestamp (canonical header block_hash mismatch)
        rows = [dict(r) for r in base_ledger]
        rows[2]["timestamp"] = rows[2]["timestamp"] + timedelta(seconds=1)
        res, _ = self._verify_via_mock_repo("SESS-TAMPER", rows, base_ballots)
        self.assertFalse(res["valid"])
        self.assertEqual(res["error_category"], "block_hash_mismatch")
        self.assertEqual(res["block_index"], 2)

        # 4. Tampered prev_hash on genesis and subsequent block
        rows = [dict(r) for r in base_ledger]
        rows[0]["prev_hash"] = "f" * 64
        res, _ = self._verify_via_mock_repo("SESS-TAMPER", rows, base_ballots)
        self.assertFalse(res["valid"])
        self.assertEqual(res["error_category"], "prev_hash_mismatch")
        self.assertEqual(res["block_index"], 0)

        rows = [dict(r) for r in base_ledger]
        rows[2]["prev_hash"] = "e" * 64
        res, _ = self._verify_via_mock_repo("SESS-TAMPER", rows, base_ballots)
        self.assertFalse(res["valid"])
        self.assertEqual(res["error_category"], "prev_hash_mismatch")
        self.assertEqual(res["block_index"], 2)

        # 5. Uppercase stored hash rejected strictly
        rows = [dict(r) for r in base_ledger]
        rows[0]["block_hash"] = rows[0]["block_hash"].upper()
        res, _ = self._verify_via_mock_repo("SESS-TAMPER", rows, base_ballots)
        self.assertFalse(res["valid"])
        self.assertEqual(res["error_category"], "block_hash_mismatch")
        self.assertEqual(res["block_index"], 0)

    def test_detects_index_gaps_and_ballot_ledger_multiset_mismatches(self):
        base_ledger, base_ballots = _build_valid_chain("SESS-GAP", ["p0", "p1", "p2"])

        # Gap [0, 2] -> missing block 1
        res_gap, _ = self._verify_via_mock_repo("SESS-GAP", [base_ledger[0], base_ledger[2]], base_ballots)
        self.assertFalse(res_gap["valid"])
        self.assertEqual(res_gap["error_category"], "index_gap")
        self.assertEqual(res_gap["block_index"], 1)

        # Missing block 0 ([1, 2]) -> missing block 0
        res_no0, _ = self._verify_via_mock_repo("SESS-GAP", [base_ledger[1], base_ledger[2]], base_ballots)
        self.assertFalse(res_no0["valid"])
        self.assertEqual(res_no0["error_category"], "index_gap")
        self.assertEqual(res_no0["block_index"], 0)

        # Negative block index
        neg_row = dict(base_ledger[0])
        neg_row["block_index"] = -1
        res_neg, _ = self._verify_via_mock_repo("SESS-GAP", [neg_row], base_ballots)
        self.assertFalse(res_neg["valid"])
        self.assertEqual(res_neg["error_category"], "index_gap")
        self.assertEqual(res_neg["block_index"], -1)

        # Multiset mismatch: extra ballot in ballots (missing in ledger)
        res_missing, _ = self._verify_via_mock_repo("SESS-GAP", base_ledger, base_ballots + ["p-extra"])
        self.assertFalse(res_missing["valid"])
        self.assertEqual(res_missing["error_category"], "ballot_ledger_mismatch")
        self.assertEqual(res_missing["missing_in_ledger_count"], 1)
        self.assertEqual(res_missing["extra_in_ledger_count"], 0)

        # Multiset mismatch: ballot deleted from ballots (extra in ledger at index 1)
        res_extra, _ = self._verify_via_mock_repo("SESS-GAP", base_ledger, [base_ballots[0], base_ballots[2]])
        self.assertFalse(res_extra["valid"])
        self.assertEqual(res_extra["error_category"], "ballot_ledger_mismatch")
        self.assertEqual(res_extra["missing_in_ledger_count"], 0)
        self.assertEqual(res_extra["extra_in_ledger_count"], 1)
        self.assertEqual(res_extra["block_index"], 1)

        # Multiset mismatch with same cardinality (duplicate vs swapped payload)
        res_dup, _ = self._verify_via_mock_repo("SESS-GAP", base_ledger, ["p0", "p0", "p2"])
        self.assertFalse(res_dup["valid"])
        self.assertEqual(res_dup["error_category"], "ballot_ledger_mismatch")
        self.assertEqual(res_dup["missing_in_ledger_count"], 1)
        self.assertEqual(res_dup["extra_in_ledger_count"], 1)
        self.assertEqual(res_dup["block_index"], 1)

        # Invalid session_id rejected before touching pool
        fake_pg = MagicMock()
        with patch.object(postgres_db, "psycopg2", fake_pg):
            repo = postgres_db.PostgresVotingRepository("postgresql://mock/mock")
            with self.assertRaises(LedgerHashError):
                repo.verify_session_ledger(" SESS-PAD")
            fake_pg.pool.SimpleConnectionPool.return_value.getconn.assert_not_called()


TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
HAS_TEST_POSTGRES = bool(TEST_DATABASE_URL)

if HAS_TEST_POSTGRES:
    import psycopg2


@unittest.skipUnless(
    HAS_TEST_POSTGRES,
    "PostgreSQL is unavailable; set TEST_DATABASE_URL targeting test_ipd_voting to run.",
)
class TestVerifySessionLedgerPostgres(unittest.TestCase):
    def _require_test_ipd_voting(self):
        parsed_db_name = urlparse(TEST_DATABASE_URL).path.lstrip("/")
        if parsed_db_name != "test_ipd_voting":
            raise ValueError(
                f"Refusing to run against '{parsed_db_name}'; TEST_DATABASE_URL must target 'test_ipd_voting'."
            )

    def _seed_unique_session(self, num_voters=3):
        uid = uuid.uuid4().hex[:12]
        session_id = f"M6_VERIFIER_SESS_{uid}"
        candidate_id = f"M6_VERIFIER_CAND_{uid}"
        session_choice_id = str(uuid.uuid4())
        voter_ids = [f"M6_VERIFIER_VOTER_{uid}_{i}" for i in range(num_voters)]

        conn = psycopg2.connect(TEST_DATABASE_URL)
        try:
            with conn.cursor() as cur:
                cur.execute("SELECT current_database()")
                self.assertEqual(cur.fetchone()[0], "test_ipd_voting")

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
                    (candidate_id, f"M6 Verifier Cand {uid}"),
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
                    (session_id, f"M6 Verifier Test {uid}"),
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
                        (vid, f"M6 Verifier Voter {vid}", "QA", "Tester"),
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

    def test_postgres_verify_valid_and_tampered_chains(self):
        self._require_test_ipd_voting()
        fx = self._seed_unique_session(num_voters=3)
        repo = postgres_db.PostgresVotingRepository(TEST_DATABASE_URL)
        sid = fx["session_id"]
        try:
            # 0a. Nonexistent session fails with session_not_found (not valid empty election)
            missing_res = repo.verify_session_ledger(f"MISSING_{sid}")
            self.assertFalse(missing_res["valid"])
            self.assertEqual(missing_res["error_category"], "session_not_found")

            # 0b. Real empty session (0 ballots) is valid
            empty_res = repo.verify_session_ledger(sid)
            self.assertTrue(empty_res["valid"])
            self.assertEqual(empty_res["block_count"], 0)
            self.assertEqual(empty_res["ballot_count"], 0)

            for idx, vid in enumerate(fx["voter_ids"]):
                ok, tok, _ = repo.reserve_vote(sid, vid, str(uuid.uuid4()))
                self.assertTrue(ok)
                repo.finalize_vote(sid, vid, tok, f"VERIFIER-SECRET-PAYLOAD-{idx}")

            valid_res = repo.verify_session_ledger(sid)
            self.assertTrue(valid_res["valid"])
            self.assertEqual(valid_res["block_count"], 3)
            self.assertEqual(valid_res["ballot_count"], 3)
            self.assertIsNotNone(valid_res["head_block_hash"])
            self.assertIsNone(valid_res["error_category"])
            self.assertNotIn("VERIFIER-SECRET-PAYLOAD-0", json.dumps(valid_res))

            conn = psycopg2.connect(TEST_DATABASE_URL)
            try:
                with conn.cursor() as cur:
                    # 1. Tamper ballot payload -> ballot_ledger_mismatch
                    cur.execute(
                        "SELECT ballot_id, encrypted_vote_payload FROM ballots WHERE session_id = %s ORDER BY ballot_id ASC LIMIT 1",
                        (sid,),
                    )
                    bid, orig_ballot_payload = cur.fetchone()
                    cur.execute(
                        "UPDATE ballots SET encrypted_vote_payload = 'tampered-ballot' WHERE ballot_id = %s",
                        (bid,),
                    )
                    conn.commit()
                    res_b = repo.verify_session_ledger(sid)
                    self.assertFalse(res_b["valid"])
                    self.assertEqual(res_b["error_category"], "ballot_ledger_mismatch")

                    cur.execute(
                        "UPDATE ballots SET encrypted_vote_payload = %s WHERE ballot_id = %s",
                        (orig_ballot_payload, bid),
                    )
                    conn.commit()

                    # 2. Tamper audit_ledger payload -> payload_hash_mismatch at block 1
                    cur.execute(
                        "SELECT encrypted_vote_payload, prev_hash, block_hash FROM audit_ledger WHERE session_id = %s AND block_index = 1",
                        (sid,),
                    )
                    orig_p1, orig_prev1, orig_bh1 = cur.fetchone()
                    cur.execute(
                        "UPDATE audit_ledger SET encrypted_vote_payload = 'tampered-ledger' WHERE session_id = %s AND block_index = 1",
                        (sid,),
                    )
                    conn.commit()
                    res_p = repo.verify_session_ledger(sid)
                    self.assertFalse(res_p["valid"])
                    self.assertEqual(res_p["error_category"], "payload_hash_mismatch")
                    self.assertEqual(res_p["block_index"], 1)

                    cur.execute(
                        "UPDATE audit_ledger SET encrypted_vote_payload = %s WHERE session_id = %s AND block_index = 1",
                        (orig_p1, sid),
                    )
                    conn.commit()

                    # 3. Tamper prev_hash at block 2 -> prev_hash_mismatch at block 2
                    cur.execute(
                        "SELECT prev_hash, block_hash FROM audit_ledger WHERE session_id = %s AND block_index = 2",
                        (sid,),
                    )
                    orig_prev2, orig_bh2 = cur.fetchone()
                    cur.execute(
                        "UPDATE audit_ledger SET prev_hash = %s WHERE session_id = %s AND block_index = 2",
                        ("f" * 64, sid),
                    )
                    conn.commit()
                    res_prev = repo.verify_session_ledger(sid)
                    self.assertFalse(res_prev["valid"])
                    self.assertEqual(res_prev["error_category"], "prev_hash_mismatch")
                    self.assertEqual(res_prev["block_index"], 2)

                    cur.execute(
                        "UPDATE audit_ledger SET prev_hash = %s WHERE session_id = %s AND block_index = 2",
                        (orig_prev2, sid),
                    )
                    conn.commit()

                    # 4. Tamper block_hash at block 2 -> block_hash_mismatch at block 2
                    cur.execute(
                        "UPDATE audit_ledger SET block_hash = %s WHERE session_id = %s AND block_index = 2",
                        ("e" * 64, sid),
                    )
                    conn.commit()
                    res_bh = repo.verify_session_ledger(sid)
                    self.assertFalse(res_bh["valid"])
                    self.assertEqual(res_bh["error_category"], "block_hash_mismatch")
                    self.assertEqual(res_bh["block_index"], 2)

                    cur.execute(
                        "UPDATE audit_ledger SET block_hash = %s WHERE session_id = %s AND block_index = 2",
                        (orig_bh2, sid),
                    )
                    conn.commit()

                    # 5. Delete middle row (block_index 1) -> index_gap at block 1
                    cur.execute(
                        "DELETE FROM audit_ledger WHERE session_id = %s AND block_index = 1",
                        (sid,),
                    )
                    conn.commit()
                    res_gap = repo.verify_session_ledger(sid)
                    self.assertFalse(res_gap["valid"])
                    self.assertEqual(res_gap["error_category"], "index_gap")
                    self.assertEqual(res_gap["block_index"], 1)
            finally:
                conn.close()
        finally:
            if repo.pool and not repo.pool.closed:
                repo.pool.closeall()
            self._cleanup_unique_session(fx)


if __name__ == "__main__":
    unittest.main()
