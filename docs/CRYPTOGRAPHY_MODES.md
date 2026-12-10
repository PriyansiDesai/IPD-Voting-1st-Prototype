# Cryptography Modes & M5 ML-KEM Architecture

This repository supports **two explicit, independent ballot-encryption modes** (`VotingEngine(..., crypto_mode=...)` and `VOTING_CRYPTO_MODE`). There is **no silent fallback** between modes, and key material from the two modes is **never combined**.

## Mode Comparison

| Aspect | `bb84_fernet` (M2–M4 Default) | `mlkem_aes256gcm` (M5 Post-Quantum Key Establishment) |
| :--- | :--- | :--- |
| **Key Establishment** | Simulated BB84 QKD (`voting/core/vol2_bb84.py`) on Qiskit `AerSimulator` + in-memory `WegmanCarterMAC` (`voting/classical_channel.py`) | **NIST FIPS 203 ML-KEM** (`ML-KEM-768` default, or `ML-KEM-1024`) via `cryptography>=48.0.0` |
| **Key Derivation** | `HKDF-SHA256` (`voting/core/vol3_pqc.py`, `BALLOT_ENCRYPTION_INFO`) | `HKDF-SHA256` (`voting/pqc_mlkem.py`, `MLKEM_HKDF_INFO_PREFIX \| kem_alg \| key_id`) |
| **Ballot Encryption** | **Fernet** (`AES-128-CBC` + `HMAC-SHA256`, symmetric) | **AES-256-GCM** (256-bit symmetric AEAD with 96-bit nonce and AAD binding) |
| **PQC Status** | **Not PQC** and **not physical QKD** (software simulation + symmetric Fernet) | **ML-KEM** is NIST FIPS 203 post-quantum key establishment; **AES-256-GCM** is symmetric AEAD (not PQC) |
| **Stored Payload** | Hex-encoded Fernet token | Versioned JSON envelope (`m5-mlkem-aes256gcm-v1`) |
| **Private / Decryption Key** | Ephemeral per-vote BB84 key in prototype memory (`_prototype_keystore`) | Election ML-KEM decapsulation key kept **strictly outside PostgreSQL, source files, and logs** |

## NIST FIPS 203 Implementation & Errata Review

- **Library Choice:** `cryptography>=48.0.0` (verified on `cryptography 49.0.0` with `OpenSSL 4.0.1`), exposing `cryptography.hazmat.primitives.asymmetric.mlkem` (`MLKEM768PublicKey`/`PrivateKey` and `MLKEM1024PublicKey`/`PrivateKey`).
- **Why not pure-Python `kyber-py`?** `kyber-py` explicitly warns that it is not constant-time and unsuitable for production secret handling; `cryptography` delegates ML-KEM to a maintained, constant-time native backend.
- **FIPS 203 Errata Checks:** NIST tracks minor clarifications and potential updates for FIPS 203 in the CSRC *Errata (potential updates)* spreadsheet (`csrc.nist.gov/pubs/fips/203/final`). Key requirements enforced by our usage and backend include:
  - Encapsulation key byte-length checks (`1184` bytes for ML-KEM-768, `1568` bytes for ML-KEM-1024) and coefficient modulus checks ($q = 3329$ in `ByteDecode_12`).
  - Standard 64-byte `(d || z)` seed representation (`private_bytes_raw()` / `from_seed_bytes()`) and PKCS#8 PEM serialization.
  - Implicit rejection on tampered KEM ciphertexts during `decapsulate()`, followed by HKDF-SHA256 and AES-256-GCM tag verification.

## Key Authentication & Private-Key Protection

1. **Authenticated Election Public Key Required:** `mlkem_aes256gcm` refuses unauthenticated keys. Callers must provide an `AuthenticatedElectionPublicKey` verified via either:
   - An Election Authority digital signature (`Ed25519` or `ML-DSA-44/65/87`) over the key bundle (`m5-ek-bundle-v1`), or
   - An explicit SHA-256 fingerprint pin (`expected_fingerprint_sha256`).
2. **External Private Key:** The runtime API (`apps/api.py`) only loads the authenticated public key. The matching ML-KEM private key is never stored in PostgreSQL, source code, or logs, and is supplied externally only during authorized tallying (`VotingEngine.tally_mlkem_session` or `cli/tally_cli.py`).

## Versioned Ciphertext Envelope & PostgreSQL Schema

In `mlkem_aes256gcm` mode, `encrypt_ballot_mlkem()` outputs a canonical JSON string (`version = "m5-mlkem-aes256gcm-v1"`) containing:
- `version`, `mode`, `kem_alg`, `kdf`, `aead`, `key_id` (SHA-256 of raw `ek`),
- `kem_ciphertext` (base64 ML-KEM ciphertext),
- `nonce` (base64 12-byte random nonce), and
- `ciphertext` (base64 AES-256-GCM ciphertext + 16-byte authentication tag).

AES-256-GCM `associated_data` (AAD) binds `version`, `mode`, `kem_alg`, `key_id`, `SHA-256(kem_ciphertext)`, and `session_id` so ballots cannot be tampered with or transplanted across sessions.

Because `ballots.encrypted_vote_payload` and `audit_ledger.encrypted_vote_payload` in `voting/migrations/001_initial.sql` are PostgreSQL `TEXT NOT NULL` columns, they store the ~1.7 KB (ML-KEM-768) or ~2.3 KB (ML-KEM-1024) envelope without requiring a database schema migration.
