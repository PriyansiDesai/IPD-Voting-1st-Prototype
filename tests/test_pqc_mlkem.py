import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519, mldsa

from voting.core.vol3_pqc import encrypt_vote as fernet_encrypt_vote
from voting.pqc_mlkem import (
    CRYPTO_MODE_BB84_FERNET,
    CRYPTO_MODE_MLKEM_AES256GCM,
    ENVELOPE_VERSION,
    AuthenticatedElectionPublicKey,
    PQCSecurityError,
    authenticate_public_key_bytes,
    create_signed_public_key_bundle,
    decrypt_ballot_mlkem,
    derive_aes256gcm_key,
    encrypt_ballot_mlkem,
    generate_election_keypair,
    load_authenticated_public_key_from_bundle,
    load_authenticated_public_key_from_file,
    load_tally_private_key,
    parse_mlkem_envelope,
    save_tally_private_key_pem,
)
from voting.voting_engine import (
    InactiveSessionError,
    MLKEMSecurityError,
    VotingEngine,
    VotingError,
)


class TestMLKEMPQCCore(unittest.TestCase):
    def test_mlkem768_and_1024_roundtrip_and_envelope_structure(self):
        for alg, expected_ek_len, expected_ct_len in [
            ("ML-KEM-768", 1184, 1088),
            ("ML-KEM-1024", 1568, 1568),
        ]:
            sk, raw_ek, fp = generate_election_keypair(alg)
            self.assertEqual(len(raw_ek), expected_ek_len)
            auth_pk = authenticate_public_key_bytes(raw_ek, fp, kem_alg=alg, session_id="SESS-004")

            envelope_str = encrypt_ballot_mlkem("01", auth_pk, session_id="SESS-004")
            self.assertNotIn("01", json.loads(envelope_str)["ciphertext"])
            parsed = parse_mlkem_envelope(envelope_str)
            self.assertEqual(parsed["version"], ENVELOPE_VERSION)
            self.assertEqual(parsed["mode"], CRYPTO_MODE_MLKEM_AES256GCM)
            self.assertEqual(parsed["kem_alg"], alg)
            self.assertEqual(parsed["kdf"], "HKDF-SHA256")
            self.assertEqual(parsed["aead"], "AES-256-GCM")
            self.assertEqual(len(parsed["kem_ciphertext"]), expected_ct_len)
            self.assertEqual(len(parsed["nonce"]), 12)

            recovered = decrypt_ballot_mlkem(envelope_str, sk, session_id="SESS-004")
            self.assertEqual(recovered, "01")

    def test_fips203_public_key_length_and_modulus_validation(self):
        _, raw_ek, _ = generate_election_keypair("ML-KEM-768")

        # Wrong byte length rejected
        short_fp = "0" * 64
        with self.assertRaises(PQCSecurityError):
            authenticate_public_key_bytes(raw_ek[:-1], short_fp, kem_alg="ML-KEM-768")

        # Coefficient >= q (3329 = 0xD01) in ByteDecode_12 rejected
        bad_ek = bytearray(raw_ek)
        bad_ek[0] = 0x01
        bad_ek[1] = (bad_ek[1] & 0xF0) | 0x0D
        import hashlib
        bad_fp = hashlib.sha256(bytes(bad_ek)).hexdigest()
        with self.assertRaises(PQCSecurityError):
            authenticate_public_key_bytes(bytes(bad_ek), bad_fp, kem_alg="ML-KEM-768")

    def test_public_key_authentication_bundle_and_fingerprint(self):
        sk, raw_ek, fp = generate_election_keypair("ML-KEM-768")
        pk = sk.public_key()

        # Wrong fingerprint rejected
        with self.assertRaises(PQCSecurityError):
            authenticate_public_key_bytes(raw_ek, "f" * 64, kem_alg="ML-KEM-768")

        # Signed bundle with Ed25519 and ML-DSA-65
        for auth_sk in [
            ed25519.Ed25519PrivateKey.generate(),
            mldsa.MLDSA65PrivateKey.generate(),
        ]:
            bundle = create_signed_public_key_bundle(
                pk, auth_sk, kem_alg="ML-KEM-768", session_id="SESS-004"
            )
            loaded = load_authenticated_public_key_from_bundle(
                bundle,
                authority_verify_key=auth_sk.public_key(),
                expected_session_id="SESS-004",
            )
            self.assertEqual(loaded.key_id, fp)

            # Wrong authority key fails
            wrong_verify = (
                ed25519.Ed25519PrivateKey.generate().public_key()
                if isinstance(auth_sk, ed25519.Ed25519PrivateKey)
                else mldsa.MLDSA65PrivateKey.generate().public_key()
            )
            with self.assertRaises(PQCSecurityError):
                load_authenticated_public_key_from_bundle(bundle, authority_verify_key=wrong_verify)

            # Wrong session fails
            with self.assertRaises(PQCSecurityError):
                load_authenticated_public_key_from_bundle(
                    bundle, authority_verify_key=auth_sk.public_key(), expected_session_id="SESS-OTHER"
                )

            # Tampered bundle payload fails
            tampered = json.loads(bundle)
            tampered["payload"]["session_id"] = "SESS-OTHER"
            with self.assertRaises(PQCSecurityError):
                load_authenticated_public_key_from_bundle(
                    tampered, authority_verify_key=auth_sk.public_key()
                )

    def test_unauthenticated_and_forged_key_rejected(self):
        sk, raw_ek, fp = generate_election_keypair("ML-KEM-768")
        pk = sk.public_key()

        # Raw public key rejected
        with self.assertRaises(PQCSecurityError):
            encrypt_ballot_mlkem("10", pk, session_id="SESS-004")  # type: ignore[arg-type]

        # Direct constructor call closed
        with self.assertRaises(PQCSecurityError):
            AuthenticatedElectionPublicKey(
                key_id=fp,
                kem_alg="ML-KEM-768",
                public_key=pk,
                fingerprint_sha256=fp,
                auth_method="pinned_sha256",
            )

        # Bypassing __init__ via object.__new__ + object.__setattr__ rejected at encryption boundary
        forged = object.__new__(AuthenticatedElectionPublicKey)
        object.__setattr__(forged, "key_id", fp)
        object.__setattr__(forged, "kem_alg", "ML-KEM-768")
        object.__setattr__(forged, "public_key", pk)
        object.__setattr__(forged, "fingerprint_sha256", fp)
        object.__setattr__(forged, "auth_method", "pinned_sha256")
        object.__setattr__(forged, "session_id", None)
        object.__setattr__(forged, "_auth_token", None)
        object.__setattr__(forged, "_trust_proof", b"")
        object.__setattr__(forged, "_pinned_fingerprint_sha256", fp)
        object.__setattr__(forged, "_bundle_canonical", None)
        object.__setattr__(forged, "_bundle_signature", None)
        object.__setattr__(forged, "_authority_verify_key", None)
        with self.assertRaises(PQCSecurityError):
            encrypt_ballot_mlkem("10", forged, session_id="SESS-004")

        with tempfile.TemporaryDirectory() as tmpdir:
            key_path = Path(tmpdir) / "ek.bin"
            key_path.write_bytes(raw_ek)
            with self.assertRaises(PQCSecurityError):
                load_authenticated_public_key_from_file(key_path)

    def test_session_binding_enforcement_and_valid_pinned_signed_keys(self):
        sk, raw_ek, fp = generate_election_keypair("ML-KEM-768")
        pk = sk.public_key()
        authority_sk = ed25519.Ed25519PrivateKey.generate()
        authority_pk = authority_sk.public_key()

        # 1. Valid pinned key (election-wide and session-bound) works
        pinned_global = authenticate_public_key_bytes(raw_ek, fp, kem_alg="ML-KEM-768")
        pinned_sess = authenticate_public_key_bytes(
            raw_ek, fp, kem_alg="ML-KEM-768", session_id="SESS-004", require_session_binding=True
        )
        env_global = encrypt_ballot_mlkem("01", pinned_global, session_id="SESS-004")
        env_sess = encrypt_ballot_mlkem(
            "10", pinned_sess, session_id="SESS-004", require_session_binding=True
        )
        self.assertEqual(decrypt_ballot_mlkem(env_global, sk, session_id="SESS-004"), "01")
        self.assertEqual(decrypt_ballot_mlkem(env_sess, sk, session_id="SESS-004"), "10")

        # 2. Valid signed bundle (election-wide and session-bound) works
        unscoped_bundle = create_signed_public_key_bundle(pk, authority_sk, kem_alg="ML-KEM-768")
        scoped_bundle = create_signed_public_key_bundle(
            pk, authority_sk, kem_alg="ML-KEM-768", session_id="SESS-004"
        )
        signed_global = load_authenticated_public_key_from_bundle(unscoped_bundle, authority_pk)
        signed_sess = load_authenticated_public_key_from_bundle(
            scoped_bundle, authority_pk, expected_session_id="SESS-004", require_session_binding=True
        )
        self.assertEqual(
            decrypt_ballot_mlkem(
                encrypt_ballot_mlkem("11", signed_global, session_id="SESS-004"), sk, session_id="SESS-004"
            ),
            "11",
        )
        self.assertEqual(
            decrypt_ballot_mlkem(
                encrypt_ballot_mlkem("00", signed_sess, session_id="SESS-004", require_session_binding=True),
                sk,
                session_id="SESS-004",
            ),
            "00",
        )

        # 3. Unscoped bundle rejected when session binding or expected_session_id is required
        with self.assertRaises(PQCSecurityError):
            load_authenticated_public_key_from_bundle(
                unscoped_bundle, authority_pk, require_session_binding=True
            )
        with self.assertRaises(PQCSecurityError):
            load_authenticated_public_key_from_bundle(
                unscoped_bundle, authority_pk, expected_session_id="SESS-004"
            )

        # 4. Unscoped pinned/signed keys rejected when encryption requires session binding
        with self.assertRaises(PQCSecurityError):
            encrypt_ballot_mlkem("01", pinned_global, session_id="SESS-004", require_session_binding=True)
        with self.assertRaises(PQCSecurityError):
            encrypt_ballot_mlkem("01", signed_global, session_id="SESS-004", require_session_binding=True)

        # 5. Session-scoped key rejected for mismatched or omitted session_id
        with self.assertRaises(PQCSecurityError):
            encrypt_ballot_mlkem("01", pinned_sess, session_id="SESS-OTHER")
        with self.assertRaises(PQCSecurityError):
            encrypt_ballot_mlkem("01", signed_sess, session_id=None)

        # 6. Tampering with signed bundle verification evidence on key instance fails at encryption boundary
        tampered_auth_pk = object.__new__(AuthenticatedElectionPublicKey)
        for attr in (
            "key_id",
            "kem_alg",
            "public_key",
            "fingerprint_sha256",
            "auth_method",
            "session_id",
            "_auth_token",
            "_trust_proof",
            "_pinned_fingerprint_sha256",
            "_bundle_canonical",
            "_bundle_signature",
        ):
            object.__setattr__(tampered_auth_pk, attr, getattr(signed_sess, attr))
        object.__setattr__(
            tampered_auth_pk,
            "_authority_verify_key",
            ed25519.Ed25519PrivateKey.generate().public_key(),
        )
        with self.assertRaises(PQCSecurityError):
            encrypt_ballot_mlkem("01", tampered_auth_pk, session_id="SESS-004")

    def test_tampering_wrong_key_cross_session_and_legacy_rejection(self):
        sk1, raw_ek1, fp1 = generate_election_keypair("ML-KEM-768")
        sk2, _, _ = generate_election_keypair("ML-KEM-768")
        auth_pk1 = authenticate_public_key_bytes(raw_ek1, fp1, kem_alg="ML-KEM-768")

        envelope_str = encrypt_ballot_mlkem("11", auth_pk1, session_id="SESS-A")

        # Cross-session transplantation rejected by AAD
        with self.assertRaises(PQCSecurityError):
            decrypt_ballot_mlkem(envelope_str, sk1, session_id="SESS-B")

        # Wrong private key rejected
        with self.assertRaises(PQCSecurityError):
            decrypt_ballot_mlkem(envelope_str, sk2, session_id="SESS-A")

        # Tampered KEM ciphertext triggers implicit rejection -> AES-GCM InvalidTag
        env = json.loads(envelope_str)
        import base64
        kem_ct = bytearray(base64.b64decode(env["kem_ciphertext"]))
        kem_ct[0] ^= 0x01
        env["kem_ciphertext"] = base64.b64encode(bytes(kem_ct)).decode("ascii")
        with self.assertRaises(PQCSecurityError):
            decrypt_ballot_mlkem(env, sk1, session_id="SESS-A")

        # Tampered AES-GCM ciphertext rejected
        env2 = json.loads(envelope_str)
        ct = bytearray(base64.b64decode(env2["ciphertext"]))
        ct[-1] ^= 0x01
        env2["ciphertext"] = base64.b64encode(bytes(ct)).decode("ascii")
        with self.assertRaises(PQCSecurityError):
            decrypt_ballot_mlkem(env2, sk1, session_id="SESS-A")

        # Tampered version rejected
        env3 = json.loads(envelope_str)
        env3["version"] = "unknown-v0"
        with self.assertRaises(PQCSecurityError):
            decrypt_ballot_mlkem(env3, sk1, session_id="SESS-A")

        # Legacy Fernet payload explicitly rejected (no silent fallback)
        fernet_hex = fernet_encrypt_vote("11", [1, 0] * 128).hex()
        with self.assertRaises(PQCSecurityError):
            decrypt_ballot_mlkem(fernet_hex, sk1, session_id="SESS-A")

    def test_private_key_external_pem_and_seed_loading(self):
        sk, _, _ = generate_election_keypair("ML-KEM-768")
        seed = sk.private_bytes_raw()
        self.assertEqual(len(seed), 64)
        sk_from_seed = load_tally_private_key(seed, kem_alg="ML-KEM-768")
        self.assertEqual(sk_from_seed.private_bytes_raw(), seed)

        with tempfile.TemporaryDirectory() as tmpdir:
            pem_path = Path(tmpdir) / "tally_sk.pem"
            save_tally_private_key_pem(sk, pem_path, password=b"test-passphrase")
            loaded = load_tally_private_key(pem_path, password=b"test-passphrase")
            self.assertEqual(loaded.private_bytes_raw(), seed)

    def test_hkdf_aes256_key_length_and_domain_separation(self):
        secret = os.urandom(32)
        k1 = derive_aes256gcm_key(secret, "ML-KEM-768", "a" * 64)
        k2 = derive_aes256gcm_key(secret, "ML-KEM-768", "b" * 64)
        k3 = derive_aes256gcm_key(secret, "ML-KEM-1024", "a" * 64)
        self.assertEqual(len(k1), 32)
        self.assertNotEqual(k1, k2)
        self.assertNotEqual(k1, k3)


