import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519, mldsa

from cli import key_management_cli
from voting.pqc_mlkem import (
    create_signed_public_key_bundle,
    decrypt_ballot_mlkem,
    encrypt_ballot_mlkem,
    generate_election_keypair,
    load_authenticated_public_key_from_file,
    load_tally_private_key,
)


class TestKeyManagementCLI(unittest.TestCase):
    def _write_mldsa_authority_key(self, directory: Path, password: bytes | None = None):
        auth_sk = mldsa.MLDSA65PrivateKey.generate()
        enc = (
            serialization.BestAvailableEncryption(password)
            if password is not None
            else serialization.NoEncryption()
        )
        pem = auth_sk.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=enc,
        )
        path = directory / "authority_mldsa.sk.pem"
        path.write_bytes(pem)
        return auth_sk, path

    def test_create_session_encrypted_authority_and_session_keys_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            auth_dir = tmp_dir / "authority"
            out_dir = tmp_dir / "external_keys"
            reg_dir = tmp_dir / "registry"
            auth_dir.mkdir()
            reg_dir.mkdir()

            auth_pass = "auth-secret-passphrase-!99"
            sess_pass = "session-secret-passphrase-!42"
            auth_sk, auth_key_path = self._write_mldsa_authority_key(auth_dir, password=auth_pass.encode("utf-8"))

            registry_path = reg_dir / "mlkem_session_registry.json"
            registry_path.write_text(json.dumps({"SESS-EXISTING": "/existing/bundle.json"}), encoding="utf-8")

            stdout_buf = io.StringIO()
            stderr_buf = io.StringIO()
            with patch("getpass.getpass", side_effect=[auth_pass, sess_pass, sess_pass]) as mock_getpass, patch(
                "sys.stdout", stdout_buf
            ), patch("sys.stderr", stderr_buf):
                rc = key_management_cli.main(
                    [
                        "create-session",
                        "SESS-2026-01",
                        "--kem-alg",
                        "ML-KEM-768",
                        "--authority-key-file",
                        str(auth_key_path),
                        "--output-dir",
                        str(out_dir),
                        "--registry-path",
                        str(registry_path),
                    ]
                )

            self.assertEqual(rc, 0, stderr_buf.getvalue())
            self.assertEqual(mock_getpass.call_count, 3)

            output_text = stdout_buf.getvalue()
            self.assertNotIn(auth_pass, output_text)
            self.assertNotIn(sess_pass, output_text)
            self.assertNotIn("PRIVATE KEY", output_text)

            summary = json.loads(output_text)
            self.assertEqual(
                set(summary.keys()),
                {"session_id", "fingerprint_sha256", "private_key_path", "bundle_path", "registry_path"},
            )
            self.assertEqual(summary["session_id"], "SESS-2026-01")

            priv_path = Path(summary["private_key_path"])
            bundle_path = Path(summary["bundle_path"])
            self.assertTrue(priv_path.is_file())
            self.assertTrue(bundle_path.is_file())

            # Private key must be stored as passphrase-encrypted PKCS#8 PEM
            pem_text = priv_path.read_text(encoding="utf-8")
            self.assertIn("BEGIN ENCRYPTED PRIVATE KEY", pem_text)
            with self.assertRaises(Exception):
                load_tally_private_key(priv_path, password=None)
            loaded_sk = load_tally_private_key(priv_path, password=sess_pass.encode("utf-8"))

            # Bundle must be ML-DSA signed, bound to SESS-2026-01, and verifiable
            bundle_obj = json.loads(bundle_path.read_text(encoding="utf-8"))
            self.assertEqual(bundle_obj["sig_alg"], "ML-DSA-65")
            verified_pk = load_authenticated_public_key_from_file(
                bundle_path,
                authority_verify_key=auth_sk.public_key(),
                expected_session_id="SESS-2026-01",
                require_session_binding=True,
            )
            self.assertEqual(verified_pk.fingerprint_sha256, summary["fingerprint_sha256"])

            # End-to-end encrypt/decrypt smoke check with created artifacts
            ct = encrypt_ballot_mlkem("01", verified_pk, session_id="SESS-2026-01", require_session_binding=True)
            self.assertEqual(decrypt_ballot_mlkem(ct, loaded_sk, session_id="SESS-2026-01"), "01")

            # Registry preserves pre-existing entry and records new bundle path
            reg_data = json.loads(registry_path.read_text(encoding="utf-8"))
            self.assertEqual(reg_data["SESS-EXISTING"], "/existing/bundle.json")
            self.assertEqual(reg_data["SESS-2026-01"], str(bundle_path))

    def test_create_session_supports_mlkem1024(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            auth_sk, auth_key_path = self._write_mldsa_authority_key(tmp_dir, password=None)
            out_dir = tmp_dir / "keys_1024"
            registry_path = tmp_dir / "registry.json"

            stdout_buf = io.StringIO()
            with patch("getpass.getpass", side_effect=["pass-1024", "pass-1024"]), patch("sys.stdout", stdout_buf):
                rc = key_management_cli.main(
                    [
                        "create-session",
                        "SESS-1024",
                        "--kem-alg",
                        "ML-KEM-1024",
                        "--authority-key-file",
                        str(auth_key_path),
                        "--output-dir",
                        str(out_dir),
                        "--registry-path",
                        str(registry_path),
                    ]
                )
            self.assertEqual(rc, 0)
            summary = json.loads(stdout_buf.getvalue())
            verified = load_authenticated_public_key_from_file(
                summary["bundle_path"],
                authority_verify_key=auth_sk.public_key(),
                expected_session_id="SESS-1024",
                require_session_binding=True,
            )
            self.assertEqual(verified.kem_alg, "ML-KEM-1024")

    def test_refuses_to_overwrite_existing_session_entry(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            _, auth_key_path = self._write_mldsa_authority_key(tmp_dir, password=None)
            out_dir = tmp_dir / "keys"
            registry_path = tmp_dir / "registry.json"
            original_registry = {"SESS-DUP": "/locked/original.bundle.json"}
            registry_path.write_text(json.dumps(original_registry), encoding="utf-8")

            stderr_buf = io.StringIO()
            with patch("getpass.getpass", side_effect=["pw", "pw"]) as mock_getpass, patch("sys.stderr", stderr_buf):
                rc = key_management_cli.main(
                    [
                        "create-session",
                        "SESS-DUP",
                        "--authority-key-file",
                        str(auth_key_path),
                        "--output-dir",
                        str(out_dir),
                        "--registry-path",
                        str(registry_path),
                    ]
                )

            self.assertEqual(rc, 1)
            self.assertIn("refusing to overwrite", stderr_buf.getvalue())
            mock_getpass.assert_not_called()
            self.assertEqual(json.loads(registry_path.read_text(encoding="utf-8")), original_registry)
            self.assertFalse(out_dir.exists())

    def test_refuses_output_dir_inside_repository(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            _, auth_key_path = self._write_mldsa_authority_key(tmp_dir, password=None)
            inside_repo_dir = key_management_cli.REPO_ROOT / "keys_should_not_exist"
            registry_path = tmp_dir / "registry.json"

            stderr_buf = io.StringIO()
            with patch("sys.stderr", stderr_buf):
                rc = key_management_cli.main(
                    [
                        "create-session",
                        "SESS-IN-REPO",
                        "--authority-key-file",
                        str(auth_key_path),
                        "--output-dir",
                        str(inside_repo_dir),
                        "--registry-path",
                        str(registry_path),
                    ]
                )
            self.assertEqual(rc, 1)
            self.assertIn("inside the repository", stderr_buf.getvalue())
            self.assertFalse(inside_repo_dir.exists())

    def test_refuses_authority_key_inside_repo_and_symlink_into_repo(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            out_dir = tmp_dir / "out_keys"
            registry_path = tmp_dir / "registry.json"
            original_registry = json.dumps({"SESS-EXISTING": "/existing/bundle.json"})
            registry_path.write_text(original_registry, encoding="utf-8")

            repo_tmp_dir = Path(tempfile.mkdtemp(dir=key_management_cli.REPO_ROOT))
            junction_dir = tmp_dir / "junction_to_repo"
            symlink_path = tmp_dir / "auth_symlink.sk.pem"
            try:
                _, repo_auth_key_path = self._write_mldsa_authority_key(repo_tmp_dir, password=None)

                # 1. Direct authority key inside REPO_ROOT is rejected before reading or creating artifacts
                stderr_buf = io.StringIO()
                with patch("pathlib.Path.read_bytes", side_effect=AssertionError("must not read repo key")), patch(
                    "getpass.getpass", side_effect=AssertionError("must not prompt")
                ), patch("sys.stderr", stderr_buf):
                    rc = key_management_cli.main(
                        [
                            "create-session",
                            "SESS-AUTH-IN-REPO",
                            "--authority-key-file",
                            str(repo_auth_key_path),
                            "--output-dir",
                            str(out_dir),
                            "--registry-path",
                            str(registry_path),
                        ]
                    )
                self.assertEqual(rc, 1)
                self.assertIn("inside the repository", stderr_buf.getvalue())
                self.assertFalse(out_dir.exists())
                self.assertEqual(registry_path.read_text(encoding="utf-8"), original_registry)

                # 2. Symlink (or Windows directory junction) outside REPO_ROOT pointing into REPO_ROOT is rejected
                try:
                    os.symlink(repo_auth_key_path, symlink_path)
                    linked_auth_path = symlink_path
                except OSError:
                    # Windows without symlink privilege: use directory junction (real OS reparse point)
                    mk = subprocess.run(
                        ["cmd", "/c", "mklink", "/J", str(junction_dir), str(repo_tmp_dir)],
                        capture_output=True,
                        text=True,
                        check=True,
                    )
                    self.assertEqual(mk.returncode, 0)
                    linked_auth_path = junction_dir / repo_auth_key_path.name

                stderr_buf2 = io.StringIO()
                with patch("pathlib.Path.read_bytes", side_effect=AssertionError("must not read linked repo key")), patch(
                    "getpass.getpass", side_effect=AssertionError("must not prompt")
                ), patch("sys.stderr", stderr_buf2):
                    rc2 = key_management_cli.main(
                        [
                            "create-session",
                            "SESS-AUTH-SYMLINK",
                            "--authority-key-file",
                            str(linked_auth_path),
                            "--output-dir",
                            str(out_dir),
                            "--registry-path",
                            str(registry_path),
                        ]
                    )
                self.assertEqual(rc2, 1)
                self.assertIn("inside the repository", stderr_buf2.getvalue())
                self.assertFalse(out_dir.exists())
                self.assertEqual(registry_path.read_text(encoding="utf-8"), original_registry)
            finally:
                if junction_dir.exists():
                    junction_dir.rmdir()
                if symlink_path.is_symlink() or symlink_path.exists():
                    symlink_path.unlink()
                shutil.rmtree(repo_tmp_dir, ignore_errors=True)

    def test_refuses_non_mldsa_authority_key_and_passphrase_errors(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            out_dir = tmp_dir / "keys"
            registry_path = tmp_dir / "registry.json"

            # Ed25519 is not ML-DSA -> rejected
            ed_sk = ed25519.Ed25519PrivateKey.generate()
            ed_path = tmp_dir / "ed25519.sk.pem"
            ed_path.write_bytes(
                ed_sk.private_bytes(
                    encoding=serialization.Encoding.PEM,
                    format=serialization.PrivateFormat.PKCS8,
                    encryption_algorithm=serialization.NoEncryption(),
                )
            )
            stderr_buf = io.StringIO()
            with patch("sys.stderr", stderr_buf):
                rc = key_management_cli.main(
                    [
                        "create-session",
                        "SESS-BAD-AUTH",
                        "--authority-key-file",
                        str(ed_path),
                        "--output-dir",
                        str(out_dir),
                        "--registry-path",
                        str(registry_path),
                    ]
                )
            self.assertEqual(rc, 1)
            self.assertIn("ML-DSA", stderr_buf.getvalue())

            # Mismatched / empty ML-KEM passphrase rejected without leaving files
            _, auth_key_path = self._write_mldsa_authority_key(tmp_dir, password=None)
            for bad_prompts in [["pw1", "pw2"], [""]]:
                stderr_buf = io.StringIO()
                with patch("getpass.getpass", side_effect=bad_prompts), patch("sys.stderr", stderr_buf):
                    rc = key_management_cli.main(
                        [
                            "create-session",
                            "SESS-BAD-PW",
                            "--authority-key-file",
                            str(auth_key_path),
                            "--output-dir",
                            str(out_dir),
                            "--registry-path",
                            str(registry_path),
                        ]
                    )
                self.assertEqual(rc, 1)
                self.assertFalse((out_dir / "SESS-BAD-PW.sk.pem").exists())
                self.assertFalse((out_dir / "SESS-BAD-PW.bundle.json").exists())

    def test_atomic_registry_failure_rolls_back_and_preserves_registry(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            _, auth_key_path = self._write_mldsa_authority_key(tmp_dir, password=None)
            out_dir = tmp_dir / "keys"
            registry_path = tmp_dir / "registry.json"
            original_text = json.dumps({"SESS-KEEP": "/keep/bundle.json"})
            registry_path.write_text(original_text, encoding="utf-8")

            stderr_buf = io.StringIO()
            with patch("getpass.getpass", side_effect=["pw", "pw"]), patch(
                "cli.key_management_cli.os.replace", side_effect=OSError("disk replace failure")
            ), patch("sys.stderr", stderr_buf):
                rc = key_management_cli.main(
                    [
                        "create-session",
                        "SESS-FAIL-ATOMIC",
                        "--authority-key-file",
                        str(auth_key_path),
                        "--output-dir",
                        str(out_dir),
                        "--registry-path",
                        str(registry_path),
                    ]
                )

            self.assertEqual(rc, 1)
            self.assertEqual(registry_path.read_text(encoding="utf-8"), original_text)
            # Temporary file and partial key/bundle artifacts cleaned up
            self.assertEqual([p.name for p in tmp_dir.iterdir() if p.name.startswith(".registry.json.")], [])
            self.assertFalse((out_dir / "SESS-FAIL-ATOMIC.sk.pem").exists())
            self.assertFalse((out_dir / "SESS-FAIL-ATOMIC.bundle.json").exists())

    def test_generate_authority_success_and_end_to_end_bundle_verification(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            auth_priv_path = tmp_dir / "authority" / "mldsa65.sk.pem"
            auth_pub_path = tmp_dir / "authority" / "mldsa65.pub.pem"
            auth_pass = "authority-passphrase-!2026"

            stdout_buf = io.StringIO()
            stderr_buf = io.StringIO()
            with patch("getpass.getpass", side_effect=[auth_pass, auth_pass]) as mock_getpass, patch(
                "sys.stdout", stdout_buf
            ), patch("sys.stderr", stderr_buf):
                rc = key_management_cli.main(
                    [
                        "generate-authority",
                        "--private-key-file",
                        str(auth_priv_path),
                        "--public-key-file",
                        str(auth_pub_path),
                    ]
                )

            self.assertEqual(rc, 0, stderr_buf.getvalue())
            self.assertEqual(mock_getpass.call_count, 2)

            out_text = stdout_buf.getvalue()
            self.assertNotIn(auth_pass, out_text)
            self.assertNotIn("PRIVATE KEY", out_text)
            self.assertNotIn("PUBLIC KEY", out_text)

            summary = json.loads(out_text)
            self.assertEqual(
                set(summary.keys()),
                {"fingerprint_sha256", "private_key_path", "public_key_path"},
            )
            self.assertEqual(summary["private_key_path"], str(auth_priv_path.resolve()))
            self.assertEqual(summary["public_key_path"], str(auth_pub_path.resolve()))

            # Private key is passphrase-encrypted PKCS#8 PEM; public key is SPKI PEM for ML-DSA-65
            priv_text = auth_priv_path.read_text(encoding="utf-8")
            pub_text = auth_pub_path.read_text(encoding="utf-8")
            self.assertIn("BEGIN ENCRYPTED PRIVATE KEY", priv_text)
            self.assertIn("BEGIN PUBLIC KEY", pub_text)

            with self.assertRaises(TypeError):
                serialization.load_pem_private_key(auth_priv_path.read_bytes(), password=None)
            loaded_sk = serialization.load_pem_private_key(
                auth_priv_path.read_bytes(), password=auth_pass.encode("utf-8")
            )
            loaded_pk = serialization.load_pem_public_key(auth_pub_path.read_bytes())
            self.assertIsInstance(loaded_sk, mldsa.MLDSA65PrivateKey)
            self.assertIsInstance(loaded_pk, mldsa.MLDSA65PublicKey)
            self.assertEqual(
                hashlib.sha256(loaded_pk.public_bytes_raw()).hexdigest(),
                summary["fingerprint_sha256"],
            )

            # End-to-end compatibility with create-session and bundle verification
            out_dir = tmp_dir / "sessions"
            registry_path = tmp_dir / "registry.json"
            sess_stdout = io.StringIO()
            with patch("getpass.getpass", side_effect=[auth_pass, "sess-pass", "sess-pass"]), patch(
                "sys.stdout", sess_stdout
            ):
                rc_sess = key_management_cli.main(
                    [
                        "create-session",
                        "SESS-AUTH-GEN",
                        "--authority-key-file",
                        str(auth_priv_path),
                        "--output-dir",
                        str(out_dir),
                        "--registry-path",
                        str(registry_path),
                    ]
                )
            self.assertEqual(rc_sess, 0)
            sess_summary = json.loads(sess_stdout.getvalue())
            verified = load_authenticated_public_key_from_file(
                sess_summary["bundle_path"],
                authority_verify_key=loaded_pk,
                expected_session_id="SESS-AUTH-GEN",
                require_session_binding=True,
            )
            self.assertEqual(verified.auth_method, "signed_bundle:ML-DSA-65")

    def test_generate_authority_refuses_empty_or_mismatched_passphrases(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            priv_path = tmp_dir / "auth.sk.pem"
            pub_path = tmp_dir / "auth.pub.pem"

            for prompts in [[""], ["pass-1", "pass-2"]]:
                stderr_buf = io.StringIO()
                with patch("getpass.getpass", side_effect=prompts), patch("sys.stderr", stderr_buf):
                    rc = key_management_cli.main(
                        [
                            "generate-authority",
                            "--private-key-file",
                            str(priv_path),
                            "--public-key-file",
                            str(pub_path),
                        ]
                    )
                self.assertEqual(rc, 1)
                self.assertFalse(priv_path.exists())
                self.assertFalse(pub_path.exists())

    def test_generate_authority_refuses_paths_inside_repo_including_links(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            ext_priv = tmp_dir / "ext.sk.pem"
            ext_pub = tmp_dir / "ext.pub.pem"

            repo_tmp_dir = Path(tempfile.mkdtemp(dir=key_management_cli.REPO_ROOT))
            junction_dir = tmp_dir / "junction_to_repo"
            link_dir = tmp_dir / "symlink_to_repo"
            try:
                # Direct paths inside repo refused (both private and public)
                for priv_arg, pub_arg in [
                    (repo_tmp_dir / "in_repo.sk.pem", ext_pub),
                    (ext_priv, repo_tmp_dir / "in_repo.pub.pem"),
                ]:
                    stderr_buf = io.StringIO()
                    with patch("getpass.getpass", side_effect=AssertionError("must not prompt")), patch(
                        "sys.stderr", stderr_buf
                    ):
                        rc = key_management_cli.main(
                            [
                                "generate-authority",
                                "--private-key-file",
                                str(priv_arg),
                                "--public-key-file",
                                str(pub_arg),
                            ]
                        )
                    self.assertEqual(rc, 1)
                    self.assertIn("inside the repository", stderr_buf.getvalue())
                    self.assertFalse(priv_arg.exists())
                    self.assertFalse(pub_arg.exists())

                # Symlink / Windows junction pointing into REPO_ROOT refused for both args
                try:
                    os.symlink(repo_tmp_dir, link_dir, target_is_directory=True)
                    linked_dir = link_dir
                except OSError:
                    subprocess.run(
                        ["cmd", "/c", "mklink", "/J", str(junction_dir), str(repo_tmp_dir)],
                        capture_output=True,
                        text=True,
                        check=True,
                    )
                    linked_dir = junction_dir

                for priv_arg, pub_arg in [
                    (linked_dir / "linked.sk.pem", ext_pub),
                    (ext_priv, linked_dir / "linked.pub.pem"),
                ]:
                    stderr_buf = io.StringIO()
                    with patch("getpass.getpass", side_effect=AssertionError("must not prompt")), patch(
                        "sys.stderr", stderr_buf
                    ):
                        rc = key_management_cli.main(
                            [
                                "generate-authority",
                                "--private-key-file",
                                str(priv_arg),
                                "--public-key-file",
                                str(pub_arg),
                            ]
                        )
                    self.assertEqual(rc, 1)
                    self.assertIn("inside the repository", stderr_buf.getvalue())
                    self.assertFalse(ext_priv.exists())
                    self.assertFalse(ext_pub.exists())
            finally:
                if junction_dir.exists():
                    junction_dir.rmdir()
                if link_dir.is_symlink():
                    link_dir.unlink()
                shutil.rmtree(repo_tmp_dir, ignore_errors=True)

    def test_generate_authority_refuses_overwrite_and_cleans_up_partial_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            priv_path = tmp_dir / "auth.sk.pem"
            pub_path = tmp_dir / "auth.pub.pem"

            # 1. Refuse overwrite if private key already exists
            priv_path.write_text("existing-priv", encoding="utf-8")
            stderr_buf = io.StringIO()
            with patch("getpass.getpass", side_effect=AssertionError("must not prompt")), patch(
                "sys.stderr", stderr_buf
            ):
                rc = key_management_cli.main(
                    [
                        "generate-authority",
                        "--private-key-file",
                        str(priv_path),
                        "--public-key-file",
                        str(pub_path),
                    ]
                )
            self.assertEqual(rc, 1)
            self.assertIn("already exists", stderr_buf.getvalue())
            self.assertEqual(priv_path.read_text(encoding="utf-8"), "existing-priv")
            self.assertFalse(pub_path.exists())
            priv_path.unlink()

            # 2. Refuse overwrite if public key already exists
            pub_path.write_text("existing-pub", encoding="utf-8")
            stderr_buf2 = io.StringIO()
            with patch("getpass.getpass", side_effect=AssertionError("must not prompt")), patch(
                "sys.stderr", stderr_buf2
            ):
                rc2 = key_management_cli.main(
                    [
                        "generate-authority",
                        "--private-key-file",
                        str(priv_path),
                        "--public-key-file",
                        str(pub_path),
                    ]
                )
            self.assertEqual(rc2, 1)
            self.assertIn("already exists", stderr_buf2.getvalue())
            self.assertFalse(priv_path.exists())
            self.assertEqual(pub_path.read_text(encoding="utf-8"), "existing-pub")
            pub_path.unlink()

            # 3. Partial write cleanup: second write fails -> first file is removed
            orig_write_bytes = Path.write_bytes
            calls = [0]

            def fail_second_write(self_path, data):
                calls[0] += 1
                if calls[0] == 2:
                    raise OSError("simulated disk write failure on public key")
                return orig_write_bytes(self_path, data)

            stderr_buf3 = io.StringIO()
            with patch("getpass.getpass", side_effect=["good-pass", "good-pass"]), patch.object(
                Path, "write_bytes", new=fail_second_write
            ), patch("sys.stderr", stderr_buf3):
                rc3 = key_management_cli.main(
                    [
                        "generate-authority",
                        "--private-key-file",
                        str(priv_path),
                        "--public-key-file",
                        str(pub_path),
                    ]
                )
            self.assertEqual(rc3, 1)
            self.assertFalse(priv_path.exists())
            self.assertFalse(pub_path.exists())

    def _create_restored_fixture(self, tmp_dir: Path, session_id: str = "SESS-RESTORE-01", kem_alg: str = "ML-KEM-768"):
        auth_priv = tmp_dir / "authority" / f"{session_id}.auth.sk.pem"
        auth_pub = tmp_dir / "authority" / f"{session_id}.auth.pub.pem"
        auth_pass = f"auth-pass-{session_id}"
        auth_stdout = io.StringIO()
        with patch("getpass.getpass", side_effect=[auth_pass, auth_pass]), patch("sys.stdout", auth_stdout):
            rc_auth = key_management_cli.main(
                [
                    "generate-authority",
                    "--private-key-file",
                    str(auth_priv),
                    "--public-key-file",
                    str(auth_pub),
                ]
            )
        self.assertEqual(rc_auth, 0)
        auth_summary = json.loads(auth_stdout.getvalue())

        out_dir = tmp_dir / "sessions"
        registry_path = tmp_dir / "registry.json"
        sess_pass = f"sess-pass-{session_id}"
        sess_stdout = io.StringIO()
        with patch("getpass.getpass", side_effect=[auth_pass, sess_pass, sess_pass]), patch("sys.stdout", sess_stdout):
            rc_sess = key_management_cli.main(
                [
                    "create-session",
                    session_id,
                    "--kem-alg",
                    kem_alg,
                    "--authority-key-file",
                    str(auth_priv),
                    "--output-dir",
                    str(out_dir),
                    "--registry-path",
                    str(registry_path),
                ]
            )
        self.assertEqual(rc_sess, 0)
        sess_summary = json.loads(sess_stdout.getvalue())

        restore_dir = tmp_dir / "restored" / session_id
        restore_dir.mkdir(parents=True, exist_ok=True)
        restored_sk = restore_dir / f"{session_id}.sk.pem"
        restored_bundle = restore_dir / f"{session_id}.bundle.json"
        restored_auth_pub = restore_dir / "authority_pub.pem"
        shutil.copy2(sess_summary["private_key_path"], restored_sk)
        shutil.copy2(sess_summary["bundle_path"], restored_bundle)
        shutil.copy2(auth_pub, restored_auth_pub)

        return {
            "session_id": session_id,
            "kem_alg": kem_alg,
            "auth_pass": auth_pass,
            "sess_pass": sess_pass,
            "authority_priv": auth_priv,
            "authority_pub": restored_auth_pub,
            "private_key": restored_sk,
            "bundle": restored_bundle,
            "registry": registry_path,
            "authority_fp": auth_summary["fingerprint_sha256"],
            "session_fp": sess_summary["fingerprint_sha256"],
        }

    def test_verify_session_key_valid_restored_and_read_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            fx = self._create_restored_fixture(tmp_dir, session_id="SESS-RESTORE-01", kem_alg="ML-KEM-768")

            # Snapshot all files and SHA-256 digests under tmp_dir before verification
            before_hashes = {
                p.relative_to(tmp_dir): hashlib.sha256(p.read_bytes()).hexdigest()
                for p in tmp_dir.rglob("*")
                if p.is_file()
            }

            stdout_buf = io.StringIO()
            stderr_buf = io.StringIO()
            with patch("getpass.getpass", side_effect=[fx["sess_pass"], fx["sess_pass"]]) as mock_getpass, patch(
                "sys.stdout", stdout_buf
            ), patch("sys.stderr", stderr_buf), patch.object(
                Path, "write_bytes", side_effect=AssertionError("verify-session-key must not write files")
            ), patch.object(
                Path, "write_text", side_effect=AssertionError("verify-session-key must not write text")
            ), patch.object(
                Path, "unlink", side_effect=AssertionError("verify-session-key must not delete files")
            ), patch.object(
                Path, "mkdir", side_effect=AssertionError("verify-session-key must not create directories")
            ), patch(
                "cli.key_management_cli.os.replace", side_effect=AssertionError("verify-session-key must not replace files")
            ):
                rc_basic = key_management_cli.main(
                    [
                        "verify-session-key",
                        fx["session_id"],
                        "--private-key-file",
                        str(fx["private_key"]),
                        "--bundle-file",
                        str(fx["bundle"]),
                        "--authority-verify-key-file",
                        str(fx["authority_pub"]),
                    ]
                )
                stdout_buf_expected = io.StringIO()
                with patch("sys.stdout", stdout_buf_expected):
                    rc_pinned = key_management_cli.main(
                        [
                            "verify-session-key",
                            fx["session_id"],
                            "--private-key-file",
                            str(fx["private_key"]),
                            "--bundle-file",
                            str(fx["bundle"]),
                            "--authority-verify-key-file",
                            str(fx["authority_pub"]),
                            "--expected-authority-fingerprint",
                            fx["authority_fp"].upper(),
                            "--expected-session-fingerprint",
                            fx["session_fp"],
                        ]
                    )

            self.assertEqual(rc_basic, 0, stderr_buf.getvalue())
            self.assertEqual(rc_pinned, 0, stderr_buf.getvalue())
            self.assertEqual(mock_getpass.call_count, 2)

            out_text = stdout_buf.getvalue()
            self.assertNotIn(fx["sess_pass"], out_text)
            self.assertNotIn("PRIVATE KEY", out_text)
            result = json.loads(out_text)
            self.assertEqual(
                result,
                {
                    "status": "verified",
                    "session_id": fx["session_id"],
                    "kem_alg": "ML-KEM-768",
                    "authority_fingerprint_sha256": fx["authority_fp"],
                    "session_fingerprint_sha256": fx["session_fp"],
                },
            )
            self.assertEqual(json.loads(stdout_buf_expected.getvalue()), result)

            after_hashes = {
                p.relative_to(tmp_dir): hashlib.sha256(p.read_bytes()).hexdigest()
                for p in tmp_dir.rglob("*")
                if p.is_file()
            }
            self.assertEqual(after_hashes, before_hashes)

    def test_verify_session_key_wrong_or_empty_passphrase_and_mismatched_key(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            fx_a = self._create_restored_fixture(tmp_dir, session_id="SESS-A")
            fx_b = self._create_restored_fixture(tmp_dir, session_id="SESS-B")

            # Wrong passphrase and empty passphrase rejected without leaking secrets
            for bad_pw in ["wrong-passphrase-!999", ""]:
                stderr_buf = io.StringIO()
                with patch("getpass.getpass", side_effect=[bad_pw]), patch("sys.stderr", stderr_buf):
                    rc = key_management_cli.main(
                        [
                            "verify-session-key",
                            fx_a["session_id"],
                            "--private-key-file",
                            str(fx_a["private_key"]),
                            "--bundle-file",
                            str(fx_a["bundle"]),
                            "--authority-verify-key-file",
                            str(fx_a["authority_pub"]),
                        ]
                    )
                self.assertEqual(rc, 1)
                self.assertNotIn(fx_a["sess_pass"], stderr_buf.getvalue())
                if bad_pw:
                    self.assertNotIn(bad_pw, stderr_buf.getvalue())

            # Valid encrypted private key belonging to a different keypair/session rejected
            stderr_mismatch = io.StringIO()
            with patch("getpass.getpass", side_effect=[fx_b["sess_pass"]]), patch("sys.stderr", stderr_mismatch):
                rc_mismatch = key_management_cli.main(
                    [
                        "verify-session-key",
                        fx_a["session_id"],
                        "--private-key-file",
                        str(fx_b["private_key"]),
                        "--bundle-file",
                        str(fx_a["bundle"]),
                        "--authority-verify-key-file",
                        str(fx_a["authority_pub"]),
                    ]
                )
            self.assertEqual(rc_mismatch, 1)
            self.assertIn("fingerprint does not match", stderr_mismatch.getvalue())

    def test_verify_session_key_invalid_signature_wrong_or_unscoped_bundle_and_fingerprint_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            fx = self._create_restored_fixture(tmp_dir, session_id="SESS-TARGET")
            other_fx = self._create_restored_fixture(tmp_dir, session_id="SESS-OTHER-AUTH")

            # 1. Tampered bundle signature rejected before prompting for private-key passphrase
            tampered_bundle = tmp_dir / "tampered.bundle.json"
            bundle_obj = json.loads(fx["bundle"].read_text(encoding="utf-8"))
            sig_chars = list(bundle_obj["signature_b64"])
            sig_chars[0] = "B" if sig_chars[0] != "B" else "C"
            bundle_obj["signature_b64"] = "".join(sig_chars)
            tampered_bundle.write_text(json.dumps(bundle_obj), encoding="utf-8")

            for bad_bundle, bad_verify, sess_arg in [
                (tampered_bundle, fx["authority_pub"], fx["session_id"]),
                (fx["bundle"], other_fx["authority_pub"], fx["session_id"]),
                (fx["bundle"], fx["authority_pub"], "SESS-WRONG-ID"),
            ]:
                stderr_buf = io.StringIO()
                with patch("getpass.getpass", side_effect=AssertionError("must not prompt")), patch(
                    "sys.stderr", stderr_buf
                ):
                    rc = key_management_cli.main(
                        [
                            "verify-session-key",
                            sess_arg,
                            "--private-key-file",
                            str(fx["private_key"]),
                            "--bundle-file",
                            str(bad_bundle),
                            "--authority-verify-key-file",
                            str(bad_verify),
                        ]
                    )
                self.assertEqual(rc, 1)

            # 2. Unscoped bundle (session_id=None) rejected
            unscoped_sk, _, _ = generate_election_keypair("ML-KEM-768")
            unscoped_auth = mldsa.MLDSA65PrivateKey.generate()
            unscoped_verify = tmp_dir / "unscoped_auth.pub.pem"
            unscoped_verify.write_bytes(
                unscoped_auth.public_key().public_bytes(
                    encoding=serialization.Encoding.PEM,
                    format=serialization.PublicFormat.SubjectPublicKeyInfo,
                )
            )
            unscoped_bundle = tmp_dir / "unscoped.bundle.json"
            unscoped_bundle.write_text(
                create_signed_public_key_bundle(
                    unscoped_sk.public_key(), unscoped_auth, kem_alg="ML-KEM-768", session_id=None
                ),
                encoding="utf-8",
            )
            stderr_unscoped = io.StringIO()
            with patch("getpass.getpass", side_effect=AssertionError("must not prompt")), patch(
                "sys.stderr", stderr_unscoped
            ):
                rc_unscoped = key_management_cli.main(
                    [
                        "verify-session-key",
                        "SESS-ANY",
                        "--private-key-file",
                        str(fx["private_key"]),
                        "--bundle-file",
                        str(unscoped_bundle),
                        "--authority-verify-key-file",
                        str(unscoped_verify),
                    ]
                )
            self.assertEqual(rc_unscoped, 1)
            self.assertIn("not bound to a session", stderr_unscoped.getvalue())

            # 3. Expected fingerprint mismatches and malformed hex rejected before prompting
            wrong_fp = "0" * 64
            for extra_args in [
                ["--expected-authority-fingerprint", wrong_fp],
                ["--expected-session-fingerprint", wrong_fp],
                ["--expected-session-fingerprint", "not-hex"],
            ]:
                stderr_fp = io.StringIO()
                with patch("getpass.getpass", side_effect=AssertionError("must not prompt")), patch(
                    "sys.stderr", stderr_fp
                ):
                    rc_fp = key_management_cli.main(
                        [
                            "verify-session-key",
                            fx["session_id"],
                            "--private-key-file",
                            str(fx["private_key"]),
                            "--bundle-file",
                            str(fx["bundle"]),
                            "--authority-verify-key-file",
                            str(fx["authority_pub"]),
                            *extra_args,
                        ]
                    )
                self.assertEqual(rc_fp, 1)

    def test_verify_session_key_refuses_private_key_inside_repo_including_links(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            fx = self._create_restored_fixture(tmp_dir, session_id="SESS-REPO-CHK")

            repo_tmp_dir = Path(tempfile.mkdtemp(dir=key_management_cli.REPO_ROOT))
            junction_dir = tmp_dir / "junction_to_repo"
            symlink_path = tmp_dir / "session_symlink.sk.pem"
            try:
                repo_priv_copy = repo_tmp_dir / "inside_repo.sk.pem"
                shutil.copy2(fx["private_key"], repo_priv_copy)

                # 1. Direct private key path inside REPO_ROOT refused before read/prompt
                stderr_buf = io.StringIO()
                with patch("pathlib.Path.read_bytes", side_effect=AssertionError("must not read repo key")), patch(
                    "getpass.getpass", side_effect=AssertionError("must not prompt")
                ), patch("sys.stderr", stderr_buf):
                    rc = key_management_cli.main(
                        [
                            "verify-session-key",
                            fx["session_id"],
                            "--private-key-file",
                            str(repo_priv_copy),
                            "--bundle-file",
                            str(fx["bundle"]),
                            "--authority-verify-key-file",
                            str(fx["authority_pub"]),
                        ]
                    )
                self.assertEqual(rc, 1)
                self.assertIn("inside the repository", stderr_buf.getvalue())

                # 2. Symlink / Windows directory junction outside REPO_ROOT pointing inside REPO_ROOT refused
                try:
                    os.symlink(repo_priv_copy, symlink_path)
                    linked_priv_path = symlink_path
                except OSError:
                    subprocess.run(
                        ["cmd", "/c", "mklink", "/J", str(junction_dir), str(repo_tmp_dir)],
                        capture_output=True,
                        text=True,
                        check=True,
                    )
                    linked_priv_path = junction_dir / repo_priv_copy.name

                stderr_buf2 = io.StringIO()
                with patch("pathlib.Path.read_bytes", side_effect=AssertionError("must not read linked repo key")), patch(
                    "getpass.getpass", side_effect=AssertionError("must not prompt")
                ), patch("sys.stderr", stderr_buf2):
                    rc2 = key_management_cli.main(
                        [
                            "verify-session-key",
                            fx["session_id"],
                            "--private-key-file",
                            str(linked_priv_path),
                            "--bundle-file",
                            str(fx["bundle"]),
                            "--authority-verify-key-file",
                            str(fx["authority_pub"]),
                        ]
                    )
                self.assertEqual(rc2, 1)
                self.assertIn("inside the repository", stderr_buf2.getvalue())
            finally:
                if junction_dir.exists():
                    junction_dir.rmdir()
                if symlink_path.is_symlink() or symlink_path.exists():
                    symlink_path.unlink()
                shutil.rmtree(repo_tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
