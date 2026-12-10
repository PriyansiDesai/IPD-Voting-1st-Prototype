"""
cli/key_management_cli.py
Offline prototype key-management CLI for M5 ML-KEM session keys.

NON-PRODUCTION DISCLAIMER:
--------------------------
This CLI manages local passphrase-encrypted PKCS#8 PEM files and ML-DSA signed
public-key bundles for the prototype. It is NOT HSM custody or production KMS.
Each voting session uses one ML-KEM keypair; mid-session key rotation is unsupported.
"""

from __future__ import annotations

import argparse
import getpass
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from typing import Any, Dict, List, Optional

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import mldsa

from voting.pqc_mlkem import (
    DEFAULT_MLKEM_ALG,
    KEM_SPECS,
    PQCSecurityError,
    compute_public_key_fingerprint,
    create_signed_public_key_bundle,
    decrypt_ballot_mlkem,
    encrypt_ballot_mlkem,
    generate_election_keypair,
    load_authenticated_public_key_from_file,
    load_tally_private_key,
    save_tally_private_key_pem,
)


# Repository root (this file lives in <repo>/cli/). Used to refuse writing keys inside the repo.
REPO_ROOT = Path(__file__).resolve().parent.parent
SESSION_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
_VERIFY_SMOKE_PAYLOAD = "01"
MLDSA_PRIVATE_TYPES = (
    mldsa.MLDSA44PrivateKey,
    mldsa.MLDSA65PrivateKey,
    mldsa.MLDSA87PrivateKey,
)


class KeyManagementError(ValueError):
    """Raised when offline session key creation or registry update fails."""


def _validate_session_id(session_id: str) -> str:
    if not isinstance(session_id, str) or not SESSION_ID_PATTERN.match(session_id) or ".." in session_id:
        raise KeyManagementError(
            "Invalid session_id: must match ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$ without '..'."
        )
    return session_id


def _is_within_repo(path: Path) -> bool:
    resolved = path.resolve()
    repo_resolved = REPO_ROOT.resolve()
    try:
        return resolved.is_relative_to(repo_resolved)
    except AttributeError:
        return str(resolved).lower().startswith(str(repo_resolved).lower())


def _load_mldsa_authority_private_key(authority_key_path: Path) -> Any:
    resolved_auth_path = authority_key_path.resolve()
    if _is_within_repo(resolved_auth_path):
        raise KeyManagementError(
            "Refusing to use an ML-DSA authority private key inside the repository directory."
        )
    if not resolved_auth_path.is_file():
        raise KeyManagementError(f"ML-DSA authority private-key file not found: {authority_key_path}")
    raw_pem = resolved_auth_path.read_bytes()

    try:
        key_obj = serialization.load_pem_private_key(raw_pem, password=None)
    except TypeError:
        auth_pass = getpass.getpass("ML-DSA authority private key passphrase: ")
        if not auth_pass:
            raise KeyManagementError("Authority private key passphrase cannot be empty.")
        try:
            key_obj = serialization.load_pem_private_key(raw_pem, password=auth_pass.encode("utf-8"))
        except Exception as exc:
            raise KeyManagementError("Failed to decrypt ML-DSA authority private key.") from exc
    except Exception as exc:
        raise KeyManagementError(f"Failed to load ML-DSA authority private key: {exc}") from exc

    if not isinstance(key_obj, MLDSA_PRIVATE_TYPES):
        raise KeyManagementError(
            "Authority signing key must be an ML-DSA private key (ML-DSA-44, ML-DSA-65, or ML-DSA-87)."
        )
    return key_obj


def _prompt_confirmed_passphrase(label: str) -> bytes:
    pw1 = getpass.getpass(f"New {label} passphrase: ")
    if not pw1:
        raise KeyManagementError(f"{label} passphrase cannot be empty.")
    pw2 = getpass.getpass(f"Confirm {label} passphrase: ")
    if pw1 != pw2:
        raise KeyManagementError(f"{label} passphrases do not match.")
    return pw1.encode("utf-8")


