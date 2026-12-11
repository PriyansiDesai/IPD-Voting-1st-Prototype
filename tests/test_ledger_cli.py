import io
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

from cli import ledger_cli
import voting.postgres_db as postgres_db


class TestLedgerCLIUnit(unittest.TestCase):
    FAKE_DSN = "postgresql://audit_user:SuperSecretDbPass!99@db.internal:5432/ipd_voting"

    def test_verify_valid_ledger_prints_sanitized_json_and_closes_pool(self):
        mock_repo = MagicMock()
        mock_repo.pool = MagicMock()
        mock_repo.pool.closed = False
        mock_repo.verify_session_ledger.return_value = {
            "valid": True,
            "session_id": "SESS-CLI-OK",
            "block_count": 4,
            "ballot_count": 4,
            "head_block_hash": "a" * 64,
            "error_category": None,
            "block_index": None,
            "error_detail": None,
            "missing_in_ledger_count": 0,
            "extra_in_ledger_count": 0,
        }

        stdout_buf = io.StringIO()
        stderr_buf = io.StringIO()
        with patch.dict(os.environ, {"DATABASE_URL": self.FAKE_DSN}, clear=False), patch.object(
            ledger_cli, "PostgresVotingRepository", return_value=mock_repo
        ) as mock_repo_cls, patch("sys.stdout", stdout_buf), patch("sys.stderr", stderr_buf):
            rc = ledger_cli.main(["verify", "SESS-CLI-OK"])

        self.assertEqual(rc, 0)
        self.assertEqual(stderr_buf.getvalue(), "")
        mock_repo_cls.assert_called_once_with(self.FAKE_DSN)
        mock_repo.verify_session_ledger.assert_called_once_with("SESS-CLI-OK")
        mock_repo.pool.closeall.assert_called_once()

        out = stdout_buf.getvalue()
        self.assertNotIn("SuperSecretDbPass!99", out)
        self.assertNotIn("audit_user", out)
        self.assertNotIn("head_block_hash", out)
        parsed = json.loads(out)
        self.assertEqual(
            parsed,
            {
                "session_id": "SESS-CLI-OK",
                "valid": True,
                "block_count": 4,
                "ballot_count": 4,
                "missing_in_ledger_count": 0,
                "extra_in_ledger_count": 0,
                "error_category": None,
                "block_index": None,
            },
        )

    def test_verify_invalid_and_nonexistent_session_return_exit_2_and_close_pool(self):
        for sample_result in [
            {
                "valid": False,
                "session_id": "SESS-TAMPERED",
                "block_count": 3,
                "ballot_count": 3,
                "head_block_hash": None,
                "error_category": "prev_hash_mismatch",
                "block_index": 2,
                "error_detail": "contains secret detail not printed",
                "missing_in_ledger_count": 0,
                "extra_in_ledger_count": 0,
            },
            {
                "valid": False,
                "session_id": "SESS-UNKNOWN",
                "block_count": 0,
                "ballot_count": 0,
                "head_block_hash": None,
                "error_category": "session_not_found",
                "block_index": None,
                "error_detail": "Session 'SESS-UNKNOWN' not found.",
                "missing_in_ledger_count": 0,
                "extra_in_ledger_count": 0,
            },
        ]:
            mock_repo = MagicMock()
            mock_repo.pool = MagicMock()
            mock_repo.pool.closed = False
            mock_repo.verify_session_ledger.return_value = sample_result

            stdout_buf = io.StringIO()
            stderr_buf = io.StringIO()
            with patch.dict(os.environ, {"DATABASE_URL": self.FAKE_DSN}, clear=False), patch.object(
                ledger_cli, "PostgresVotingRepository", return_value=mock_repo
            ), patch("sys.stdout", stdout_buf), patch("sys.stderr", stderr_buf):
                rc = ledger_cli.main(["verify", sample_result["session_id"]])

            self.assertEqual(rc, 2)
            self.assertEqual(stderr_buf.getvalue(), "")
            mock_repo.pool.closeall.assert_called_once()
            parsed = json.loads(stdout_buf.getvalue())
            self.assertFalse(parsed["valid"])
            self.assertEqual(parsed["error_category"], sample_result["error_category"])
            self.assertEqual(parsed["block_index"], sample_result["block_index"])
            self.assertNotIn("error_detail", parsed)
            self.assertNotIn("SuperSecretDbPass!99", stdout_buf.getvalue())

    def test_verify_config_and_database_errors_return_exit_1_without_leaking_credentials(self):
        # 1. Missing DATABASE_URL
        stdout_buf = io.StringIO()
        stderr_buf = io.StringIO()
        with patch.dict(os.environ, {}, clear=False), patch.object(
            ledger_cli, "PostgresVotingRepository"
        ) as mock_repo_cls, patch("sys.stdout", stdout_buf), patch("sys.stderr", stderr_buf):
            os.environ.pop("DATABASE_URL", None)
            rc = ledger_cli.main(["verify", "SESS-NO-DB"])
        self.assertEqual(rc, 1)
        self.assertEqual(stdout_buf.getvalue(), "")
        self.assertIn("DATABASE_URL", stderr_buf.getvalue())
        mock_repo_cls.assert_not_called()

        # 2. Invalid whitespace-padded session_id
        stderr_sid = io.StringIO()
        with patch.dict(os.environ, {"DATABASE_URL": self.FAKE_DSN}, clear=False), patch.object(
            ledger_cli, "PostgresVotingRepository"
        ) as mock_repo_cls, patch("sys.stderr", stderr_sid):
            rc_sid = ledger_cli.main(["verify", " SESS-BAD"])
        self.assertEqual(rc_sid, 1)
        mock_repo_cls.assert_not_called()

        # 3. DB query exception still closes pool and suppresses credential strings
        mock_repo = MagicMock()
        mock_repo.pool = MagicMock()
        mock_repo.pool.closed = False
        mock_repo.verify_session_ledger.side_effect = RuntimeError(
            f"connection failed for {self.FAKE_DSN}"
        )
        stdout_err = io.StringIO()
        stderr_err = io.StringIO()
        with patch.dict(os.environ, {"DATABASE_URL": self.FAKE_DSN}, clear=False), patch.object(
            ledger_cli, "PostgresVotingRepository", return_value=mock_repo
        ), patch("sys.stdout", stdout_err), patch("sys.stderr", stderr_err):
            rc_db = ledger_cli.main(["verify", "SESS-DB-ERR"])
        self.assertEqual(rc_db, 1)
        self.assertEqual(stdout_err.getvalue(), "")
        mock_repo.pool.closeall.assert_called_once()
        self.assertNotIn("SuperSecretDbPass!99", stderr_err.getvalue())
        self.assertNotIn("audit_user", stderr_err.getvalue())
        self.assertIn("RuntimeError", stderr_err.getvalue())


TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
HAS_TEST_POSTGRES = bool(TEST_DATABASE_URL)

if HAS_TEST_POSTGRES:
    import psycopg2


@unittest.skipUnless(
    HAS_TEST_POSTGRES,
    "PostgreSQL is unavailable; set TEST_DATABASE_URL targeting test_ipd_voting to run.",
)
class TestLedgerCLIPostgres(unittest.TestCase):
    def _require_test_ipd_voting(self):
        parsed_db_name = urlparse(TEST_DATABASE_URL).path.lstrip("/")
        if parsed_db_name != "test_ipd_voting":
            raise ValueError(
                f"Refusing to run against '{parsed_db_name}'; TEST_DATABASE_URL must target 'test_ipd_voting'."
            )

    def _seed_unique_session(self, num_voters=2):
        uid = uuid.uuid4().hex[:12]
        session_id = f"M6_CLI_SESS_{uid}"
        candidate_id = f"M6_CLI_CAND_{uid}"
        session_choice_id = str(uuid.uuid4())
        voter_ids = [f"M6_CLI_VOTER_{uid}_{i}" for i in range(num_voters)]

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
                    (candidate_id, f"M6 CLI Cand {uid}"),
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
                    (session_id, f"M6 CLI Test {uid}"),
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
                        (vid, f"M6 CLI Voter {vid}", "QA", "Tester"),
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

    def test_cli_verify_nonexistent_empty_valid_and_tampered_session_on_test_ipd_voting(self):
        self._require_test_ipd_voting()
        fx = self._seed_unique_session(num_voters=2)
        sid = fx["session_id"]
        repo = postgres_db.PostgresVotingRepository(TEST_DATABASE_URL)
        try:
            with patch.dict(os.environ, {"DATABASE_URL": TEST_DATABASE_URL}, clear=False):
                # 1. Nonexistent session exits 2 with session_not_found
                out_missing = io.StringIO()
                with patch("sys.stdout", out_missing):
                    rc_missing = ledger_cli.main(["verify", f"NONEXISTENT_{sid}"])
                self.assertEqual(rc_missing, 2)
                self.assertEqual(json.loads(out_missing.getvalue())["error_category"], "session_not_found")

                # 2. Real empty session exits 0
                out_empty = io.StringIO()
                with patch("sys.stdout", out_empty):
                    rc_empty = ledger_cli.main(["verify", sid])
                self.assertEqual(rc_empty, 0)
                self.assertEqual(json.loads(out_empty.getvalue())["block_count"], 0)

                # 3. Cast 2 votes and verify valid chain exits 0
                for idx, vid in enumerate(fx["voter_ids"]):
                    ok, tok, _ = repo.reserve_vote(sid, vid, str(uuid.uuid4()))
                    self.assertTrue(ok)
                    repo.finalize_vote(sid, vid, tok, f"CLI-SECRET-PAYLOAD-{idx}")

                out_valid = io.StringIO()
                with patch("sys.stdout", out_valid):
                    rc_valid = ledger_cli.main(["verify", sid])
                self.assertEqual(rc_valid, 0)
                res_valid = json.loads(out_valid.getvalue())
                self.assertTrue(res_valid["valid"])
                self.assertEqual(res_valid["block_count"], 2)
                self.assertEqual(res_valid["ballot_count"], 2)
                self.assertNotIn("CLI-SECRET-PAYLOAD", out_valid.getvalue())

                # 4. Tamper payload in audit_ledger -> exits 2 with payload_hash_mismatch at block 1
                conn = psycopg2.connect(TEST_DATABASE_URL)
                try:
                    with conn.cursor() as cur:
                        cur.execute(
                            "UPDATE audit_ledger SET encrypted_vote_payload = 'tampered' WHERE session_id = %s AND block_index = 1",
                            (sid,),
                        )
                    conn.commit()
                finally:
                    conn.close()

                out_tampered = io.StringIO()
                with patch("sys.stdout", out_tampered):
                    rc_tampered = ledger_cli.main(["verify", sid])
                self.assertEqual(rc_tampered, 2)
                res_tampered = json.loads(out_tampered.getvalue())
                self.assertFalse(res_tampered["valid"])
                self.assertEqual(res_tampered["error_category"], "payload_hash_mismatch")
                self.assertEqual(res_tampered["block_index"], 1)
        finally:
            if repo.pool and not repo.pool.closed:
                repo.pool.closeall()
            self._cleanup_unique_session(fx)


if __name__ == "__main__":
    unittest.main()
