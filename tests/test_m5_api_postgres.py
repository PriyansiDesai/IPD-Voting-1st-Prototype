"""
test_m5_api_postgres.py
Standalone M5 FastAPI + PostgreSQL integration test for `mlkem_aes256gcm` mode.

Safety & Isolation Guarantees:
- Does NOT use or inherit from `TestVotingAPI` (no table drops or truncations).
- Does NOT run DROP, TRUNCATE, broad DELETE, or schema-recreating migrations.
- Targets only the existing `test_ipd_voting` database and verifies `SELECT current_database()`
  equals `'test_ipd_voting'` before any write.
- Inserts uniquely identified test-only rows and deletes only those exact rows in `finally`
  in foreign-key-safe order.
- Uses a synthetic principal dependency override solely for test execution (does NOT exercise OIDC).
"""

import json
import os
from pathlib import Path
import tempfile
import unittest
from urllib.parse import urlparse
import uuid

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519
from fastapi.testclient import TestClient

from voting.pqc_mlkem import (
    CRYPTO_MODE_MLKEM_AES256GCM,
    ENVELOPE_VERSION,
    create_signed_public_key_bundle,
    generate_election_keypair,
    parse_mlkem_envelope,
)


TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
HAS_TEST_POSTGRES = bool(TEST_DATABASE_URL)

if HAS_TEST_POSTGRES:
    import psycopg2