def generate_authority_keypair_files(
    private_key_file: Path | str,
    public_key_file: Path | str,
) -> Dict[str, str]:
    """
    Generates an ML-DSA-65 authority keypair for prototype use, saving the private key
    as passphrase-encrypted PKCS#8 PEM and the public verification key as SubjectPublicKeyInfo PEM
    outside the repository.
    """
    priv_path = Path(private_key_file).resolve()
    pub_path = Path(public_key_file).resolve()

    if _is_within_repo(priv_path):
        raise KeyManagementError(
            "Refusing to save ML-DSA authority private key inside the repository directory."
        )
    if _is_within_repo(pub_path):
        raise KeyManagementError(
            "Refusing to save ML-DSA authority public key inside the repository directory."
        )
    if priv_path == pub_path:
        raise KeyManagementError("Private key path and public key path must be distinct.")
    if priv_path.exists() or Path(private_key_file).is_symlink():
        raise KeyManagementError(f"Authority private key file already exists: {priv_path}")
    if pub_path.exists() or Path(public_key_file).is_symlink():
        raise KeyManagementError(f"Authority public key file already exists: {pub_path}")

    passphrase = _prompt_confirmed_passphrase("ML-DSA-65 authority private key")

    authority_sk = mldsa.MLDSA65PrivateKey.generate()
    authority_pk = authority_sk.public_key()
    fingerprint_sha256 = hashlib.sha256(authority_pk.public_bytes_raw()).hexdigest()

    priv_pem = authority_sk.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.BestAvailableEncryption(passphrase),
    )
    pub_pem = authority_pk.public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )

    priv_path.parent.mkdir(parents=True, exist_ok=True)
    pub_path.parent.mkdir(parents=True, exist_ok=True)

    wrote_priv = False
    wrote_pub = False
    try:
        priv_path.write_bytes(priv_pem)
        wrote_priv = True
        try:
            os.chmod(priv_path, 0o600)
        except OSError:
            pass

        pub_path.write_bytes(pub_pem)
        wrote_pub = True
    except Exception:
        if wrote_pub and pub_path.exists():
            try:
                pub_path.unlink()
            except OSError:
                pass
        if wrote_priv and priv_path.exists():
            try:
                priv_path.unlink()
            except OSError:
                pass
        raise

    return {
        "fingerprint_sha256": fingerprint_sha256,
        "private_key_path": str(priv_path),
        "public_key_path": str(pub_path),
    }


