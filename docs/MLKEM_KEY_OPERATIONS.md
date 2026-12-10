# ML-KEM Key Operations (M5 Prototype Procedure)

This runbook documents the operational lifecycle for M5 post-quantum key-establishment keys (`mlkem_aes256gcm` mode) based on [voting/pqc_mlkem.py](../voting/pqc_mlkem.py), [api.py](../api.py), [voting/voting_engine.py](../voting/voting_engine.py), [voting/postgres_db.py](../voting/postgres_db.py), and [tally_cli.py](../tally_cli.py).

> [!WARNING]
> **Prototype Key Custody Disclaimer**
> This file-based procedure uses local PKCS#8 PEM files, passphrases, and filesystem permissions. It is **not** Hardware Security Module (HSM) custody, hardware-backed KMS wrapping, or production multi-party threshold key management.

> [!IMPORTANT]
> **Strict Key-Separation Rules**
> - **Never store ML-KEM private decapsulation keys or ML-DSA signing private keys in PostgreSQL** (`ballots`, `audit_ledger`, `security_audit_log`, etc.), **in source control**, or **in the `api.py` runtime process/environment**.
> - **One key per session (no mid-session rotation):** `VotingEngine.tally_mlkem_session()` accepts a single `private_key` per `session_id` (`decrypt_ballot_mlkem()` verifies the envelope `key_id` against that key's SHA-256 fingerprint), and `api.py` maps each `session_id` to one signed bundle path. Rotating a session's ML-KEM key mid-session is **unsupported** and would prevent tallying earlier ballots in that session.
> - **Use ML-DSA for post-quantum bundle signatures:** Although `create_signed_public_key_bundle()` also accepts `Ed25519`, use NIST FIPS 204 **ML-DSA** (`MLDSA44`, `MLDSA65`, or `MLDSA87`) for post-quantum authentication of election public-key bundles.

---

## 1. Prerequisites & Authority Signing Key (ML-DSA)

Maintain an offline Election Authority ML-DSA signing keypair (separate from per-session ML-KEM keys):

1. Generate an ML-DSA signing keypair (for example, `MLDSA65PrivateKey.generate()` from `cryptography.hazmat.primitives.asymmetric.mldsa`) on an offline administration host.
2. Keep the ML-DSA **private** signing key offline (outside PostgreSQL, the Git repository, and the `api.py` server).
3. Export only the ML-DSA **public** verification key as SubjectPublicKeyInfo PEM (`authority_pub.pem`) for deployment to the API host (`MLKEM_AUTHORITY_VERIFY_KEY_PATH`).

---

## 2. Creating a Session ML-KEM Keypair

Each voting session in `mlkem_aes256gcm` mode requires its own dedicated ML-KEM keypair (`ML-KEM-768` default, or `ML-KEM-1024`):

1. On the offline key-ceremony / tally administration host (never on the database host or inside the repository working tree), generate the session keypair using `generate_election_keypair()` in [voting/pqc_mlkem.py](../voting/pqc_mlkem.py):
   ```python
   from voting.pqc_mlkem import generate_election_keypair

   private_key, raw_public_bytes, fingerprint_sha256 = generate_election_keypair("ML-KEM-768")
   ```
2. Record `fingerprint_sha256` (also used as `key_id` in envelopes and signed bundles) in the session's operational log for verification.

---

## 3. Protecting and Backing Up the Private Key

1. **Encrypted external file storage:** Write the ML-KEM private key outside the repository and outside PostgreSQL using `save_tally_private_key_pem(private_key, path, password=...)`:
   ```python
   from pathlib import Path
   from voting.pqc_mlkem import save_tally_private_key_pem

   save_tally_private_key_pem(
       private_key,
       Path("/secure/offline-keys/<SESSION_ID>.sk.pem"),
       password=passphrase_bytes,
   )
   ```
   - When `password` is supplied, `save_tally_private_key_pem()` encrypts the PKCS#8 PEM using `serialization.BestAvailableEncryption(password)` and sets `0o600` file permissions (best-effort on the host OS).
   - Never log or print `private_key.private_bytes_raw()` (the 64-byte FIPS 203 `(d || z)` seed) or passphrases.
2. **Offline backup:** Store a redundant copy of the passphrase-encrypted PKCS#8 PEM file on encrypted offline media separate from PostgreSQL backups (see [BACKUP_RESTORE.md](BACKUP_RESTORE.md)), and store the recovery passphrase separately from the PEM file. Database backup operators (`voting_backup`) must not have access to the ML-KEM private key.

---

## 4. Signing & Distributing the Public Bundle and API Registry

1. **Create a session-scoped signed bundle:** Sign the ML-KEM public key together with `session_id` using the offline ML-DSA authority private key:
   ```python
   from voting.pqc_mlkem import create_signed_public_key_bundle

   bundle_json = create_signed_public_key_bundle(
       private_key.public_key(),
       authority_mldsa_private_key,
       kem_alg="ML-KEM-768",
       session_id="<SESSION_ID>",
   )
   ```
   This produces an `m5-ek-bundle-v1` JSON document binding `kem_alg`, `key_id` (SHA-256 of raw `ek`), `public_key_b64`, and `session_id` under the ML-DSA signature (`sig_alg`, `signature_b64`).
2. **Distribute only public artifacts to the API host:** Copy `<SESSION_ID>.bundle.json` and `authority_pub.pem` to a read-only server directory on the API host. Do **not** copy `<SESSION_ID>.sk.pem` or `authority_mldsa_private_key` to the API host.
3. **Update the server-side session registry:** Add an exact `session_id` entry to the JSON registry referenced by `MLKEM_SESSION_REGISTRY_PATH` (paths may be absolute or relative to the registry file's parent directory):
   ```json
   {
     "SESS-2026-01": "bundles/SESS-2026-01.bundle.json"
   }
   ```
4. **Configure and start `api.py`:**
   - `VOTING_CRYPTO_MODE=mlkem_aes256gcm`
   - `MLKEM_SESSION_REGISTRY_PATH=/etc/ipd-voting/mlkem_session_registry.json`
   - `MLKEM_AUTHORITY_VERIFY_KEY_PATH=/etc/ipd-voting/authority_pub.pem`
   - `DATABASE_URL=...` (configured with the `voting_app` runtime role per [DATABASE_ROLES.md](DATABASE_ROLES.md))
   - At startup, `create_default_engine()` in [api.py](../api.py) builds `mlkem_public_key_provider(session_id)` and initializes `VotingEngine` with `mlkem_require_session_key=True` and `auth_key_provider=None`.
   - Any missing session, missing bundle file, invalid ML-DSA signature, unscoped bundle, bundle scoped to a different session, or private key accidentally supplied to `MLKEM_AUTHORITY_VERIFY_KEY_PATH` fails closed with `MLKEMSecurityError` (never falling back to `bb84_fernet`).

---

## 5. Authorized Offline Tallying

Once voting closes and the session is transitioned to `COMPLETED`:

1. On the authorized offline tally host (with access to the external `<SESSION_ID>.sk.pem` and read access to the PostgreSQL database), run [tally_cli.py](../tally_cli.py):
   ```bash
   python tally_cli.py <SESSION_ID> --private-key-file /secure/offline-keys/<SESSION_ID>.sk.pem --prompt-password
   ```
   *(For non-`COMPLETED` test/inspection sessions only, `--allow-incomplete` sets `require_completed=False`.)*
2. Internally, `tally_cli.py`:
   - Loads the external key with `load_tally_private_key()` (never writing it to the DB or logs).
   - Calls `VotingEngine.tally_mlkem_session()`, which reads encrypted envelopes via `PostgresVotingRepository.get_session_ballots(session_id)`.
   - Decrypts each `m5-mlkem-aes256gcm-v1` envelope via `decrypt_ballot_mlkem(payload, private_key=private_key, session_id=session_id)` (verifying `key_id`, `kem_alg`, ML-KEM decapsulation, HKDF-SHA256 derivation, and AES-256-GCM tag + `session_id` AAD).
   - Decodes M3 bitstrings via `decode_choice()` and prints only aggregate `{session_id, crypto_mode, total_ballots, counts}` JSON to stdout.

---

## 6. Retiring a Session Key

1. **Disable further ballot encryption for the session:** Ensure the session is `COMPLETED` in PostgreSQL and remove the `<SESSION_ID>` entry from the API server's `MLKEM_SESSION_REGISTRY_PATH` (and restart/reload `api.py`), along with the public `<SESSION_ID>.bundle.json` file once no longer needed.
2. **Certify before key destruction:** Complete authorized tallying (`tally_cli.py`) and administrative certification (`POST /admin/sessions/{session_id}/certify`) before destroying the private key.
3. **Destroy private key material after audit/hold window:** After any required certification, audit/re-tally window, and `legal_hold` checks (see [BACKUP_RESTORE.md](BACKUP_RESTORE.md)) have cleared, securely delete the external `<SESSION_ID>.sk.pem` file and its offline backups. Once all copies of the ML-KEM private key are destroyed, ciphertext envelopes in `ballots` and `audit_ledger` remain cryptographically unreadable until scheduled pruning (`prune_retained_data()`).