@unittest.skipUnless(
    HAS_TEST_POSTGRES,
    "PostgreSQL is unavailable; set TEST_DATABASE_URL targeting test_ipd_voting to run.",
)
class TestM5ApiPostgresIntegration(unittest.TestCase):
    def test_real_post_vote_mlkem_mode_against_test_ipd_voting(self):
        parsed_db_name = urlparse(TEST_DATABASE_URL).path.lstrip("/")
        if parsed_db_name != "test_ipd_voting":
            raise ValueError(
                f"Refusing to run against '{parsed_db_name}'; TEST_DATABASE_URL must target 'test_ipd_voting'."
            )

        uid = uuid.uuid4().hex[:12]
        session_id = f"M5_API_TEST_SESS_{uid}"
        voter_id = f"M5_API_TEST_VOTER_{uid}"
        candidate_id = f"M5_API_TEST_CAND_{uid}"
        session_choice_id = str(uuid.uuid4())
        issuer = f"https://synthetic-test.local/{uid}"
        subject = f"synthetic-sub-{uid}"
        idempotency_key = str(uuid.uuid4())

        verified_target_db = False
        inserted_rows = False
        env_keys = (
            "DATABASE_URL",
            "VOTING_CRYPTO_MODE",
            "MLKEM_SESSION_REGISTRY_PATH",
            "MLKEM_AUTHORITY_VERIFY_KEY_PATH",
        )
        original_env = {k: os.environ.get(k) for k in env_keys}
        api_mod = None
        original_engine = None
        original_overrides = None
        mlkem_engine = None
        tmpdir = None

        try:
            # Verify connected database is strictly test_ipd_voting BEFORE any write
            conn = psycopg2.connect(TEST_DATABASE_URL)
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT current_database()")
                    connected_db = cur.fetchone()[0]
                    self.assertEqual(
                        connected_db,
                        "test_ipd_voting",
                        f"Connected to '{connected_db}' instead of 'test_ipd_voting'.",
                    )
                    verified_target_db = True

                    # Seed uniquely identified test-only rows in existing schema
                    cur.execute(
                        "INSERT INTO voters (voter_id, name, department, role) VALUES (%s, %s, %s, %s)",
                        (voter_id, f"M5 Test Voter {uid}", "QA", "Tester"),
                    )
                    cur.execute(
                        "INSERT INTO candidates (candidate_id, candidate_name) VALUES (%s, %s)",
                        (candidate_id, f"M5 Test Candidate {uid}"),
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
                        (session_id, f"M5 API Integration Session {uid}"),
                    )
                    cur.execute(
                        "INSERT INTO session_voters (session_id, voter_id) VALUES (%s, %s)",
                        (session_id, voter_id),
                    )
                    cur.execute(
                        """
                        INSERT INTO session_choices
                            (session_choice_id, session_id, session_type, candidate_id)
                        VALUES (%s, %s, 'candidate_election', %s)
                        """,
                        (session_choice_id, session_id, candidate_id),
                    )
                    cur.execute(
                        "INSERT INTO voter_identities (issuer, subject, voter_id) VALUES (%s, %s, %s)",
                        (issuer, subject, voter_id),
                    )
                    cur.execute(
                        "UPDATE voting_sessions SET status = 'ACTIVE' WHERE session_id = %s",
                        (session_id,),
                    )
                conn.commit()
                inserted_rows = True
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

            # Create ephemeral ML-KEM-768 keypair (private key kept in memory only) and signed session bundle
            sk, _, fp = generate_election_keypair("ML-KEM-768")
            authority_sk = ed25519.Ed25519PrivateKey.generate()
            bundle_json = create_signed_public_key_bundle(
                sk.public_key(),
                authority_sk,
                kem_alg="ML-KEM-768",
                session_id=session_id,
            )
            verify_pem = authority_sk.public_key().public_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PublicFormat.SubjectPublicKeyInfo,
            )

            tmpdir = tempfile.TemporaryDirectory()
            tmp = Path(tmpdir.name)
            verify_path = tmp / "authority_pub.pem"
            bundle_path = tmp / f"{session_id}.bundle.json"
            registry_path = tmp / "mlkem_session_registry.json"

            verify_path.write_bytes(verify_pem)
            bundle_path.write_text(bundle_json, encoding="utf-8")
            registry_path.write_text(
                json.dumps({session_id: str(bundle_path)}),
                encoding="utf-8",
            )

            # Configure DB + ML-KEM registry env vars BEFORE importing api
            os.environ["DATABASE_URL"] = TEST_DATABASE_URL
            os.environ["VOTING_CRYPTO_MODE"] = CRYPTO_MODE_MLKEM_AES256GCM
            os.environ["MLKEM_SESSION_REGISTRY_PATH"] = str(registry_path)
            os.environ["MLKEM_AUTHORITY_VERIFY_KEY_PATH"] = str(verify_path)

            import apps.api as api_mod

            original_engine = api_mod.engine
            original_overrides = dict(api_mod.app.dependency_overrides)

            mlkem_engine = api_mod.create_default_engine()
            self.assertEqual(mlkem_engine.crypto_mode, CRYPTO_MODE_MLKEM_AES256GCM)
            self.assertTrue(mlkem_engine.mlkem_require_session_key)
            self.assertIsNone(mlkem_engine.mlkem_public_key)
            self.assertIsNotNone(mlkem_engine.mlkem_public_key_provider)
            api_mod.engine = mlkem_engine

            # Synthetic principal override solely for this integration test (does NOT exercise OIDC)
            def synthetic_principal():
                return api_mod.Principal(issuer=issuer, subject=subject)

            api_mod.app.dependency_overrides[api_mod.get_current_principal] = synthetic_principal

            client = TestClient(api_mod.app)
            resp = client.post(
                "/vote",
                json={"session_id": session_id, "candidate_id": candidate_id},
                headers={"Idempotency-Key": idempotency_key},
            )
            self.assertEqual(resp.status_code, 200, resp.text)
            body = resp.json()
            self.assertEqual(body["status"], "success")
            self.assertEqual(body["crypto_mode"], CRYPTO_MODE_MLKEM_AES256GCM)
            self.assertTrue(body.get("receipt"))

            # Verify PostgreSQL stored committed participation and versioned M5 envelope
            verify_conn = psycopg2.connect(TEST_DATABASE_URL)
            try:
                with verify_conn.cursor() as cur:
                    cur.execute(
                        "SELECT status, receipt_id FROM voter_participation WHERE session_id = %s AND voter_id = %s",
                        (session_id, voter_id),
                    )
                    part = cur.fetchone()
                    self.assertIsNotNone(part)
                    self.assertEqual(part[0], "COMMITTED")
                    self.assertEqual(str(part[1]), str(body["receipt"]))

                    cur.execute(
                        "SELECT encrypted_vote_payload FROM ballots WHERE session_id = %s",
                        (session_id,),
                    )
                    ballot_rows = cur.fetchall()
                    self.assertEqual(len(ballot_rows), 1)
                    ballot_payload = ballot_rows[0][0]
                    self.assertNotIn(candidate_id, ballot_payload)

                    parsed_ballot = parse_mlkem_envelope(ballot_payload)
                    self.assertEqual(parsed_ballot["version"], ENVELOPE_VERSION)
                    self.assertEqual(parsed_ballot["mode"], CRYPTO_MODE_MLKEM_AES256GCM)
                    self.assertEqual(parsed_ballot["kem_alg"], "ML-KEM-768")
                    self.assertEqual(parsed_ballot["key_id"], fp)

                    cur.execute(
                        "SELECT encrypted_vote_payload FROM audit_ledger WHERE session_id = %s",
                        (session_id,),
                    )
                    ledger_rows = cur.fetchall()
                    self.assertEqual(len(ledger_rows), 1)
                    self.assertEqual(ledger_rows[0][0], ballot_payload)
            finally:
                verify_conn.close()

            # Authorized tallying with external test private key recovers the expected choice
            tally = mlkem_engine.tally_mlkem_session(
                session_id,
                private_key=sk,
                require_completed=False,
            )
            self.assertEqual(tally["crypto_mode"], CRYPTO_MODE_MLKEM_AES256GCM)
            self.assertEqual(tally["total_ballots"], 1)
            self.assertEqual(tally["counts"], {candidate_id: 1})

        finally:
            # Restore FastAPI app state and all modified env vars even if setup fails partway through
            if api_mod is not None:
                if original_overrides is not None:
                    api_mod.app.dependency_overrides = original_overrides
                api_mod.engine = original_engine
            for key, orig_val in original_env.items():
                if orig_val is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = orig_val

            if mlkem_engine is not None and getattr(mlkem_engine, "repo", None) is not None:
                pool = getattr(mlkem_engine.repo, "pool", None)
                if pool is not None and not pool.closed:
                    pool.closeall()

            if tmpdir is not None:
                tmpdir.cleanup()

            # Remove ONLY rows created by this test in foreign-key-safe order
            if verified_target_db and inserted_rows:
                cleanup_conn = psycopg2.connect(TEST_DATABASE_URL)
                try:
                    with cleanup_conn.cursor() as cur:
                        cur.execute("SELECT current_database()")
                        if cur.fetchone()[0] != "test_ipd_voting":
                            raise RuntimeError("Cleanup aborted: connected database is not test_ipd_voting.")
                        cur.execute("DELETE FROM audit_ledger WHERE session_id = %s", (session_id,))
                        cur.execute("DELETE FROM ballots WHERE session_id = %s", (session_id,))
                        cur.execute(
                            "DELETE FROM voter_participation WHERE session_id = %s AND voter_id = %s",
                            (session_id, voter_id),
                        )
                        cur.execute("DELETE FROM security_audit_log WHERE session_id = %s", (session_id,))
                        cur.execute(
                            "DELETE FROM voter_identities WHERE issuer = %s AND subject = %s AND voter_id = %s",
                            (issuer, subject, voter_id),
                        )
                        cur.execute(
                            "DELETE FROM session_voters WHERE session_id = %s AND voter_id = %s",
                            (session_id, voter_id),
                        )
                        # Revert session to DRAFT so 006_freeze_session_choices trigger permits deleting test choice
                        cur.execute(
                            "UPDATE voting_sessions SET status = 'DRAFT' WHERE session_id = %s",
                            (session_id,),
                        )
                        cur.execute(
                            "DELETE FROM session_choices WHERE session_choice_id = %s AND session_id = %s",
                            (session_choice_id, session_id),
                        )
                        cur.execute("DELETE FROM voting_sessions WHERE session_id = %s", (session_id,))
                        cur.execute("DELETE FROM candidates WHERE candidate_id = %s", (candidate_id,))
                        cur.execute("DELETE FROM voters WHERE voter_id = %s", (voter_id,))
                    cleanup_conn.commit()
                except Exception:
                    cleanup_conn.rollback()
                    raise
                finally:
                    cleanup_conn.close()


if __name__ == "__main__":
    unittest.main()