def _load_existing_registry(registry_path: Path) -> Dict[str, str]:
    if not registry_path.exists():
        return {}
    if not registry_path.is_file():
        raise KeyManagementError(f"Registry path exists and is not a file: {registry_path}")
    try:
        data = json.loads(registry_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise KeyManagementError(f"Failed to parse registry JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise KeyManagementError("API registry JSON must be an object mapping session_id to bundle path.")
    return data


def _atomic_write_json(target_path: Path, data: Dict[str, str]) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(data, indent=2, sort_keys=True) + "\n"
    tmp_path: Optional[Path] = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=str(target_path.parent),
            prefix=f".{target_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp_file:
            tmp_path = Path(tmp_file.name)
            tmp_file.write(serialized)
            tmp_file.flush()
            os.fsync(tmp_file.fileno())
        os.replace(tmp_path, target_path)
    except Exception:
        if tmp_path is not None and tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def create_session_key_artifacts(
    session_id: str,
    kem_alg: str,
    authority_key_file: Path | str,
    output_dir: Path | str,
    registry_path: Path | str,
) -> Dict[str, str]:
    """
    Generates a session-scoped ML-KEM keypair, encrypts the private key as PKCS#8 PEM
    outside the repository, creates and verifies an ML-DSA signed bundle, and atomically
    registers the bundle path in the API session registry.
    """
    sid = _validate_session_id(session_id)
    if kem_alg not in KEM_SPECS:
        raise KeyManagementError(
            f"Unsupported ML-KEM algorithm '{kem_alg}'. Supported: {sorted(KEM_SPECS.keys())}"
        )

    out_dir = Path(output_dir).resolve()
    if _is_within_repo(out_dir):
        raise KeyManagementError(
            "Refusing to save ML-KEM private keys inside the repository directory; choose an external output directory."
        )

    priv_path = (out_dir / f"{sid}.sk.pem").resolve()
    bundle_path = (out_dir / f"{sid}.bundle.json").resolve()
    if priv_path.parent != out_dir or bundle_path.parent != out_dir:
        raise KeyManagementError("Resolved output file path escaped output_dir.")
    if _is_within_repo(priv_path):
        raise KeyManagementError("Refusing to write ML-KEM private key inside the repository directory.")

    reg_path = Path(registry_path).resolve()
    existing_registry = _load_existing_registry(reg_path)
    if sid in existing_registry:
        raise KeyManagementError(
            f"Session '{sid}' already exists in registry '{reg_path}'; refusing to overwrite."
        )
    if priv_path.exists():
        raise KeyManagementError(f"Private key file already exists: {priv_path}")
    if bundle_path.exists():
        raise KeyManagementError(f"Public bundle file already exists: {bundle_path}")

    authority_sk = _load_mldsa_authority_private_key(Path(authority_key_file))
    session_passphrase = _prompt_confirmed_passphrase("ML-KEM private key")

    out_dir.mkdir(parents=True, exist_ok=True)
    private_key, _, fingerprint_sha256 = generate_election_keypair(kem_alg=kem_alg)

    wrote_priv = False
    wrote_bundle = False
    try:
        save_tally_private_key_pem(private_key, priv_path, password=session_passphrase)
        wrote_priv = True

        bundle_json = create_signed_public_key_bundle(
            private_key.public_key(),
            authority_sk,
            kem_alg=kem_alg,
            session_id=sid,
        )
        bundle_path.write_text(bundle_json, encoding="utf-8")
        wrote_bundle = True

        verified = load_authenticated_public_key_from_file(
            bundle_path,
            authority_verify_key=authority_sk.public_key(),
            expected_session_id=sid,
            require_session_binding=True,
        )
        if verified.fingerprint_sha256 != fingerprint_sha256 or verified.session_id != sid:
            raise KeyManagementError("Created bundle failed post-write verification.")

        updated_registry = dict(existing_registry)
        updated_registry[sid] = str(bundle_path)
        _atomic_write_json(reg_path, updated_registry)
    except Exception:
        if wrote_bundle and bundle_path.exists():
            try:
                bundle_path.unlink()
            except OSError:
                pass
        if wrote_priv and priv_path.exists():
            try:
                priv_path.unlink()
            except OSError:
                pass
        raise

    return {
        "session_id": sid,
        "fingerprint_sha256": fingerprint_sha256,
        "private_key_path": str(priv_path),
        "bundle_path": str(bundle_path),
        "registry_path": str(reg_path),
    }


def _normalize_sha256_fingerprint(value: str, label: str) -> str:
    if not isinstance(value, str):
        raise KeyManagementError(f"{label} must be a 64-character SHA-256 hex digest.")
    normalized = value.strip().lower()
    if len(normalized) != 64:
        raise KeyManagementError(f"{label} must be a 64-character SHA-256 hex digest.")
    try:
        bytes.fromhex(normalized)
    except ValueError as exc:
        raise KeyManagementError(f"{label} must be a valid SHA-256 hex digest.") from exc
    return normalized


def verify_session_key_artifacts(
    session_id: str,
    private_key_file: Path | str,
    bundle_file: Path | str,
    authority_verify_key_file: Path | str,
    expected_authority_fingerprint: Optional[str] = None,
    expected_session_fingerprint: Optional[str] = None,
) -> Dict[str, str]:
    """
    Read-only offline verification of a restored ML-KEM session private key against
    its signed, session-bound public bundle, authority verification key, optional
    ceremony-log fingerprints, and an in-memory encrypt/decrypt smoke test.
    """
    sid = _validate_session_id(session_id)
    expected_auth_fp = (
        _normalize_sha256_fingerprint(expected_authority_fingerprint, "expected_authority_fingerprint")
        if expected_authority_fingerprint is not None
        else None
    )
    expected_sess_fp = (
        _normalize_sha256_fingerprint(expected_session_fingerprint, "expected_session_fingerprint")
        if expected_session_fingerprint is not None
        else None
    )

    priv_input_path = Path(private_key_file)
    if _is_within_repo(priv_input_path):
        raise KeyManagementError(
            "Refusing to read an ML-KEM private key inside the repository directory."
        )
    priv_path = priv_input_path.resolve()
    if not priv_path.is_file():
        raise KeyManagementError(f"ML-KEM private key file not found: {priv_path}")

    verify_path = Path(authority_verify_key_file).resolve()
    if not verify_path.is_file():
        raise KeyManagementError(f"Authority verification key file not found: {verify_path}")
    try:
        authority_verify_key = serialization.load_pem_public_key(verify_path.read_bytes())
    except Exception as exc:
        raise KeyManagementError(f"Failed to load authority verification public key: {exc}") from exc

    bundle_path = Path(bundle_file).resolve()
    auth_pk = load_authenticated_public_key_from_file(
        bundle_path,
        authority_verify_key=authority_verify_key,
        expected_session_id=sid,
        require_session_binding=True,
    )

    if not hasattr(authority_verify_key, "public_bytes_raw"):
        raise KeyManagementError("Authority verification key does not expose raw public key bytes.")
    authority_fp = compute_public_key_fingerprint(authority_verify_key.public_bytes_raw())

    if expected_auth_fp is not None and not hmac.compare_digest(authority_fp, expected_auth_fp):
        raise KeyManagementError("Authority verification key fingerprint does not match expected fingerprint.")
    if expected_sess_fp is not None and not hmac.compare_digest(auth_pk.fingerprint_sha256, expected_sess_fp):
        raise KeyManagementError("Session bundle public-key fingerprint does not match expected fingerprint.")

    passphrase = getpass.getpass("ML-KEM private key passphrase: ")
    if not passphrase:
        raise KeyManagementError("ML-KEM private key passphrase cannot be empty.")

    private_key = load_tally_private_key(
        priv_path,
        password=passphrase.encode("utf-8"),
        kem_alg=auth_pk.kem_alg,
    )
    sk_fp = compute_public_key_fingerprint(private_key.public_key().public_bytes_raw())
    if not hmac.compare_digest(sk_fp, auth_pk.fingerprint_sha256):
        raise KeyManagementError("Restored private key fingerprint does not match authenticated bundle.")
    if expected_sess_fp is not None and not hmac.compare_digest(sk_fp, expected_sess_fp):
        raise KeyManagementError("Restored private key fingerprint does not match expected fingerprint.")

    envelope = encrypt_ballot_mlkem(
        _VERIFY_SMOKE_PAYLOAD,
        auth_pk,
        session_id=sid,
        require_session_binding=True,
    )
    recovered = decrypt_ballot_mlkem(envelope, private_key, session_id=sid)
    if recovered != _VERIFY_SMOKE_PAYLOAD:
        raise KeyManagementError("In-memory encrypt/decrypt smoke check failed.")

    return {
        "status": "verified",
        "session_id": sid,
        "kem_alg": auth_pk.kem_alg,
        "authority_fingerprint_sha256": authority_fp,
        "session_fingerprint_sha256": sk_fp,
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Offline prototype ML-KEM key-management CLI (not HSM/production custody)."
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    create_cmd = subparsers.add_parser(
        "create-session",
        help="Generate a session-scoped ML-KEM keypair, ML-DSA signed bundle, and register it.",
    )
    create_cmd.add_argument("session_id", help="Exact voting session ID (one key per session)")
    create_cmd.add_argument(
        "--kem-alg",
        default=DEFAULT_MLKEM_ALG,
        choices=sorted(KEM_SPECS.keys()),
        help=f"ML-KEM parameter set (default: {DEFAULT_MLKEM_ALG})",
    )
    create_cmd.add_argument(
        "--authority-key-file",
        required=True,
        help="Path to offline ML-DSA authority private-key PEM file",
    )
    create_cmd.add_argument(
        "--output-dir",
        required=True,
        help="External output directory (outside repository) for encrypted private key and bundle",
    )
    create_cmd.add_argument(
        "--registry-path",
        required=True,
        help="Path to API MLKEM_SESSION_REGISTRY_PATH JSON file",
    )

    auth_cmd = subparsers.add_parser(
        "generate-authority",
        help="Generate an ML-DSA-65 authority keypair for prototype bundle signing.",
    )
    auth_cmd.add_argument(
        "--private-key-file",
        required=True,
        help="Output path (outside repository) for passphrase-encrypted PKCS#8 PEM private key",
    )
    auth_cmd.add_argument(
        "--public-key-file",
        required=True,
        help="Output path (outside repository) for SubjectPublicKeyInfo PEM public verification key",
    )

    verify_cmd = subparsers.add_parser(
        "verify-session-key",
        help="Read-only verification of a restored ML-KEM private key against its signed session bundle.",
    )
    verify_cmd.add_argument("session_id", help="Exact voting session ID bound to the bundle")
    verify_cmd.add_argument(
        "--private-key-file",
        required=True,
        help="Path (outside repository) to passphrase-encrypted ML-KEM private key PEM",
    )
    verify_cmd.add_argument(
        "--bundle-file",
        required=True,
        help="Path to signed ML-KEM public-key bundle JSON",
    )
    verify_cmd.add_argument(
        "--authority-verify-key-file",
        required=True,
        help="Path to authority SubjectPublicKeyInfo PEM verification key",
    )
    verify_cmd.add_argument(
        "--expected-authority-fingerprint",
        default=None,
        help="Optional expected SHA-256 hex fingerprint of the authority verification public key",
    )
    verify_cmd.add_argument(
        "--expected-session-fingerprint",
        default=None,
        help="Optional expected SHA-256 hex fingerprint of the session ML-KEM public key",
    )
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "create-session":
            summary = create_session_key_artifacts(
                session_id=args.session_id,
                kem_alg=args.kem_alg,
                authority_key_file=args.authority_key_file,
                output_dir=args.output_dir,
                registry_path=args.registry_path,
            )
            print(json.dumps(summary, indent=2, sort_keys=True))
            return 0
        if args.command == "generate-authority":
            summary = generate_authority_keypair_files(
                private_key_file=args.private_key_file,
                public_key_file=args.public_key_file,
            )
            print(json.dumps(summary, indent=2, sort_keys=True))
            return 0
        if args.command == "verify-session-key":
            summary = verify_session_key_artifacts(
                session_id=args.session_id,
                private_key_file=args.private_key_file,
                bundle_file=args.bundle_file,
                authority_verify_key_file=args.authority_verify_key_file,
                expected_authority_fingerprint=args.expected_authority_fingerprint,
                expected_session_fingerprint=args.expected_session_fingerprint,
            )
            print(json.dumps(summary, indent=2, sort_keys=True))
            return 0
        parser.error(f"Unknown command: {args.command}")
        return 2
    except (KeyManagementError, PQCSecurityError, OSError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