class TestVotingEngineMLKEMMode(unittest.TestCase):
    def setUp(self):
        self.sk, raw_ek, fp = generate_election_keypair("ML-KEM-768")
        self.auth_pk = authenticate_public_key_bytes(raw_ek, fp, kem_alg="ML-KEM-768")

    def test_mlkem_mode_does_not_invoke_bb84_or_store_private_key(self):
        engine = VotingEngine(
            use_postgres=False,
            crypto_mode=CRYPTO_MODE_MLKEM_AES256GCM,
            mlkem_public_key=self.auth_pk,
        )
        engine.set_session_status("SESS-004", "ACTIVE")

        with patch("voting.voting_engine.run_secure_bb84") as mock_bb84, patch(
            "voting.voting_engine.encrypt_vote"
        ) as mock_fernet:
            res = engine.cast_vote("SESS-004", "V001", candidate_id="C002")
            res2 = engine.cast_vote("SESS-004", "V002", candidate_id="C001")
            res3 = engine.cast_vote("SESS-004", "V003", candidate_id="C002")

        mock_bb84.assert_not_called()
        mock_fernet.assert_not_called()
        self.assertEqual(res["crypto_mode"], CRYPTO_MODE_MLKEM_AES256GCM)
        self.assertEqual(engine._prototype_keystore, {})

        # Stored envelope is versioned JSON, not plaintext
        chain = engine.get_session_chain("SESS-004")
        env = json.loads(chain.chain[1].vote_data["encrypted_vote"])
        self.assertEqual(env["version"], ENVELOPE_VERSION)

        # Verification without private key fails closed
        with self.assertRaises(MLKEMSecurityError):
            engine.verify_vote_on_blockchain("SESS-004", res["vote_id"], expected_choice="C002")

        # Verification with external private key succeeds
        ver = engine.verify_vote_on_blockchain(
            "SESS-004",
            res["vote_id"],
            expected_choice="C002",
            mlkem_private_key=self.sk,
        )
        self.assertTrue(ver["verified"])
        self.assertEqual(ver["decrypted_choice"], "C002")

        # Authorized tallying decrypts and counts all ballots
        tally = engine.tally_mlkem_session("SESS-004", private_key=self.sk)
        self.assertEqual(tally["total_ballots"], 3)
        self.assertEqual(tally["counts"]["C002"], 2)
        self.assertEqual(tally["counts"]["C001"], 1)
        self.assertEqual(res2["crypto_mode"], CRYPTO_MODE_MLKEM_AES256GCM)
        self.assertEqual(res3["crypto_mode"], CRYPTO_MODE_MLKEM_AES256GCM)

    def test_no_silent_fallback_when_mlkem_key_missing_or_invalid(self):
        # Unauthenticated public key rejected at init
        with self.assertRaises(MLKEMSecurityError):
            VotingEngine(
                use_postgres=False,
                crypto_mode=CRYPTO_MODE_MLKEM_AES256GCM,
                mlkem_public_key=self.sk.public_key(),  # type: ignore[arg-type]
            )

        # Unknown crypto_mode rejected
        with self.assertRaises(VotingError):
            VotingEngine(use_postgres=False, crypto_mode="hybrid_adhoc")

        # Unscoped key rejected when engine requires session-bound key
        engine_strict = VotingEngine(
            use_postgres=False,
            crypto_mode=CRYPTO_MODE_MLKEM_AES256GCM,
            mlkem_public_key=self.auth_pk,
            mlkem_require_session_key=False,
        )
        engine_strict.mlkem_require_session_key = True
        engine_strict.set_session_status("SESS-004", "ACTIVE")
        with self.assertRaises(MLKEMSecurityError):
            engine_strict.cast_vote("SESS-004", "V001", candidate_id="C002")
        self.assertNotIn(("SESS-004", "V001"), engine_strict._reserved_voters)

        with self.assertRaises(MLKEMSecurityError):
            VotingEngine(
                use_postgres=False,
                crypto_mode=CRYPTO_MODE_MLKEM_AES256GCM,
                mlkem_public_key=self.auth_pk,
                mlkem_require_session_key=True,
            )

        # Wrongly scoped session key rejected at cast_vote and releases reservation
        _, raw_ek_other, fp_other = generate_election_keypair("ML-KEM-768")
        wrong_sess_pk = authenticate_public_key_bytes(
            raw_ek_other, fp_other, kem_alg="ML-KEM-768", session_id="SESS-OTHER"
        )
        engine_wrong_sess = VotingEngine(
            use_postgres=False,
            crypto_mode=CRYPTO_MODE_MLKEM_AES256GCM,
            mlkem_public_key=wrong_sess_pk,
            mlkem_require_session_key=True,
        )
        engine_wrong_sess.set_session_status("SESS-004", "ACTIVE")
        with self.assertRaises(MLKEMSecurityError):
            engine_wrong_sess.cast_vote("SESS-004", "V001", candidate_id="C002")
        self.assertNotIn(("SESS-004", "V001"), engine_wrong_sess._reserved_voters)

        # Missing public key at cast_vote fails closed and releases reservation (never falls back to BB84)
        engine = VotingEngine(use_postgres=False, crypto_mode=CRYPTO_MODE_MLKEM_AES256GCM)
        engine.set_session_status("SESS-004", "ACTIVE")
        with patch("voting.voting_engine.run_secure_bb84") as mock_bb84:
            with self.assertRaises(MLKEMSecurityError):
                engine.cast_vote("SESS-004", "V001", candidate_id="C002")
        mock_bb84.assert_not_called()
        self.assertNotIn(("SESS-004", "V001"), engine._reserved_voters)
        self.assertEqual(len(engine.get_session_chain("SESS-004").chain), 1)

    def test_postgres_mlkem_cast_and_authorized_tally(self):
        stored_ballots = []

        class FakeRepo:
            def validate_choice(self, session_id, choice):
                return True

            def reserve_vote(self, session_id, voter_id, idempotency_key):
                return True, "11111111-1111-1111-1111-111111111111", None

            def get_session_choices(self, session_id):
                return ["C001", "C002", "C003"]

            def finalize_vote(self, session_id, voter_id, reservation_token, encrypted_payload):
                stored_ballots.append(
                    {"ballot_id": len(stored_ballots) + 1, "encrypted_vote_payload": encrypted_payload}
                )
                return f"receipt-{len(stored_ballots)}"

            def get_session_details(self, session_id):
                return {"session_id": session_id, "status": "COMPLETED"}

            def get_session_ballots(self, session_id):
                return list(stored_ballots)

        with patch.dict(os.environ, {"DATABASE_URL": "postgresql://mock:mock@localhost/mock"}):
            with patch("voting.postgres_db.PostgresVotingRepository"):
                engine = VotingEngine(
                    use_postgres=True,
                    crypto_mode=CRYPTO_MODE_MLKEM_AES256GCM,
                    mlkem_public_key=self.auth_pk,
                )
        engine.repo = FakeRepo()

        with patch("voting.voting_engine.run_secure_bb84") as mock_bb84:
            r1 = engine.cast_vote("SESS-PG", "V001", candidate_id="C003")
            r2 = engine.cast_vote("SESS-PG", "V002", candidate_id="C001")
        mock_bb84.assert_not_called()
        self.assertEqual(r1["crypto_mode"], CRYPTO_MODE_MLKEM_AES256GCM)
        self.assertEqual(r2["crypto_mode"], CRYPTO_MODE_MLKEM_AES256GCM)

        # Ensure Postgres payload holds versioned envelope cleanly
        parsed = parse_mlkem_envelope(stored_ballots[0]["encrypted_vote_payload"])
        self.assertEqual(parsed["version"], ENVELOPE_VERSION)

        # Existing get_tally remains NotImplementedError in Postgres mode (M1-M4 untouched)
        with self.assertRaises(NotImplementedError):
            engine.get_tally("SESS-PG")

        # Authorized ML-KEM tally succeeds using external private key
        tally = engine.tally_mlkem_session("SESS-PG", private_key=self.sk, require_completed=True)
        self.assertEqual(tally["total_ballots"], 2)
        self.assertEqual(tally["counts"], {"C001": 1, "C002": 0, "C003": 1})

        # require_completed enforces COMPLETED status
        engine.repo.get_session_details = lambda sid: {"session_id": sid, "status": "ACTIVE"}
        with self.assertRaises(InactiveSessionError):
            engine.tally_mlkem_session("SESS-PG", private_key=self.sk, require_completed=True)

    def test_api_create_default_engine_mlkem_session_registry(self):
        with patch("voting.postgres_db.PostgresVotingRepository"):
            import apps.api as api

        sk_a, _, fp_a = generate_election_keypair("ML-KEM-768")
        sk_b, _, fp_b = generate_election_keypair("ML-KEM-768")
        sk_other, _, _ = generate_election_keypair("ML-KEM-768")
        authority_sk = ed25519.Ed25519PrivateKey.generate()
        wrong_authority_sk = ed25519.Ed25519PrivateKey.generate()

        bundle_a = create_signed_public_key_bundle(
            sk_a.public_key(), authority_sk, kem_alg="ML-KEM-768", session_id="SESS-A"
        )
        bundle_b = create_signed_public_key_bundle(
            sk_b.public_key(), authority_sk, kem_alg="ML-KEM-768", session_id="SESS-B"
        )
        bundle_bad_sig = create_signed_public_key_bundle(
            sk_other.public_key(), wrong_authority_sk, kem_alg="ML-KEM-768", session_id="SESS-BAD-SIG"
        )
        bundle_unscoped = create_signed_public_key_bundle(
            sk_other.public_key(), authority_sk, kem_alg="ML-KEM-768", session_id=None
        )
        verify_pem = authority_sk.public_key().public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        private_pem_accident = sk_a.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            verify_path = tmp / "authority_pub.pem"
            verify_path.write_bytes(verify_pem)

            bundle_a_path = tmp / "sess_a_bundle.json"
            bundle_b_path = tmp / "sess_b_bundle.json"
            bad_sig_path = tmp / "bad_sig_bundle.json"
            unscoped_path = tmp / "unscoped_bundle.json"
            missing_file_path = tmp / "does_not_exist_bundle.json"

            bundle_a_path.write_text(bundle_a, encoding="utf-8")
            bundle_b_path.write_text(bundle_b, encoding="utf-8")
            bad_sig_path.write_text(bundle_bad_sig, encoding="utf-8")
            unscoped_path.write_text(bundle_unscoped, encoding="utf-8")

            registry_path = tmp / "session_registry.json"
            registry_path.write_text(
                json.dumps(
                    {
                        "SESS-A": str(bundle_a_path),
                        "SESS-B": "sess_b_bundle.json",  # relative to registry parent
                        "SESS-MISSING-FILE": str(missing_file_path),
                        "SESS-BAD-SIG": str(bad_sig_path),
                        "SESS-WRONG-SCOPE": str(bundle_a_path),  # signed for SESS-A, not SESS-WRONG-SCOPE
                        "SESS-UNSCOPED": str(unscoped_path),
                    }
                ),
                encoding="utf-8",
            )

            env = {
                "DATABASE_URL": "postgresql://mock:mock@localhost/mock",
                "VOTING_CRYPTO_MODE": CRYPTO_MODE_MLKEM_AES256GCM,
                "MLKEM_SESSION_REGISTRY_PATH": str(registry_path),
                "MLKEM_AUTHORITY_VERIFY_KEY_PATH": str(verify_path),
            }
            with patch.dict(os.environ, env, clear=False), patch(
                "voting.postgres_db.PostgresVotingRepository"
            ) as mock_repo:
                eng = api.create_default_engine()

            mock_repo.assert_called_once_with("postgresql://mock:mock@localhost/mock")
            self.assertTrue(eng.use_postgres)
            self.assertEqual(eng.crypto_mode, CRYPTO_MODE_MLKEM_AES256GCM)
            self.assertTrue(eng.mlkem_require_session_key)
            self.assertIsNone(eng.mlkem_public_key)
            self.assertIsNotNone(eng.mlkem_public_key_provider)
            self.assertIsNone(eng.auth_key_provider)

            # 1. Valid per-session lookup returns authenticated session-bound keys
            pk_a = eng.mlkem_public_key_provider("SESS-A")
            pk_b = eng.mlkem_public_key_provider("SESS-B")
            self.assertEqual(pk_a.key_id, fp_a)
            self.assertEqual(pk_a.session_id, "SESS-A")
            self.assertEqual(pk_b.key_id, fp_b)
            self.assertEqual(pk_b.session_id, "SESS-B")

            # End-to-end cast_vote with mocked repo (no PostgreSQL) uses session-specific key & never calls BB84
            stored = {}

            class FakeRepo:
                def validate_choice(self, session_id, choice):
                    return True

                def reserve_vote(self, session_id, voter_id, idempotency_key):
                    return True, "11111111-1111-1111-1111-111111111111", None

                def get_session_choices(self, session_id):
                    return ["C001", "C002"]

                def finalize_vote(self, session_id, voter_id, reservation_token, encrypted_payload):
                    stored[session_id] = encrypted_payload
                    return f"rcpt-{session_id}"

            eng.repo = FakeRepo()
            with patch("voting.voting_engine.run_secure_bb84") as mock_bb84:
                res_a = eng.cast_vote("SESS-A", "V001", candidate_id="C002")
                res_b = eng.cast_vote("SESS-B", "V001", candidate_id="C001")
                self.assertEqual(res_a["crypto_mode"], CRYPTO_MODE_MLKEM_AES256GCM)
                self.assertEqual(res_b["crypto_mode"], CRYPTO_MODE_MLKEM_AES256GCM)
                self.assertEqual(decrypt_ballot_mlkem(stored["SESS-A"], sk_a, session_id="SESS-A"), "1")
                self.assertEqual(decrypt_ballot_mlkem(stored["SESS-B"], sk_b, session_id="SESS-B"), "0")

                # 2. Missing session fails closed without BB84 fallback
                with self.assertRaises(VotingError):
                    eng.cast_vote("SESS-UNREGISTERED", "V001", candidate_id="C001")
                with self.assertRaises(MLKEMSecurityError):
                    eng.mlkem_public_key_provider("SESS-UNREGISTERED")

                # 3. Missing bundle file fails closed
                with self.assertRaises(VotingError):
                    eng.cast_vote("SESS-MISSING-FILE", "V001", candidate_id="C001")
                with self.assertRaises(MLKEMSecurityError):
                    eng.mlkem_public_key_provider("SESS-MISSING-FILE")

                # 4. Invalid signature fails closed
                with self.assertRaises(VotingError):
                    eng.cast_vote("SESS-BAD-SIG", "V001", candidate_id="C001")
                with self.assertRaises(MLKEMSecurityError):
                    eng.mlkem_public_key_provider("SESS-BAD-SIG")

                # 5. Bundle scoped to another session fails closed
                with self.assertRaises(VotingError):
                    eng.cast_vote("SESS-WRONG-SCOPE", "V001", candidate_id="C001")
                with self.assertRaises(MLKEMSecurityError):
                    eng.mlkem_public_key_provider("SESS-WRONG-SCOPE")

                # 6. Unscoped bundle fails closed because require_session_binding=True
                with self.assertRaises(VotingError):
                    eng.cast_vote("SESS-UNSCOPED", "V001", candidate_id="C001")
                with self.assertRaises(MLKEMSecurityError):
                    eng.mlkem_public_key_provider("SESS-UNSCOPED")

            mock_bb84.assert_not_called()

            # 7. Private key PEM accidentally placed in verify key path fails closed
            bad_verify_path = tmp / "private_not_public.pem"
            bad_verify_path.write_bytes(private_pem_accident)
            with patch.dict(
                os.environ,
                {
                    "DATABASE_URL": "postgresql://mock:mock@localhost/mock",
                    "VOTING_CRYPTO_MODE": CRYPTO_MODE_MLKEM_AES256GCM,
                    "MLKEM_SESSION_REGISTRY_PATH": str(registry_path),
                    "MLKEM_AUTHORITY_VERIFY_KEY_PATH": str(bad_verify_path),
                },
                clear=False,
            ), patch("voting.postgres_db.PostgresVotingRepository"):
                with self.assertRaises(MLKEMSecurityError):
                    api.create_default_engine()

        # 8. Missing registry/verify config fails closed (no fallback to bb84_fernet)
        with patch.dict(
            os.environ,
            {
                "DATABASE_URL": "postgresql://mock:mock@localhost/mock",
                "VOTING_CRYPTO_MODE": CRYPTO_MODE_MLKEM_AES256GCM,
            },
            clear=False,
        ):
            os.environ.pop("MLKEM_SESSION_REGISTRY_PATH", None)
            os.environ.pop("MLKEM_AUTHORITY_VERIFY_KEY_PATH", None)
            with patch("voting.postgres_db.PostgresVotingRepository"), patch(
                "apps.api.VotingEngine", wraps=api.VotingEngine
            ) as mock_engine_cls:
                with self.assertRaises(MLKEMSecurityError):
                    api.create_default_engine()
                mock_engine_cls.assert_not_called()

    def test_api_create_default_engine_default_bb84_and_invalid_mlkem_configs(self):
        # 1. With VOTING_CRYPTO_MODE unset, create_default_engine selects bb84_fernet default
        with patch.dict(
            os.environ,
            {"DATABASE_URL": "postgresql://mock:mock@localhost/mock"},
            clear=False,
        ):
            os.environ.pop("VOTING_CRYPTO_MODE", None)
            os.environ.pop("MLKEM_SESSION_REGISTRY_PATH", None)
            os.environ.pop("MLKEM_AUTHORITY_VERIFY_KEY_PATH", None)
            with patch("voting.postgres_db.PostgresVotingRepository") as mock_repo:
                import apps.api as api

                mock_repo.reset_mock()
                eng = api.create_default_engine()

        mock_repo.assert_called_once_with("postgresql://mock:mock@localhost/mock")
        self.assertTrue(eng.use_postgres)
        self.assertEqual(eng.crypto_mode, CRYPTO_MODE_BB84_FERNET)
        self.assertIs(eng.auth_key_provider, api.simulation_auth_key_provider)
        self.assertIsNone(eng.mlkem_public_key)
        self.assertIsNone(eng.mlkem_public_key_provider)
        self.assertFalse(eng.mlkem_require_session_key)

        # 2. Missing or invalid registry/verification-key configs fail closed without BB84 fallback
        authority_sk = ed25519.Ed25519PrivateKey.generate()
        verify_pem = authority_sk.public_key().public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            valid_verify = tmp / "authority_pub.pem"
            valid_verify.write_bytes(verify_pem)

            valid_registry = tmp / "valid_registry.json"
            valid_registry.write_text(json.dumps({"SESS-1": "bundle.json"}), encoding="utf-8")

            bad_json_registry = tmp / "bad_json_registry.json"
            bad_json_registry.write_text("{not-valid-json", encoding="utf-8")

            list_registry = tmp / "list_registry.json"
            list_registry.write_text("[]", encoding="utf-8")

            empty_key_registry = tmp / "empty_key_registry.json"
            empty_key_registry.write_text(json.dumps({"": "bundle.json"}), encoding="utf-8")

            garbage_verify = tmp / "garbage_verify.pem"
            garbage_verify.write_bytes(b"not a pem public key")

            failure_cases = [
                ("only_registry_set", str(valid_registry), None),
                ("only_verify_set", None, str(valid_verify)),
                ("missing_registry_file", str(tmp / "missing_registry.json"), str(valid_verify)),
                ("missing_verify_file", str(valid_registry), str(tmp / "missing_verify.pem")),
                ("malformed_registry_json", str(bad_json_registry), str(valid_verify)),
                ("non_dict_registry_json", str(list_registry), str(valid_verify)),
                ("empty_session_id_entry", str(empty_key_registry), str(valid_verify)),
                ("invalid_verify_pem", str(valid_registry), str(garbage_verify)),
            ]

            for label, reg_path, ver_path in failure_cases:
                with self.subTest(case=label):
                    with patch.dict(
                        os.environ,
                        {
                            "DATABASE_URL": "postgresql://mock:mock@localhost/mock",
                            "VOTING_CRYPTO_MODE": CRYPTO_MODE_MLKEM_AES256GCM,
                        },
                        clear=False,
                    ):
                        if reg_path is None:
                            os.environ.pop("MLKEM_SESSION_REGISTRY_PATH", None)
                        else:
                            os.environ["MLKEM_SESSION_REGISTRY_PATH"] = reg_path
                        if ver_path is None:
                            os.environ.pop("MLKEM_AUTHORITY_VERIFY_KEY_PATH", None)
                        else:
                            os.environ["MLKEM_AUTHORITY_VERIFY_KEY_PATH"] = ver_path

                        with patch("voting.postgres_db.PostgresVotingRepository") as mock_repo, patch(
                            "apps.api.VotingEngine", wraps=api.VotingEngine
                        ) as mock_engine_cls:
                            with self.assertRaises(MLKEMSecurityError):
                                api.create_default_engine()
                            mock_engine_cls.assert_not_called()
                            mock_repo.assert_not_called()


if __name__ == "__main__":
    unittest.main()
