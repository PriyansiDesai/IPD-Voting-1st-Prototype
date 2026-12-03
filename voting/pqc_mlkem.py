"""
voting/pqc_mlkem.py
M5 Post-Quantum Key Establishment (NIST FIPS 203 ML-KEM) + HKDF-SHA256 + AES-256-GCM.

ARCHITECTURAL NOTES:
--------------------
1. Explicit Separation of Modes:
   - `bb84_fernet`: Existing M2-M4 mode using simulated BB84 QKD (vol2_bb84.py) and
     symmetric Fernet encryption (AES-128-CBC + HMAC-SHA256 via vol3_pqc.py).
     Fernet is symmetric cryptography, NOT post-quantum public-key cryptography.
   - `mlkem_aes256gcm`: Explicit M5 mode using NIST FIPS 203 ML-KEM for post-quantum
     key establishment, HKDF-SHA256 for key derivation, and AES-256-GCM (symmetric
     AEAD) for ballot payload encryption.
   Neither mode silently falls back to the other, and secrets from BB84 and ML-KEM
   are never combined.

2. NIST FIPS 203 Compliance & Errata Considerations:
   - Uses `cryptography.hazmat.primitives.asymmetric.mlkem` (`cryptography>=48.0.0`)
     backed by OpenSSL's constant-time FIPS 203 implementation rather than non-constant-time
     pure-Python lattice arithmetic.
   - Enforces encapsulation key byte-length and modulus (q = 3329) validation, ciphertext
     length checks, 64-byte `(d || z)` seed representation, and implicit rejection on
     decapsulation.

3. Key Protection & Authentication:
   - Encapsulation requires an explicitly authenticated `AuthenticatedElectionPublicKey`
     (verified via Election Authority signature or SHA-256 fingerprint pin).
   - The matching ML-KEM private decapsulation key MUST remain outside PostgreSQL,
     source files, and logs, and is supplied only to the authorized tallying path.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass, field
import hashlib
import hmac
import json
import os
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from cryptography.exceptions import InvalidSignature, InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ed25519, mlkem, mldsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF


CRYPTO_MODE_BB84_FERNET = "bb84_fernet"
CRYPTO_MODE_MLKEM_AES256GCM = "mlkem_aes256gcm"
SUPPORTED_CRYPTO_MODES = (CRYPTO_MODE_BB84_FERNET, CRYPTO_MODE_MLKEM_AES256GCM)

DEFAULT_MLKEM_ALG = "ML-KEM-768"
ENVELOPE_VERSION = "m5-mlkem-aes256gcm-v1"
EK_BUNDLE_VERSION = "m5-ek-bundle-v1"
MLKEM_HKDF_INFO_PREFIX = b"ipd-voting-system:mlkem-aes256gcm:v1"

AES_GCM_NONCE_BYTES = 12
AES_GCM_KEY_BYTES = 32
AES_GCM_TAG_BYTES = 16

_TRUST_CAPABILITY = object()
_PROCESS_ATTESTATION_KEY = os.urandom(32)


class PQCSecurityError(ValueError):
    """Raised when ML-KEM key authentication, encapsulation, or envelope decryption fails."""


@dataclass(frozen=True)
class _MLKEMSpec:
    name: str
    private_cls: Any
    public_cls: Any
    ek_bytes: int
    ct_bytes: int
    ss_bytes: int
    seed_bytes: int


KEM_SPECS: Dict[str, _MLKEMSpec] = {
    "ML-KEM-768": _MLKEMSpec(
        name="ML-KEM-768",
        private_cls=mlkem.MLKEM768PrivateKey,
        public_cls=mlkem.MLKEM768PublicKey,
        ek_bytes=1184,
        ct_bytes=1088,
        ss_bytes=32,
        seed_bytes=64,
    ),
    "ML-KEM-1024": _MLKEMSpec(
        name="ML-KEM-1024",
        private_cls=mlkem.MLKEM1024PrivateKey,
        public_cls=mlkem.MLKEM1024PublicKey,
        ek_bytes=1568,
        ct_bytes=1568,
        ss_bytes=32,
        seed_bytes=64,
    ),
}


def _get_spec(kem_alg: str) -> _MLKEMSpec:
    if kem_alg not in KEM_SPECS:
        raise PQCSecurityError(
            f"Unsupported ML-KEM algorithm '{kem_alg}'. Supported: {sorted(KEM_SPECS.keys())}"
        )
    return KEM_SPECS[kem_alg]


def _b64encode(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _b64decode(text: Any, field_name: str) -> bytes:
    if not isinstance(text, str) or not text:
        raise PQCSecurityError(f"Envelope field '{field_name}' must be a non-empty base64 string.")
    try:
        return base64.b64decode(text.encode("ascii"), validate=True)
    except Exception as exc:
        raise PQCSecurityError(f"Invalid base64 in field '{field_name}': {exc}") from exc


def compute_public_key_fingerprint(raw_ek_bytes: bytes) -> str:
    """Returns the lowercase SHA-256 hex digest of raw ML-KEM encapsulation key bytes."""
    if not isinstance(raw_ek_bytes, (bytes, bytearray)) or not raw_ek_bytes:
        raise PQCSecurityError("Encapsulation key bytes must be non-empty bytes.")
    return hashlib.sha256(bytes(raw_ek_bytes)).hexdigest()


def _compute_attestation_proof(
    kem_alg: str,
    raw_ek: bytes,
    auth_method: str,
    session_id: Optional[str],
    trust_digest: str,
) -> bytes:
    msg = json.dumps(
        {
            "kem_alg": kem_alg,
            "ek_sha256": compute_public_key_fingerprint(raw_ek),
            "auth_method": auth_method,
            "session_id": session_id,
            "trust_digest": trust_digest,
        },
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hmac.new(_PROCESS_ATTESTATION_KEY, msg, hashlib.sha256).digest()


@dataclass(frozen=True)
class AuthenticatedElectionPublicKey:
    """
    Verified election/tally ML-KEM public key.

    Direct construction is disallowed; instances must be produced via
    `authenticate_public_key_bytes()`, `load_authenticated_public_key_from_bundle()`,
    or `load_authenticated_public_key_from_file()`.
    """

    key_id: str
    kem_alg: str
    public_key: Any
    fingerprint_sha256: str
    auth_method: str
    session_id: Optional[str] = None
    _auth_token: Any = field(default=None, repr=False, compare=False)
    _trust_proof: bytes = field(default=b"", repr=False, compare=False)
    _pinned_fingerprint_sha256: Optional[str] = field(default=None, repr=False, compare=False)
    _bundle_canonical: Optional[bytes] = field(default=None, repr=False, compare=False)
    _bundle_signature: Optional[bytes] = field(default=None, repr=False, compare=False)
    _authority_verify_key: Any = field(default=None, repr=False, compare=False)

    def __post_init__(self) -> None:
        if self._auth_token is not _TRUST_CAPABILITY:
            raise PQCSecurityError(
                "AuthenticatedElectionPublicKey cannot be constructed directly; "
                "use authenticate_public_key_bytes() or load_authenticated_public_key_from_bundle()."
            )
        spec = _get_spec(self.kem_alg)
        if not isinstance(self.public_key, spec.public_cls):
            raise PQCSecurityError(
                f"Public key object does not match expected type for {self.kem_alg}."
            )
        if not self.key_id or not self.fingerprint_sha256:
            raise PQCSecurityError("Authenticated public key requires key_id and fingerprint_sha256.")

    def __repr__(self) -> str:
        return (
            f"AuthenticatedElectionPublicKey(kem_alg={self.kem_alg!r}, "
            f"key_id={self.key_id[:16]!r}, auth_method={self.auth_method!r}, "
            f"session_id={self.session_id!r})"
        )


def verify_authenticated_public_key(
    authenticated_public_key: AuthenticatedElectionPublicKey,
    session_id: Optional[str] = None,
    require_session_binding: bool = False,
) -> None:
    """
    Explicit encryption-boundary trust verification for an AuthenticatedElectionPublicKey.
    Re-verifies capability attestation, key fingerprint, underlying pin or authority
    signature, and session scope before encapsulation.
    """
    if not isinstance(authenticated_public_key, AuthenticatedElectionPublicKey):
        raise PQCSecurityError(
            "ML-KEM ballot encryption requires an AuthenticatedElectionPublicKey."
        )
    if getattr(authenticated_public_key, "_auth_token", None) is not _TRUST_CAPABILITY:
        raise PQCSecurityError("Public key lacks a valid authentication capability.")

    kem_alg = authenticated_public_key.kem_alg
    spec = _get_spec(kem_alg)
    pub_obj = authenticated_public_key.public_key
    if not isinstance(pub_obj, spec.public_cls):
        raise PQCSecurityError(f"Public key object does not match {kem_alg}.")

    raw_ek = pub_obj.public_bytes_raw()
    if len(raw_ek) != spec.ek_bytes:
        raise PQCSecurityError(f"Unexpected {kem_alg} public key byte length.")
    actual_fp = compute_public_key_fingerprint(raw_ek)
    if not hmac.compare_digest(actual_fp, authenticated_public_key.fingerprint_sha256):
        raise PQCSecurityError("Authenticated public key fingerprint mismatch.")
    if not hmac.compare_digest(actual_fp, authenticated_public_key.key_id):
        raise PQCSecurityError("Authenticated public key key_id mismatch.")

    auth_method = authenticated_public_key.auth_method
    key_session = authenticated_public_key.session_id

    if auth_method == "pinned_sha256":
        pinned = getattr(authenticated_public_key, "_pinned_fingerprint_sha256", None)
        if not isinstance(pinned, str) or not hmac.compare_digest(actual_fp, pinned):
            raise PQCSecurityError("Pinned SHA-256 verification failed at encryption boundary.")
        trust_digest = pinned
    elif isinstance(auth_method, str) and auth_method.startswith("signed_bundle:"):
        verify_key = getattr(authenticated_public_key, "_authority_verify_key", None)
        canonical = getattr(authenticated_public_key, "_bundle_canonical", None)
        signature = getattr(authenticated_public_key, "_bundle_signature", None)
        if verify_key is None or not isinstance(canonical, bytes) or not isinstance(signature, bytes):
            raise PQCSecurityError("Signed bundle verification evidence missing at encryption boundary.")
        expected_sig_alg = _signing_alg_label(verify_key)
        if auth_method != f"signed_bundle:{expected_sig_alg}":
            raise PQCSecurityError("Signed bundle algorithm mismatch at encryption boundary.")
        try:
            verify_key.verify(signature, canonical)
        except Exception as exc:
            raise PQCSecurityError(
                "Authority signature verification failed at encryption boundary."
            ) from exc
        trust_digest = hashlib.sha256(canonical + signature).hexdigest()
    else:
        raise PQCSecurityError(f"Unsupported public key authentication method '{auth_method}'.")

    expected_proof = _compute_attestation_proof(
        kem_alg=kem_alg,
        raw_ek=raw_ek,
        auth_method=auth_method,
        session_id=key_session,
        trust_digest=trust_digest,
    )
    actual_proof = getattr(authenticated_public_key, "_trust_proof", b"")
    if not isinstance(actual_proof, bytes) or not hmac.compare_digest(actual_proof, expected_proof):
        raise PQCSecurityError("Authenticated public key attestation failed at encryption boundary.")

    if require_session_binding and not key_session:
        raise PQCSecurityError(
            "A session-specific authenticated ML-KEM public key is required."
        )
    if key_session is not None:
        if session_id is None or key_session != session_id:
            raise PQCSecurityError(
                f"Authenticated key is bound to session '{key_session}', "
                f"cannot encrypt for '{session_id}'."
            )


def validate_mlkem_public_key_bytes(raw_or_pem: bytes, kem_alg: str = DEFAULT_MLKEM_ALG) -> Tuple[Any, bytes]:
    """
    Parses and validates a FIPS 203 ML-KEM encapsulation key (raw bytes or SPKI PEM).
    Enforces byte-length and modulus (q=3329) checks via the underlying OpenSSL backend.
    """
    spec = _get_spec(kem_alg)
    if not isinstance(raw_or_pem, (bytes, bytearray)):
        raise PQCSecurityError("Public key input must be bytes.")
    data = bytes(raw_or_pem)

    try:
        if b"-----BEGIN PUBLIC KEY-----" in data:
            pub_obj = serialization.load_pem_public_key(data)
            if not isinstance(pub_obj, spec.public_cls):
                raise PQCSecurityError(f"PEM public key is not {kem_alg}.")
            raw_bytes = pub_obj.public_bytes_raw()
        else:
            if len(data) != spec.ek_bytes:
                raise PQCSecurityError(
                    f"Invalid {kem_alg} encapsulation key length: expected {spec.ek_bytes} bytes, got {len(data)}."
                )
            pub_obj = spec.public_cls.from_public_bytes(data)
            raw_bytes = data
    except PQCSecurityError:
        raise
    except Exception as exc:
        raise PQCSecurityError(f"Invalid {kem_alg} public key: {exc}") from exc

    if len(raw_bytes) != spec.ek_bytes:
        raise PQCSecurityError(f"Unexpected {kem_alg} raw public key length {len(raw_bytes)}.")
    return pub_obj, raw_bytes


def authenticate_public_key_bytes(
    raw_or_pem: bytes,
    expected_fingerprint_sha256: str,
    kem_alg: str = DEFAULT_MLKEM_ALG,
    session_id: Optional[str] = None,
    require_session_binding: bool = False,
) -> AuthenticatedElectionPublicKey:
    """
    Authenticates an ML-KEM public key using an explicit pinned SHA-256 fingerprint
    of its raw FIPS 203 encapsulation key bytes.
    """
    if require_session_binding and not session_id:
        raise PQCSecurityError("Session binding is required: session_id must be provided.")
    if not isinstance(expected_fingerprint_sha256, str) or len(expected_fingerprint_sha256.strip()) != 64:
        raise PQCSecurityError("expected_fingerprint_sha256 must be a 64-character hex SHA-256 digest.")
    expected_fp = expected_fingerprint_sha256.strip().lower()
    try:
        bytes.fromhex(expected_fp)
    except ValueError as exc:
        raise PQCSecurityError("expected_fingerprint_sha256 must be valid hex.") from exc

    pub_obj, raw_bytes = validate_mlkem_public_key_bytes(raw_or_pem, kem_alg=kem_alg)
    actual_fp = compute_public_key_fingerprint(raw_bytes)
    if not hmac.compare_digest(actual_fp, expected_fp):
        raise PQCSecurityError("ML-KEM public key failed SHA-256 fingerprint authentication.")

    auth_method = "pinned_sha256"
    proof = _compute_attestation_proof(
        kem_alg=kem_alg,
        raw_ek=raw_bytes,
        auth_method=auth_method,
        session_id=session_id,
        trust_digest=expected_fp,
    )
    return AuthenticatedElectionPublicKey(
        key_id=actual_fp,
        kem_alg=kem_alg,
        public_key=pub_obj,
        fingerprint_sha256=actual_fp,
        auth_method=auth_method,
        session_id=session_id,
        _auth_token=_TRUST_CAPABILITY,
        _trust_proof=proof,
        _pinned_fingerprint_sha256=expected_fp,
    )


def _signing_alg_label(key_obj: Any) -> str:
    if isinstance(key_obj, (ed25519.Ed25519PrivateKey, ed25519.Ed25519PublicKey)):
        return "Ed25519"
    if isinstance(key_obj, (mldsa.MLDSA44PrivateKey, mldsa.MLDSA44PublicKey)):
        return "ML-DSA-44"
    if isinstance(key_obj, (mldsa.MLDSA65PrivateKey, mldsa.MLDSA65PublicKey)):
        return "ML-DSA-65"
    if isinstance(key_obj, (mldsa.MLDSA87PrivateKey, mldsa.MLDSA87PublicKey)):
        return "ML-DSA-87"
    raise PQCSecurityError(
        "Authority signing/verification key must be Ed25519 or ML-DSA (44/65/87)."
    )


def create_signed_public_key_bundle(
    public_key: Any,
    signing_private_key: Any,
    kem_alg: str = DEFAULT_MLKEM_ALG,
    session_id: Optional[str] = None,
) -> str:
    """
    Signs an election/tally ML-KEM public key with an Election Authority signing key
    (Ed25519 or ML-DSA) so voters/API nodes can authenticate the encapsulation key.
    """
    spec = _get_spec(kem_alg)
    if not isinstance(public_key, spec.public_cls):
        raise PQCSecurityError(f"public_key must be an instance of {spec.public_cls.__name__}.")
    sig_alg = _signing_alg_label(signing_private_key)
    raw_ek = public_key.public_bytes_raw()
    fp = compute_public_key_fingerprint(raw_ek)

    payload = {
        "version": EK_BUNDLE_VERSION,
        "kem_alg": kem_alg,
        "key_id": fp,
        "public_key_b64": _b64encode(raw_ek),
        "session_id": session_id,
    }
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    signature = signing_private_key.sign(canonical)
    bundle = {
        "payload": payload,
        "sig_alg": sig_alg,
        "signature_b64": _b64encode(signature),
    }
    return json.dumps(bundle, sort_keys=True, separators=(",", ":"))


def load_authenticated_public_key_from_bundle(
    bundle_data: str | Dict[str, Any],
    authority_verify_key: Any,
    expected_session_id: Optional[str] = None,
    require_session_binding: bool = False,
) -> AuthenticatedElectionPublicKey:
    """
    Verifies a signed ML-KEM public-key bundle against the trusted Election Authority
    verification key and returns an `AuthenticatedElectionPublicKey`.
    """
    if isinstance(bundle_data, str):
        try:
            bundle = json.loads(bundle_data)
        except json.JSONDecodeError as exc:
            raise PQCSecurityError(f"Malformed public-key bundle JSON: {exc}") from exc
    elif isinstance(bundle_data, dict):
        bundle = bundle_data
    else:
        raise PQCSecurityError("bundle_data must be a JSON string or dict.")

    if not isinstance(bundle, dict) or not {"payload", "sig_alg", "signature_b64"}.issubset(bundle.keys()):
        raise PQCSecurityError("Public-key bundle missing required fields.")

    payload = bundle["payload"]
    if not isinstance(payload, dict) or payload.get("version") != EK_BUNDLE_VERSION:
        raise PQCSecurityError("Unsupported or invalid public-key bundle version.")

    expected_sig_alg = _signing_alg_label(authority_verify_key)
    if bundle.get("sig_alg") != expected_sig_alg:
        raise PQCSecurityError(
            f"Bundle signature algorithm '{bundle.get('sig_alg')}' does not match verify key '{expected_sig_alg}'."
        )

    signature = _b64decode(bundle.get("signature_b64"), "signature_b64")
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    try:
        authority_verify_key.verify(signature, canonical)
    except InvalidSignature as exc:
        raise PQCSecurityError("Election public-key bundle signature verification failed.") from exc
    except Exception as exc:
        raise PQCSecurityError(f"Election public-key bundle verification error: {exc}") from exc

    kem_alg = payload.get("kem_alg")
    if not isinstance(kem_alg, str):
        raise PQCSecurityError("Missing kem_alg in public-key bundle.")

    bundle_session = payload.get("session_id")
    if bundle_session is not None and (not isinstance(bundle_session, str) or not bundle_session):
        raise PQCSecurityError("Invalid session_id in public-key bundle.")
    if (require_session_binding or expected_session_id is not None) and not bundle_session:
        raise PQCSecurityError(
            "Public-key bundle is not bound to a session, but session binding is required."
        )
    if expected_session_id is not None and bundle_session != expected_session_id:
        raise PQCSecurityError(
            f"Public-key bundle is scoped to session '{bundle_session}', not '{expected_session_id}'."
        )

    raw_ek = _b64decode(payload.get("public_key_b64"), "public_key_b64")
    pub_obj, validated_raw = validate_mlkem_public_key_bytes(raw_ek, kem_alg=kem_alg)
    actual_fp = compute_public_key_fingerprint(validated_raw)
    if not isinstance(payload.get("key_id"), str) or not hmac.compare_digest(actual_fp, payload["key_id"]):
        raise PQCSecurityError("Public-key bundle key_id does not match encapsulated key digest.")

    auth_method = f"signed_bundle:{expected_sig_alg}"
    trust_digest = hashlib.sha256(canonical + signature).hexdigest()
    proof = _compute_attestation_proof(
        kem_alg=kem_alg,
        raw_ek=validated_raw,
        auth_method=auth_method,
        session_id=bundle_session,
        trust_digest=trust_digest,
    )
    return AuthenticatedElectionPublicKey(
        key_id=actual_fp,
        kem_alg=kem_alg,
        public_key=pub_obj,
        fingerprint_sha256=actual_fp,
        auth_method=auth_method,
        session_id=bundle_session,
        _auth_token=_TRUST_CAPABILITY,
        _trust_proof=proof,
        _bundle_canonical=canonical,
        _bundle_signature=signature,
        _authority_verify_key=authority_verify_key,
    )


def load_authenticated_public_key_from_file(
    path: Path | str,
    expected_fingerprint_sha256: Optional[str] = None,
    authority_verify_key: Any = None,
    kem_alg: str = DEFAULT_MLKEM_ALG,
    expected_session_id: Optional[str] = None,
    require_session_binding: bool = False,
) -> AuthenticatedElectionPublicKey:
    """
    Loads an election ML-KEM public key from disk and requires explicit authentication
    via either `authority_verify_key` (for a signed bundle) or `expected_fingerprint_sha256`.
    """
    file_path = Path(path)
    if not file_path.is_file():
        raise PQCSecurityError(f"Election public key file not found: {file_path}")
    data = file_path.read_bytes()

    if authority_verify_key is not None:
        return load_authenticated_public_key_from_bundle(
            data.decode("utf-8"),
            authority_verify_key=authority_verify_key,
            expected_session_id=expected_session_id,
            require_session_binding=require_session_binding,
        )
    if expected_fingerprint_sha256 is not None:
        return authenticate_public_key_bytes(
            data,
            expected_fingerprint_sha256=expected_fingerprint_sha256,
            kem_alg=kem_alg,
            session_id=expected_session_id,
            require_session_binding=require_session_binding,
        )
    raise PQCSecurityError(
        "Refusing unauthenticated election public key: supply authority_verify_key or expected_fingerprint_sha256."
    )


def generate_election_keypair(kem_alg: str = DEFAULT_MLKEM_ALG) -> Tuple[Any, bytes, str]:
    """
    Generates a fresh NIST FIPS 203 ML-KEM keypair for an election authority.

    Returns:
        (private_key, raw_public_key_bytes, fingerprint_sha256)
    Keep `private_key` strictly outside PostgreSQL, source files, and logs.
    """
    spec = _get_spec(kem_alg)
    private_key = spec.private_cls.generate()
    raw_public = private_key.public_key().public_bytes_raw()
    fingerprint = compute_public_key_fingerprint(raw_public)
    return private_key, raw_public, fingerprint


def save_tally_private_key_pem(
    private_key: Any,
    path: Path | str,
    password: Optional[bytes] = None,
) -> None:
    """
    Writes an ML-KEM tally private key as PKCS#8 PEM to an external file (outside DB/repo).
    """
    if not isinstance(private_key, (mlkem.MLKEM768PrivateKey, mlkem.MLKEM1024PrivateKey)):
        raise PQCSecurityError("private_key must be an MLKEM768PrivateKey or MLKEM1024PrivateKey.")
    encryption = (
        serialization.BestAvailableEncryption(password)
        if password is not None
        else serialization.NoEncryption()
    )
    pem_bytes = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=encryption,
    )
    out_path = Path(path)
    out_path.write_bytes(pem_bytes)
    try:
        os.chmod(out_path, 0o600)
    except OSError:
        pass


def load_tally_private_key(
    source: bytes | str | Path,
    password: Optional[bytes] = None,
    kem_alg: Optional[str] = None,
) -> Any:
    """
    Loads an ML-KEM tally private key from an external PEM/DER buffer, file path, or 64-byte FIPS 203 seed.
    """
    if isinstance(source, Path) or (isinstance(source, str) and "-----BEGIN " not in source):
        file_path = Path(source)
        if not file_path.is_file():
            raise PQCSecurityError(f"Tally private key file not found: {file_path}")
        raw_data = file_path.read_bytes()
    elif isinstance(source, str):
        raw_data = source.encode("utf-8")
    elif isinstance(source, (bytes, bytearray)):
        raw_data = bytes(source)
    else:
        raise PQCSecurityError("Unsupported private key source type.")

    try:
        if b"-----BEGIN " in raw_data:
            key_obj = serialization.load_pem_private_key(raw_data, password=password)
        elif kem_alg is not None and len(raw_data) == _get_spec(kem_alg).seed_bytes:
            key_obj = _get_spec(kem_alg).private_cls.from_seed_bytes(raw_data)
        else:
            key_obj = serialization.load_der_private_key(raw_data, password=password)
    except PQCSecurityError:
        raise
    except Exception as exc:
        raise PQCSecurityError(f"Failed to load ML-KEM private key: {exc}") from exc

    if not isinstance(key_obj, (mlkem.MLKEM768PrivateKey, mlkem.MLKEM1024PrivateKey)):
        raise PQCSecurityError("Loaded private key is not an ML-KEM private key.")
    if kem_alg is not None and not isinstance(key_obj, _get_spec(kem_alg).private_cls):
        raise PQCSecurityError(f"Loaded private key does not match {kem_alg}.")
    return key_obj


def _private_key_kem_alg(private_key: Any) -> str:
    for alg_name, spec in KEM_SPECS.items():
        if isinstance(private_key, spec.private_cls):
            return alg_name
    raise PQCSecurityError("Unsupported ML-KEM private key type.")


def derive_aes256gcm_key(shared_secret: bytes, kem_alg: str, key_id: str) -> bytes:
    """
    Derives a 256-bit (32-byte) AES-256-GCM symmetric key from an ML-KEM shared secret
    using HKDF-SHA256 with explicit algorithm and key-ID domain separation.
    """
    _get_spec(kem_alg)
    if not isinstance(shared_secret, (bytes, bytearray)) or len(shared_secret) != 32:
        raise PQCSecurityError("ML-KEM shared secret must be exactly 32 bytes.")
    if not key_id:
        raise PQCSecurityError("key_id is required for HKDF domain separation.")

    info = MLKEM_HKDF_INFO_PREFIX + b"|" + kem_alg.encode("utf-8") + b"|" + key_id.encode("utf-8")
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=AES_GCM_KEY_BYTES,
        salt=None,
        info=info,
    )
    return hkdf.derive(bytes(shared_secret))


def _build_envelope_aad(
    version: str,
    mode: str,
    kem_alg: str,
    key_id: str,
    kem_ciphertext: bytes,
    session_id: Optional[str],
) -> bytes:
    """Builds canonical Associated Authenticated Data binding envelope metadata and session_id."""
    aad_obj = {
        "aead": "AES-256-GCM",
        "kdf": "HKDF-SHA256",
        "kem_alg": kem_alg,
        "kem_ciphertext_sha256": hashlib.sha256(kem_ciphertext).hexdigest(),
        "key_id": key_id,
        "mode": mode,
        "session_id": session_id or "",
        "version": version,
    }
    return json.dumps(aad_obj, sort_keys=True, separators=(",", ":")).encode("utf-8")


def encrypt_ballot_mlkem(
    vote_data: str,
    authenticated_public_key: AuthenticatedElectionPublicKey,
    session_id: Optional[str] = None,
    require_session_binding: bool = False,
) -> str:
    """
    Establishes fresh shared key material via ML-KEM encapsulation against an authenticated
    election public key, derives a 256-bit AES-GCM key with HKDF-SHA256, encrypts the
    M3-encoded vote data, and returns a versioned JSON ciphertext envelope.
    """
    verify_authenticated_public_key(
        authenticated_public_key,
        session_id=session_id,
        require_session_binding=require_session_binding,
    )
    if not isinstance(vote_data, str) or not vote_data:
        raise PQCSecurityError("vote_data must be a non-empty string.")

    effective_session = session_id if session_id is not None else authenticated_public_key.session_id
    kem_alg = authenticated_public_key.kem_alg
    key_id = authenticated_public_key.key_id

    shared_secret, kem_ciphertext = authenticated_public_key.public_key.encapsulate()
    aes_key = derive_aes256gcm_key(shared_secret, kem_alg=kem_alg, key_id=key_id)
    nonce = os.urandom(AES_GCM_NONCE_BYTES)
    aad = _build_envelope_aad(
        version=ENVELOPE_VERSION,
        mode=CRYPTO_MODE_MLKEM_AES256GCM,
        kem_alg=kem_alg,
        key_id=key_id,
        kem_ciphertext=kem_ciphertext,
        session_id=effective_session,
    )
    ciphertext = AESGCM(aes_key).encrypt(nonce, vote_data.encode("utf-8"), aad)

    envelope = {
        "version": ENVELOPE_VERSION,
        "mode": CRYPTO_MODE_MLKEM_AES256GCM,
        "kem_alg": kem_alg,
        "kdf": "HKDF-SHA256",
        "aead": "AES-256-GCM",
        "key_id": key_id,
        "kem_ciphertext": _b64encode(kem_ciphertext),
        "nonce": _b64encode(nonce),
        "ciphertext": _b64encode(ciphertext),
    }
    return json.dumps(envelope, sort_keys=True, separators=(",", ":"))


def parse_mlkem_envelope(envelope_payload: str | Dict[str, Any]) -> Dict[str, Any]:
    """
    Validates and decodes a versioned M5 ML-KEM ciphertext envelope.
    Explicitly rejects legacy Fernet or unversioned payloads (no silent fallback).
    """
    if isinstance(envelope_payload, str):
        try:
            env = json.loads(envelope_payload)
        except json.JSONDecodeError as exc:
            raise PQCSecurityError(f"Payload is not a valid M5 ML-KEM JSON envelope: {exc}") from exc
    elif isinstance(envelope_payload, dict):
        env = dict(envelope_payload)
    else:
        raise PQCSecurityError("Envelope payload must be a JSON string or dict.")

    if not isinstance(env, dict):
        raise PQCSecurityError("Envelope payload must decode to a JSON object.")

    required = {
        "version",
        "mode",
        "kem_alg",
        "kdf",
        "aead",
        "key_id",
        "kem_ciphertext",
        "nonce",
        "ciphertext",
    }
    if not required.issubset(env.keys()):
        raise PQCSecurityError("Envelope missing required fields.")

    if env.get("version") != ENVELOPE_VERSION:
        raise PQCSecurityError(f"Unsupported envelope version '{env.get('version')}'.")
    if env.get("mode") != CRYPTO_MODE_MLKEM_AES256GCM:
        raise PQCSecurityError(f"Invalid crypto mode '{env.get('mode')}' for ML-KEM envelope.")
    if env.get("kdf") != "HKDF-SHA256":
        raise PQCSecurityError(f"Unsupported KDF '{env.get('kdf')}' in ML-KEM envelope.")
    if env.get("aead") != "AES-256-GCM":
        raise PQCSecurityError(f"Unsupported AEAD '{env.get('aead')}' in ML-KEM envelope.")

    kem_alg = env.get("kem_alg")
    spec = _get_spec(kem_alg)

    key_id = env.get("key_id")
    if not isinstance(key_id, str) or len(key_id) != 64:
        raise PQCSecurityError("Envelope key_id must be a 64-character SHA-256 hex digest.")

    kem_ciphertext = _b64decode(env.get("kem_ciphertext"), "kem_ciphertext")
    if len(kem_ciphertext) != spec.ct_bytes:
        raise PQCSecurityError(
            f"Invalid {kem_alg} ciphertext length: expected {spec.ct_bytes}, got {len(kem_ciphertext)}."
        )

    nonce = _b64decode(env.get("nonce"), "nonce")
    if len(nonce) != AES_GCM_NONCE_BYTES:
        raise PQCSecurityError(
            f"Invalid AES-256-GCM nonce length: expected {AES_GCM_NONCE_BYTES}, got {len(nonce)}."
        )

    ciphertext = _b64decode(env.get("ciphertext"), "ciphertext")
    if len(ciphertext) < AES_GCM_TAG_BYTES:
        raise PQCSecurityError("AES-256-GCM ciphertext is shorter than authentication tag.")

    return {
        "version": env["version"],
        "mode": env["mode"],
        "kem_alg": kem_alg,
        "kdf": env["kdf"],
        "aead": env["aead"],
        "key_id": key_id,
        "kem_ciphertext": kem_ciphertext,
        "nonce": nonce,
        "ciphertext": ciphertext,
    }


def decrypt_ballot_mlkem(
    envelope_payload: str | Dict[str, Any],
    private_key: Any,
    session_id: Optional[str] = None,
) -> str:
    """
    Authorized tallying decryption path:
    Decapsulates the ML-KEM ciphertext using the external private key, derives the
    AES-256-GCM key via HKDF-SHA256, verifies AAD & GCM tag, and returns the M3 encoded choice bits.
    """
    parsed = parse_mlkem_envelope(envelope_payload)
    key_alg = _private_key_kem_alg(private_key)
    if key_alg != parsed["kem_alg"]:
        raise PQCSecurityError(
            f"Private key algorithm '{key_alg}' does not match envelope '{parsed['kem_alg']}'."
        )

    expected_key_id = compute_public_key_fingerprint(private_key.public_key().public_bytes_raw())
    if not hmac.compare_digest(expected_key_id, parsed["key_id"]):
        raise PQCSecurityError("Private key fingerprint does not match envelope key_id.")

    try:
        shared_secret = private_key.decapsulate(parsed["kem_ciphertext"])
    except Exception as exc:
        raise PQCSecurityError(f"ML-KEM decapsulation failed: {exc}") from exc

    aes_key = derive_aes256gcm_key(
        shared_secret,
        kem_alg=parsed["kem_alg"],
        key_id=parsed["key_id"],
    )
    aad = _build_envelope_aad(
        version=parsed["version"],
        mode=parsed["mode"],
        kem_alg=parsed["kem_alg"],
        key_id=parsed["key_id"],
        kem_ciphertext=parsed["kem_ciphertext"],
        session_id=session_id,
    )
    try:
        plaintext_bytes = AESGCM(aes_key).decrypt(parsed["nonce"], parsed["ciphertext"], aad)
        return plaintext_bytes.decode("utf-8")
    except InvalidTag as exc:
        raise PQCSecurityError("AES-256-GCM authentication failed during ballot decryption.") from exc
    except Exception as exc:
        raise PQCSecurityError(f"Ballot decryption failed: {exc}") from exc
