# QuantumVote — End-to-End System Design

**Status:** Living document, describing the system as of commit `29a108b` + this doc.
**Audience:** Everyone working on the project (backend, frontend, crypto, ops).
**Related docs:** [FRONTEND_PLAN.md](FRONTEND_PLAN.md) · [CRYPTOGRAPHY_MODES.md](CRYPTOGRAPHY_MODES.md) · [MLKEM_KEY_OPERATIONS.md](MLKEM_KEY_OPERATIONS.md) · [DATABASE_ROLES.md](DATABASE_ROLES.md) · [BACKUP_RESTORE.md](BACKUP_RESTORE.md) · [../README.md](../README.md)

> **Legend used throughout:** ✅ built and tested · 🟡 partial / prototype-only · 🔲 planned, not built

---

## Contents
1. [Purpose and scope](#1-purpose-and-scope)
2. [Actors](#2-actors)
3. [The whole stack](#3-the-whole-stack)
4. [Architecture](#4-architecture)
5. [Deployment topology and trust zones](#5-deployment-topology-and-trust-zones)
6. [End-to-end election lifecycle](#6-end-to-end-election-lifecycle)
7. [Vote casting, step by step](#7-vote-casting-step-by-step)
8. [Cryptography design](#8-cryptography-design)
9. [Data design](#9-data-design)
10. [API design](#10-api-design)
11. [Identity and access control](#11-identity-and-access-control)
12. [Security model](#12-security-model)
13. [Frontend](#13-frontend)
14. [Non-functional requirements](#14-non-functional-requirements)
15. [Environments, configuration and developer workflow](#15-environments-configuration-and-developer-workflow)
16. [Testing strategy](#16-testing-strategy)
17. [Known gaps](#17-known-gaps)
18. [Roadmap](#18-roadmap)
19. [Decisions log](#19-decisions-log)

---

## 1. Purpose and scope

**QuantumVote** (repository: IPD Voting) is a research prototype of an organisational e-voting system that explores **quantum and post-quantum techniques** for protecting ballots:

- **Quantum vote encoding:** each choice is encoded as bits and prepared as a qubit circuit (Qiskit).
- **Quantum key distribution:** a simulated **BB84** protocol with finite-key security analysis produces symmetric keys, and detects eavesdroppers through the bit error rate.
- **Post-quantum public-key encryption:** NIST **FIPS 203 ML-KEM** + AES-256-GCM, with election keys signed using **FIPS 204 ML-DSA**.
- **Tamper evidence:** a hash-linked ledger of encrypted ballots.
- **Election operations:** eligibility, one-vote-per-voter, idempotent submission, session lifecycle, certification, retention and legal hold.

### Scope of this document
It covers the full system: actors, every layer of the stack, the complete election process from setup to data deletion, the crypto and data designs, security, operations and the roadmap.

### Explicitly out of scope (prototype)
- Real quantum hardware or optical channels: BB84 is a software simulation.
- Anonymous / unlinkable ballots: the current design links ciphertexts to voters (section 12.4).
- HSM-grade key custody: keys are passphrase-protected files.
- Public/national elections: this targets internal organisational votes (board elections, policy approvals, funding choices).

---

## 2. Actors

| Actor | Who | What they do | Interface |
|---|---|---|---|
| **Voter** | Employee eligible for one or more sessions | Links identity once, views sessions, casts a ballot, keeps a receipt, verifies the vote, views results | Frontend → Voting API |
| **Election Administrator** | Election office staff (`admin` permission) | Creates sessions, opens and closes them, certifies, places legal holds, issues provisioning tokens | Frontend (admin area) → Voting API; `cli/admin_cli.py` |
| **Second Approver** | Another administrator | Co-approves **early closure** of a session (approver id + reason are required) | Voting API |
| **Election Authority / Key Custodian** | Holds offline signing keys | Runs the **key ceremony**: authority ML-DSA keypair, per-session ML-KEM keypairs, signed public-key bundles | `key_management_cli.py` on an **offline host** |
| **Tally Officer** | Authorised to decrypt | Runs the offline tally with the session's private key after closing | `cli/tally_cli.py` on an offline host |
| **DBA / Operations** | Platform team | Database roles, migrations, backups, restore tests, retention job | `voting/setup_db.py`, SQL, `pg_dump` |
| **Identity Provider (IdP)** | External OIDC service (e.g. Auth0, Keycloak, Azure AD) | Authenticates users; issues RS256 JWTs | OIDC / JWKS |
| **Auditor / Observer** | Internal audit | Verifies ledger integrity and the audit log | Admin ledger view; DB read access |

---

## 3. The whole stack

| Layer | Technology | Location in repo | Status |
|---|---|---|---|
| **Frontend (web UI)** | React 18, TypeScript, Vite 5, Tailwind CSS 3, React Router 6, Zustand, Recharts, Framer Motion, lucide-react | `frontend/` | 🟡 Phase 0 scaffold built; mock data only |
| **Frontend mock data** | JSON generated from the CSV dataset | `frontend/scripts/csv-to-json.mjs`, `frontend/src/mocks/data/` | ✅ |
| **Voting API** | Python 3.12, FastAPI, Uvicorn, Pydantic, PyJWT | `apps/api.py` | ✅ |
| **Provisioning API** | FastAPI (separate app and DB role) | `apps/provisioning_api.py` | ✅ |
| **Voting engine (domain core)** | Python | `voting/voting_engine.py` | ✅ |
| **Ballot encoding (M3)** | Qiskit circuit preparation | `voting/ballot_encoding.py` | ✅ |
| **BB84 QKD simulation (M2/M4)** | Qiskit + Qiskit Aer, finite-key bounds, Toeplitz hashing | `voting/core/vol2_bb84.py` | ✅ (simulation) |
| **Authenticated classical channel** | Wegman–Carter MAC over GF(2¹²⁸) | `voting/classical_channel.py` | ✅ (simulation) |
| **Symmetric ballot crypto (`bb84_fernet`)** | HKDF-SHA256 + Fernet (`cryptography`) | `voting/core/vol3_pqc.py` | ✅ |
| **Post-quantum ballot crypto (`mlkem_aes256gcm`)** | ML-KEM-768/1024 + HKDF-SHA256 + AES-256-GCM; ML-DSA / Ed25519 bundle signatures (`cryptography` ≥ 48) | `voting/pqc_mlkem.py` | ✅ |
| **Hash-linked ledger** | SHA-256 block chain | `voting/core/vol4_blockchain.py` | ✅ in-memory · 🟡 not hash-chained in PostgreSQL (section 17) |
| **Persistence** | PostgreSQL 14+, psycopg2 connection pool | `voting/postgres_db.py`, `voting/migrations/001–006` | ✅ |
| **Provisioning repository** | psycopg2, SHA-256 token hashes | `voting/admin_provisioning_repo.py` | ✅ |
| **CLIs** | argparse | `cli/admin_cli.py`, `cli/tally_cli.py`, `key_management_cli.py` | ✅ |
| **Identity** | External OIDC IdP, RS256 JWT, JWKS | config via env vars | 🔲 no IdP chosen or configured yet |
| **Synthetic data** | Python generator (seed 42) | `simulation/generate_synthetic_data.py`, `data/*.csv` | ✅ |
| **Tests** | pytest / unittest; PostgreSQL integration tests gated on `TEST_DATABASE_URL` | `tests/`, `test_key_management_cli.py` | ✅ 201 + 11 passing |
| **Hosting / CI / containers** | — | — | 🔲 none yet (section 15.4) |

---

## 4. Architecture

### 4.1 Component diagram

```
                        ┌──────────────────────────┐
                        │   Identity Provider      │  (OIDC, RS256 JWT, JWKS)
                        └───────▲──────────┬───────┘
                         login  │          │ JWKS (public keys)
┌───────────────┐   HTTPS + Bearer JWT     │
│   Browser     │──────────────┐           │
│  QuantumVote  │              │           │
│  (frontend/)  │              ▼           ▼
└───────────────┘   ┌────────────────┐  ┌──────────────────────┐
                    │  Voting API    │  │  Provisioning API    │
                    │  apps/api.py   │  │ apps/provisioning_   │
                    │  /sessions     │  │   api.py  /provision │
                    │  /vote         │  └──────────┬───────────┘
                    │  /admin/...    │             │ AdminProvisioningRepository
                    └───────┬────────┘             │ (role: voting_admin)
                            │ VotingEngine         │
            ┌───────────────┼─────────────────┐    │
            ▼               ▼                 ▼    │
   ┌──────────────┐ ┌────────────────┐ ┌───────────┴──────┐
   │ ballot_      │ │ crypto mode    │ │ PostgresVoting-  │
   │ encoding     │ │  bb84_fernet:  │ │ Repository       │
   │ (M3 bits +   │ │   vol2_bb84 +  │ │ (role: voting_   │
   │  circuit)    │ │   classical_   │ │  app)            │
   └──────────────┘ │   channel +    │ └────────┬─────────┘
                    │   vol3_pqc     │          │
                    │  mlkem_aes256: │          ▼
                    │   pqc_mlkem    │   ┌──────────────┐
                    │   (public key  │   │ PostgreSQL   │
                    │    bundle from │   │ voters,      │
                    │    registry)   │   │ sessions,    │
                    └────────────────┘   │ ballots,     │
                                         │ audit_ledger,│
   ═══════════ OFFLINE / AIR-GAPPED ═══  │ audit log …  │
   ┌───────────────────────────────┐     └──────▲───────┘
   │ key_management_cli.py         │            │ read ballots
   │  authority ML-DSA keypair     │            │ (offline tally host)
   │  per-session ML-KEM keypair   │     ┌──────┴───────┐
   │  signed public-key bundles ───┼──►  │ cli/tally_   │
   │  (bundles + registry copied   │     │ cli.py       │
   │   to the API host)            │     │ + session    │
   │  private keys stay here ──────┼──►  │ private key  │
   └───────────────────────────────┘     └──────────────┘
```

### 4.2 Layering inside the backend

| Layer | Responsibility | Must not |
|---|---|---|
| **API** (`apps/`) | HTTP, auth (JWT verification), identity → voter mapping, error → status-code mapping, admin permission checks | Contain business rules or touch crypto directly |
| **Engine** (`voting/voting_engine.py`) | Business rules: choice validation, eligibility, one-vote, idempotency, the crypto pipeline, receipts, verification, tally | Know about HTTP |
| **Crypto** (`voting/core/vol2_bb84.py`, `vol3_pqc.py`, `voting/pqc_mlkem.py`, `voting/classical_channel.py`) | Key establishment, encryption, envelopes | Persist anything; log secrets |
| **Repository** (`voting/postgres_db.py`, `voting/admin_provisioning_repo.py`) | SQL, transactions, locking, retention, audit log | Decrypt ballots |
| **Offline tools** (`key_management_cli.py`, `cli/tally_cli.py`) | Private-key operations | Run on the API or DB host |

### 4.3 Storage modes
The engine runs in two storage modes:

| Mode | Selected by | Used for | Ledger | Tally |
|---|---|---|---|---|
| **In-memory** | `USE_MEMORY_STORAGE=1` or `VotingEngine(use_postgres=False)` | Demos, benchmark, unit tests | `vol4_blockchain` hash chain per session ✅ | Live aggregate tally ✅ |
| **PostgreSQL** | default (`DATABASE_URL`) | API, any real deployment | `audit_ledger` rows (no hash chain yet 🟡) | ML-KEM offline tally only (section 17) |

---

## 5. Deployment topology and trust zones

### 5.1 Target topology (to be built — section 18, Phase B)

| Zone | Components | Network exposure | Holds secrets |
|---|---|---|---|
| **Z1 Public edge** | Static frontend (CDN / static host), reverse proxy with TLS | Internet / intranet | TLS certificate |
| **Z2 Application** | Voting API (Uvicorn workers), Provisioning API (separate process and DB credentials) | Only via the reverse proxy | DB credentials (`voting_app`, `voting_admin`), authority **public** verify key, ML-KEM **public** bundles + registry |
| **Z3 Data** | PostgreSQL (primary + backups) | Only from Z2 and the ops/tally hosts | Encrypted ballots, PII (voters, eligibility, identities) |
| **Z4 Offline** | Key-ceremony / tally workstation (air-gapped or tightly isolated) | None, or read-only DB access during tally | Authority **ML-DSA private key**, per-session **ML-KEM private keys**, passphrases |
| **External** | Identity Provider | Internet | IdP signing keys |

### 5.2 Rules
1. **Private ML-KEM and ML-DSA keys never leave Z4.** They are never in PostgreSQL, git, API env vars or logs.
2. The **Provisioning API** uses `ADMIN_DATABASE_URL` (role `voting_admin`); the Voting API cannot write `voter_identities` or read `provisioning_tokens`.
3. **Retention** runs with its own `RETENTION_DATABASE_URL` and never falls back to runtime credentials.
4. Backups are **encrypted** and must not be readable by anyone holding ML-KEM private keys, and vice versa ([BACKUP_RESTORE.md](BACKUP_RESTORE.md)).

---

## 6. End-to-end election lifecycle

### 6.1 Session state machine (as implemented in `update_session_status`)

```mermaid
stateDiagram-v2
    [*] --> DRAFT : setup_session()
    DRAFT --> APPROVED : admin approves
    DRAFT --> COMPLETED : cancel
    APPROVED --> ACTIVE : open (checks voters, choices, time window)
    APPROVED --> COMPLETED : cancel
    UPCOMING --> ACTIVE : legacy status
    UPCOMING --> COMPLETED
    ACTIVE --> COMPLETED : close (early close needs approver and reason)
    COMPLETED --> COMPLETED : certify sets certified_at
    COMPLETED --> [*] : retention pruning after certification
```

- Choices are **frozen** once a session leaves `DRAFT` (DB trigger `enforce_session_choices_freeze`, migration 006).
- `UPCOMING` is a legacy status kept for compatibility with the synthetic dataset.
- `legal_hold` is an independent flag that blocks pruning at any stage.

### 6.2 The whole process, phase by phase

| # | Phase | Who | What happens | Tooling | Status |
|---|---|---|---|---|---|
| **0** | **Platform setup** | DBA, Ops | Create DB roles (`voting_migrator`, `voting_app`, `voting_admin`, `voting_backup`, retention), run migrations, apply grants, configure the OIDC env vars, choose the crypto mode | `python -m voting.setup_db`, [DATABASE_ROLES.md](DATABASE_ROLES.md) | ✅ scripts · 🔲 IdP |
| **1** | **Voter registry** | Admin / HR import | Load voters (id, name, department, role) | CSV import (`import_csv_fixtures`) | ✅ CSV only · 🔲 admin UI/API |
| **2** | **Create session (DRAFT)** | Admin | Title, question, type (`candidate_election` / `yes_no` / `single_choice`), time window, choices, eligible voters | `repo.setup_session(...)` | ✅ repo · 🔲 API endpoint + UI |
| **3** | **Key ceremony** (ML-KEM mode) | Election Authority on Z4 | (a) authority ML-DSA keypair, once; (b) per-session ML-KEM-768 keypair; (c) bundle signed with ML-DSA and bound to `session_id`; (d) copy **public** bundle + registry entry to the API host; private key stays offline, passphrase-encrypted | `key_management_cli.py`, [MLKEM_KEY_OPERATIONS.md](MLKEM_KEY_OPERATIONS.md) | ✅ |
| **4** | **Approve (APPROVED)** | Admin | Review; choices are now frozen | `POST /admin/sessions/{id}/status` | ✅ |
| **5** | **Voter onboarding** | Admin → Voter | Admin issues a **one-time provisioning token** (SHA-256 hash stored, 60 min expiry) and delivers it out-of-band. The voter signs in with the IdP, then calls `POST /provision` with the token, which links `(issuer, subject)` → `voter_id` | `cli/admin_cli.py`, Provisioning API | ✅ CLI · 🔲 admin UI/API |
| **6** | **Open (ACTIVE)** | Admin | Allowed only if the session has eligible voters, has choices, and now is inside the window | `POST /admin/sessions/{id}/status` | ✅ |
| **7** | **Voting** | Voters | Sign in → list sessions → cast ballot → receipt (section 7) | Frontend → `POST /vote` | ✅ API · 🟡 frontend |
| **8** | **Close (COMPLETED)** | Admin (+ second approver if early) | Ends voting; `closed_at` set; early close requires `approver_id` + `reason`, written to `security_audit_log` | `POST /admin/sessions/{id}/status` | ✅ |
| **9** | **Tally** | Tally Officer on Z4 | Load the encrypted private key (passphrase prompt), read the session's ballots, decrypt each envelope, check `key_id` + session binding, decode bits → choice, output **aggregate counts only** | `cli/tally_cli.py` → `tally_mlkem_session` | ✅ ML-KEM · ❌ not possible for `bb84_fernet` in PostgreSQL |
| **10** | **Publish results** | Admin | Publish the tally to voters | — | 🔲 results store + endpoint |
| **11** | **Certify** | Admin | Sets `certified_at`, which starts the retention clocks | `POST /admin/sessions/{id}/certify` | ✅ |
| **12** | **Verify and audit** | Voter / Auditor | Voter checks the receipt is recorded; auditor validates ledger integrity and reviews the audit log | in-memory `verify_vote_on_blockchain`, `is_chain_valid` | 🟡 in-memory only · 🔲 API |
| **13** | **Retention** | Retention job | +30 days after certification: delete `session_voters`, `voter_participation`. +1 year: delete `ballots`, `audit_ledger`, old `security_audit_log`. **Legal hold** blocks all of it. Voter master records are kept | `repo.prune_retained_data()` | ✅ function · 🔲 scheduler |
| **14** | **Backup and restore** | Ops | Daily encrypted `pg_dump`, WAL archiving, 35-day window; restore-verification into a disposable DB | [BACKUP_RESTORE.md](BACKUP_RESTORE.md) | 🟡 documented, not automated |

### 6.3 Lifecycle swim-lane (happy path, ML-KEM mode)

```mermaid
sequenceDiagram
    autonumber
    actor Admin
    actor Authority as Election Authority (offline)
    actor Voter
    participant IdP
    participant Prov as Provisioning API
    participant API as Voting API
    participant DB as PostgreSQL
    actor Tally as Tally Officer (offline)

    Admin->>DB: setup_session (DRAFT, choices, eligible voters)
    Authority->>Authority: generate ML-KEM keypair, sign bundle (ML-DSA)
    Authority-->>API: copy public bundle + registry entry
    Admin->>API: status → APPROVED
    Admin->>DB: admin_cli issues provisioning token (hash stored)
    Admin-->>Voter: deliver token out-of-band
    Voter->>IdP: sign in
    IdP-->>Voter: JWT
    Voter->>Prov: POST /provision {token} + JWT
    Prov->>DB: consume token, link (issuer, subject) → voter_id
    Admin->>API: status → ACTIVE
    Voter->>API: GET /sessions, POST /vote (+ Idempotency-Key)
    API->>DB: reserve → encrypt (public key) → finalize
    API-->>Voter: receipt
    Admin->>API: status → COMPLETED
    Tally->>DB: read encrypted ballots
    Tally->>Tally: decrypt with offline private key → aggregate counts
    Admin->>API: certify
    Note over DB: +30 days: delete voter links · +1 year: delete ballots and ledger (unless legal hold)
```

---

## 7. Vote casting, step by step

### 7.1 Sequence (PostgreSQL mode, as implemented)

```mermaid
sequenceDiagram
    autonumber
    actor V as Voter (browser)
    participant API as apps/api.py
    participant E as VotingEngine
    participant R as PostgresVotingRepository
    participant C as Crypto (BB84+Fernet or ML-KEM)

    V->>API: POST /vote {session_id, candidate_id|option_id} + Bearer JWT + Idempotency-Key
    API->>API: verify JWT (RS256, iss, aud, exp) via JWKS
    API->>R: get_voter_id_by_identity(iss, sub)
    API->>E: cast_vote(session, voter, choice, idempotency_key)
    E->>E: exactly one choice param supplied?
    E->>R: validate_choice(session, choice)
    E->>R: reserve_vote(session, voter, key)
    Note right of R: checks session ACTIVE + in window,<br/>voter exists + eligible,<br/>not already COMMITTED,<br/>PENDING reservation (5-min TTL)
    E->>E: encode_choice → bits (MSB-first, sorted choice ids) + circuit
    E->>C: encrypt bits (mode-specific)
    C-->>E: ciphertext / envelope
    E->>R: finalize_vote(token, payload)
    Note right of R: one transaction: participation → COMMITTED,<br/>INSERT ballots, INSERT audit_ledger (next index),<br/>receipt_id
    E-->>API: {status, receipt, num_qubits, crypto_mode}
    API-->>V: 200 + receipt
```

### 7.2 Guarantees
| Property | How |
|---|---|
| **One vote per voter per session** | `voter_participation` primary key `(session_id, voter_id)` + `COMMITTED` status |
| **Safe retries (idempotency)** | `Idempotency-Key` UUID: same key after commit → returns the existing receipt; a different key → `409` |
| **No double-processing** | `PENDING` reservation with token; concurrent attempts get `409`; stale reservations (> 5 min) are reclaimed atomically |
| **Atomic commit** | Participation, ballot, ledger row and receipt are written in one transaction |
| **Fail closed** | Any crypto failure (BB84 abort, invalid key, bad ML-KEM bundle) means no ballot is written; the reservation expires and the voter can retry |
| **No plaintext at rest** | Only ciphertext is stored; receipts don't contain the choice |

### 7.3 Error → HTTP mapping (`apps/api.py`)
| Condition | Code |
|---|---|
| Missing/invalid token | 401 |
| Identity not linked to a voter, or voter ineligible | 403 |
| Unknown session | 404 |
| Already voted / vote in progress | 409 |
| Invalid/unknown/unassigned choice, multiple choices, crypto pipeline failure | 422 |
| Session not active / outside window | 400 |
| Unexpected error / DB not initialised | 500 |

---

## 8. Cryptography design

Full comparison: [CRYPTOGRAPHY_MODES.md](CRYPTOGRAPHY_MODES.md). Key handling: [MLKEM_KEY_OPERATIONS.md](MLKEM_KEY_OPERATIONS.md).

### 8.1 Ballot encoding (both modes)
- The choice index among **sorted** session choice IDs becomes a fixed-width bit string, `ceil(log2(n))` bits (minimum 1), MSB-first (`M3-v1`).
- A Qiskit circuit is prepared from these bits (an X gate per 1-bit). The **bits**, not the circuit, are what gets encrypted.

### 8.2 Mode A — `bb84_fernet` (M2–M4, default)
1. **BB84 simulation:** random bits and bases, simulated measurement, sifting, parameter estimation on a 25% sample, **abort if the bit error rate (QBER) > 11%** (an eavesdropper pushes it to about 25%), multi-pass error reconciliation, **Toeplitz privacy amplification**, finite-key bound (Tomamichel et al.). Output: a **≥ 256-bit** key. Parameters: target 4,000 sifted bits, at most 15 rounds, ε = 1e-10.
2. **Classical channel:** every classical message (bases, samples, parity checks, confirmation tags, privacy-amplification seeds) is authenticated with a **Wegman–Carter MAC** using a pre-shared authentication key (simulated provider in the API).
3. **Encryption:** HKDF-SHA256 (`info = ipd-voting-system:ballot-encryption:v1`) → **Fernet** (AES-128-CBC + HMAC-SHA256). The payload is stored as hex.
4. **Not post-quantum public-key crypto** and **not physical QKD**.

### 8.3 Mode B — `mlkem_aes256gcm` (M5, post-quantum)
1. **Public key:** the session's ML-KEM-768 (or 1024) encapsulation key, loaded from a **signed bundle** (`m5-ek-bundle-v1`, ML-DSA or Ed25519 signature, bound to `session_id`) via the server-side registry (`MLKEM_SESSION_REGISTRY_PATH`, `MLKEM_AUTHORITY_VERIFY_KEY_PATH`). Unauthenticated keys are refused.
2. **Per ballot:** `encapsulate()` → shared secret → HKDF-SHA256 (`info` includes the KEM algorithm and `key_id`) → **AES-256-GCM** with a random 96-bit nonce and **AAD** binding version, mode, algorithm, `key_id`, SHA-256 of the KEM ciphertext and `session_id`.
3. **Stored envelope:** canonical JSON `m5-mlkem-aes256gcm-v1` (about 1.7 KB for ML-KEM-768).
4. **Decryption** happens only in the offline tally with the private key; implicit rejection on tampered KEM ciphertexts, and the GCM tag check catches any other tampering or cross-session replay.

### 8.4 Key inventory

| Key / secret | Type | Created by | Lives in | Used by | Lifetime |
|---|---|---|---|---|---|
| Authority signing key | ML-DSA-65 private | `key_management_cli.py` | **Z4 only**, passphrase-encrypted PEM | Signing session bundles | Long-term |
| Authority verify key | ML-DSA public | same | API host (`MLKEM_AUTHORITY_VERIFY_KEY_PATH`) | Voting API at startup | Long-term |
| Session decapsulation key | ML-KEM-768 private | `key_management_cli.py` | **Z4 only**, passphrase-encrypted PKCS#8 | `tally_cli.py` | One session; no mid-session rotation |
| Session encapsulation key | ML-KEM public (signed bundle) | same | API host + registry JSON | Voting API per vote | One session |
| BB84 authentication key | Random bytes (16 + 4700×16) | `simulation_auth_key_provider` | API memory | Wegman–Carter MAC | Per vote |
| BB84 ballot key | ≥ 256-bit | BB84 run | **Discarded** in PostgreSQL mode; in-memory keystore in demo mode | Fernet | Per vote |
| OIDC signing keys | RSA | IdP | IdP; public half via JWKS | JWT verification | IdP-managed |
| Provisioning token | 32-byte URL-safe random | `admin_cli` | Only its **SHA-256** in the DB; raw token delivered to the voter | `/provision` | 60 min, single use |
| DB credentials | Passwords | DBA | Env vars per process/role | psycopg2 | Rotated by ops |

---

## 9. Data design

### 9.1 Tables (migrations 001–006)

| Table | Purpose | Key columns | Contains PII? | Retention |
|---|---|---|---|---|
| `voters` | Voter master record | `voter_id`, name, department, role | **Yes** | Kept |
| `candidates` | People on candidate ballots | `candidate_id`, name | Yes (candidates) | Kept |
| `ballot_options` | Yes/No/Abstain, projects, providers, policies | `option_id`, label, type | No | Kept |
| `voting_sessions` | Session definition and lifecycle | `session_id`, type, window, status, `closed_at`, `early_close_reason`, `certified_at`, `legal_hold` | No | Kept |
| `session_voters` | Eligibility | `(session_id, voter_id)` | **Yes** (link) | Deleted 30 days after certification |
| `session_choices` | Choices per session (frozen after DRAFT) | candidate **xor** option | No | Kept |
| `voter_participation` | Who voted (not how): PENDING/COMMITTED, idempotency key, receipt | `(session_id, voter_id)` | **Yes** (link) | Deleted 30 days after certification |
| `ballots` | Encrypted ballot payloads | `ballot_id`, `session_id`, payload | No (ciphertext) | Deleted 1 year after certification |
| `audit_ledger` | Append-only ordered ledger of encrypted payloads | `(session_id, block_index)`, timestamp, payload | No | Deleted 1 year after certification |
| `security_audit_log` | Admin actions (status changes, certify, legal hold); **no voter identity** | `log_id`, action, session, details | No | 1 year, except legal hold |
| `voter_identities` | IdP identity → voter | `(issuer, subject)` → `voter_id` | **Yes** | Kept (read-only to the runtime role) |
| `provisioning_tokens` | One-time tokens (hashes only) | `token_hash`, voter, `expires_at`, `consumed_at` | Link | Not yet pruned 🔲 |
| `schema_migrations` | Applied migrations | — | No | Kept |

**Separation by design:** `ballots` and `audit_ledger` hold no `voter_id`, and `voter_participation` holds no ballot payload. In PostgreSQL mode the receipt is a random `receipt_id`. (The in-memory blockchain *does* record `voter_id` in each block; see section 12.4.)

### 9.2 Database roles (least privilege)

| Role | Used by | Can | Cannot |
|---|---|---|---|
| `voting_migrator` | `setup_db` / migrations | DDL | Be used at runtime |
| `voting_app` | Voting API, engine | Read/write runtime tables; read `voter_identities` | Write `voter_identities`; access `provisioning_tokens`; DDL |
| `voting_admin` | Provisioning API, `admin_cli` | Read voters; manage tokens; insert identities | Touch ballots/ledger |
| `voting_backup` | Backup job | Read for `pg_dump` | Write; access ML-KEM keys |
| retention role | `prune_retained_data` | Delete per policy | Anything else |

Details: [DATABASE_ROLES.md](DATABASE_ROLES.md).

### 9.3 Synthetic dataset (`data/`)
400 voters · 15 candidates · 18 options · 8 sessions (3 completed, 1 active, 4 upcoming) · 2,000 eligibility rows. Generated reproducibly (seed 42) by `simulation/generate_synthetic_data.py`; shared with the frontend via `npm run data`.

---

## 10. API design

### 10.1 Existing endpoints ✅

| Method | Path | App | Auth | Purpose |
|---|---|---|---|---|
| GET | `/sessions` | Voting | Voter JWT | Sessions the voter is eligible for |
| GET | `/sessions/{id}` | Voting | Voter JWT | Session details + choices |
| POST | `/vote` | Voting | Voter JWT + `Idempotency-Key` | Cast a ballot → receipt |
| POST | `/admin/sessions/{id}/status` | Voting | `admin` | Change status (`reason` for early close) |
| POST | `/admin/sessions/{id}/certify` | Voting | `admin` | Certify a completed session |
| POST | `/admin/sessions/{id}/legal-hold` | Voting | `admin` | Place or remove a legal hold |
| GET | `/admin/check-auth` | Voting | `admin` + `DEV_ADMIN_CHECK_ENABLED=1` | Dev check |
| POST | `/provision` | Provisioning | JWT | Link identity using a one-time token |

### 10.2 Endpoints the frontend needs 🔲

| Method | Path | Purpose | Notes |
|---|---|---|---|
| GET | `/me` | Current voter, name, `is_admin`, provisioned? | Drives routing after login |
| — | `/sessions` | Add `has_voted` to each item | Uses `has_voter_voted` |
| GET | `/sessions/{id}/results` | Published tally + turnout | Only when COMPLETED and results are published |
| GET | `/receipts/{receipt_id}` | Verify a receipt is recorded (block index, time) | Never reveals the choice |
| GET | `/admin/overview` | All sessions, turnout, counts, recent audit events | Dashboard |
| POST | `/admin/sessions` | Create a DRAFT session (choices, eligibility, window) | Wraps `setup_session` |
| POST | `/admin/sessions/{id}/results` | Publish the tally produced offline | Signed by the tally officer (future) |
| GET | `/admin/sessions/{id}/ledger` | Ledger rows + integrity status | Needs ledger hashing (section 17, G2) |
| GET | `/admin/audit-log` | `security_audit_log` view | Admin only |
| POST | `/admin/provisioning-tokens` | Issue a token (move `admin_cli` logic behind the Provisioning API) | `voting_admin` role |
| — | CORS | Allow the frontend origin | Both apps, or one reverse proxy |

### 10.3 Conventions
- JSON bodies; snake_case fields (matches the DB and the frontend types).
- Errors: `{ "detail": "<message>" }` (FastAPI default) with the codes in section 7.3.
- All mutating voter calls take an **`Idempotency-Key`** (UUID).
- Versioning: unversioned during the prototype; introduce `/v1` before any external consumer.

---

## 11. Identity and access control

1. **Authentication** is delegated to an external **OIDC IdP**. The APIs verify **RS256** JWTs against JWKS and require `exp`, `iss`, `sub`, `aud`.
2. **Identity linking:** a JWT identifies a *person* (`iss`, `sub`), and `voter_identities` maps it to a *voter*. A link can only be created through a **one-time provisioning token**, which stops anyone with an IdP account from claiming a voter.
3. **Authorisation:**
   - Voter: any linked identity, scoped to sessions in `session_voters`.
   - Admin: `permissions` claim contains `"admin"`.
   - Second approver: early closure needs `approver_id` + `reason` (today the API passes the caller as approver 🔲 a real two-person flow is future work).
4. **DB-level enforcement:** the runtime role physically cannot create identity links or read tokens (section 9.2).
5. **Frontend:** prototype login is mocked (FRONTEND_PLAN §6); the real build uses OIDC Authorization Code + PKCE.

---

## 12. Security model

### 12.1 Assets
Ballot secrecy · ballot integrity · eligibility (one person, one vote) · voter PII · private keys · the audit trail · availability during the voting window.

### 12.2 Trust boundaries
Browser ↔ API (TLS + JWT) · API ↔ DB (role credentials) · API ↔ IdP (JWKS) · online zones ↔ offline key/tally zone (manual, one-way transfer of public bundles; read-only ballot export).

### 12.3 Threats and mitigations

| Threat | Mitigation | Status |
|---|---|---|
| Impersonating a voter | OIDC + one-time provisioning link; runtime role can't write identities | ✅ |
| Double voting / race conditions | PK on participation, reservation tokens, row locks, idempotency keys | ✅ |
| Server reads votes (ML-KEM mode) | API holds only public keys; private key offline | ✅ |
| Eavesdropping on key exchange (BB84) | Error-rate threshold abort; authenticated classical channel | ✅ (simulated) |
| Tampering with stored ciphertext | AES-GCM tag + AAD (ML-KEM); Fernet HMAC (BB84) | ✅ |
| Moving a ballot to another session | AAD binds `session_id`; bundle bound to session | ✅ ML-KEM |
| Deleting or reordering ledger rows in the DB | Hash chain in memory only | 🟡 gap G2 |
| Changing choices after approval | DB trigger freezes `session_choices` | ✅ |
| Rogue admin closes early | Approver + reason + audit log | 🟡 single-actor today |
| Key theft from servers | Keys never on API/DB hosts; passphrase-encrypted PEM | 🟡 file-based, not HSM |
| Data kept too long | Retention policy + legal hold | ✅ function · 🔲 scheduler |
| Quantum adversary ("harvest now, decrypt later") | ML-KEM + AES-256 | ✅ mode B |

### 12.4 Known limitations (stated honestly)
1. **Linkability:** the receipt / participation records tie a voter to the fact of voting, and in in-memory mode each block stores `voter_id` next to the ciphertext. The system **does not claim anonymous ballots**. Fixing this needs mixnets, homomorphic tallying or blind signatures (roadmap Phase D).
2. **BB84 is a simulation:** it demonstrates the protocol and its security analysis, not physical-layer security.
3. **The tally officer sees all decrypted choices** in memory during the tally (only aggregates are output). Threshold decryption would remove this single point of trust.
4. **Single-key custody:** one passphrase-protected file per session; no HSM, no k-of-n split.

---

## 13. Frontend

Full design: [FRONTEND_PLAN.md](FRONTEND_PLAN.md).

- **Product name:** QuantumVote. Dark dashboard style, yellow primary, orange for alerts.
- **Current phase:** Phase 0 done (scaffold, layouts, routing, mock data). Phases 1–5: components → mock services → voter flow → admin flow → polish.
- **Integration seam:** every page uses `src/services/api.ts` only; it is mock-backed today and later backed by the endpoints in section 10.
- **Voter flow:** sign in → (first time) enter provisioning token → My sessions → ballot → plain-language progress (+ "technical details" toggle) → receipt → verify → results (after close).
- **Admin flow:** dashboard (turnout, tallies, BB84 health, activity heatmap) → session detail (lifecycle actions) → ledger viewer → provisioning tokens.

---

## 14. Non-functional requirements

| Area | Target (prototype) | Current |
|---|---|---|
| **Vote latency** | < 5 s per vote incl. BB84 (show progress UI) | BB84 simulation dominates; measure with `python -m demos.benchmark_voting` |
| **Throughput** | 400 voters in a 12-hour window (trivial) | Single process; psycopg2 pool 1–10 |
| **Concurrency** | No duplicates under parallel submissions | ✅ tested (reservation + locks) |
| **Availability** | Best-effort; no HA | Single instance |
| **Durability** | No lost committed votes | ✅ single transaction; 🟡 backups manual |
| **Observability** | Structured logs, request ids, audit log | 🟡 audit log only; no structured app logging/metrics |
| **Accessibility** | WCAG 2.1 AA for voter screens | 🔲 frontend phase 5 |
| **Browser support** | Last 2 versions of Chrome, Edge, Firefox, Safari; mobile voter screens | 🔲 |

---

## 15. Environments, configuration and developer workflow

### 15.1 Environments
| Env | Storage | Crypto mode | Auth | Purpose |
|---|---|---|---|---|
| **Local demo** | In-memory | `bb84_fernet` | None | `demos/`, benchmark |
| **Frontend prototype** | Browser (mock) | Simulated | Mock login | `frontend/` |
| **Local dev / test** | PostgreSQL (`TEST_DATABASE_URL`) | Either | Test JWTs | pytest integration tests |
| **Staging** 🔲 | PostgreSQL | `mlkem_aes256gcm` | Real IdP (test tenant) | End-to-end rehearsal + key ceremony dry run |
| **Production** 🔲 | PostgreSQL + backups | `mlkem_aes256gcm` | Real IdP | Real internal elections |

### 15.2 Configuration (environment variables)
Full table in [README.md](../README.md#environment-variables). The key ones: `DATABASE_URL`, `ADMIN_DATABASE_URL`, `RETENTION_DATABASE_URL`, `USE_MEMORY_STORAGE`, `VOTING_CRYPTO_MODE`, `MLKEM_SESSION_REGISTRY_PATH`, `MLKEM_AUTHORITY_VERIFY_KEY_PATH`, `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URL`.

### 15.3 Repository layout
See [README.md](../README.md#folder-layout): `apps/` APIs · `cli/` tools · `voting/` engine, crypto and DB · `voting/core/` original modules · `frontend/` UI · `tests/` · `docs/` · `data/` · `simulation/` · `demos/`.

### 15.4 Delivery pipeline (target 🔲)
1. **CI on every push:** `pytest` (unit), PostgreSQL integration tests against a service container, `npm run build` (type-check + build) for the frontend.
2. **Containers:** one image for the APIs (two process types), one static build for the frontend, Postgres as a managed service.
3. **Releases:** tag-based; migrations run by `voting_migrator` before the new API version starts.
4. **Secrets:** environment-specific secret store; never in git (`.env` is ignored).

---

## 16. Testing strategy

| Level | What | Where | Status |
|---|---|---|---|
| Unit | Encoding, BB84 maths, MAC, Fernet, ML-KEM envelopes, blockchain | `tests/test_vol*`, `test_ballot_encoding`, `test_classical_channel`, `test_pqc_mlkem` | ✅ |
| Engine | Eligibility, duplicates, idempotency, abort paths, concurrency | `tests/test_voting_engine.py`, `test_m3_integration.py`, `test_auth_key_provider.py` | ✅ |
| API | Endpoints, auth, error mapping, admin permissions | `tests/test_api.py`, `test_auth.py`, `test_provisioning_api.py` | ✅ |
| DB integration | Migrations, reservations, retention, provisioning, M5 end to end | `tests/test_postgres_db.py`, `test_m5_api_postgres.py`, `test_admin_provisioning.py` | ✅ (skipped without `TEST_DATABASE_URL`) |
| Key tooling | Key ceremony CLI | `test_key_management_cli.py` | ✅ |
| Frontend | Component + flow tests (Vitest + Testing Library), Playwright smoke test of the voter journey | `frontend/` | 🔲 |
| Security | Dependency audit, secret scanning, key-handling review | CI | 🔲 |

Current result: **201 passed, 47 skipped (need a DB), 0 failed** + 11 key-CLI tests.

---

## 17. Known gaps

| ID | Gap | Impact | Proposed fix |
|---|---|---|---|
| **G1** | `bb84_fernet` + PostgreSQL: the per-vote BB84 key is discarded and `get_tally` raises `NotImplementedError` | Ballots in this mode **cannot be counted** | Make `mlkem_aes256gcm` the only database-backed mode, and keep BB84 for demos and key-exchange visualisation (or a hybrid where BB84 is shown but ML-KEM encrypts) |
| **G2** | `audit_ledger` has no `prev_hash` / `hash` columns (despite migration 002's name) | DB ledger isn't tamper-evident | Migration 007: add `prev_hash`, `block_hash`; compute in `finalize_vote`; add `verify_ledger(session_id)` |
| **G3** | No results store / publication step | Frontend results have no source | `session_results` table + `POST /admin/sessions/{id}/results` |
| **G4** | No receipt verification in PostgreSQL mode | Voters can't check their vote | `GET /receipts/{id}` using `voter_participation.receipt_id` + ledger index |
| **G5** | Session creation / voter import only via repo or CSV | Admins can't run an election from the UI | Admin endpoints (section 10.2) |
| **G6** | No IdP chosen, no CORS | Real frontend can't talk to the API | Choose an IdP; add CORS / reverse proxy |
| **G7** | Early close: approver is the caller | No real two-person rule | Pending-approval record + second admin confirms |
| **G8** | `key_management_cli.py` and its test at the repo root | Plain `pytest` skips the test; layout inconsistent | Move into `cli/` and `tests/`; fix doc links in MLKEM_KEY_OPERATIONS.md |
| **G9** | Retention, backups not scheduled | Policy not enforced automatically | Scheduled job (cron / CI scheduler) |
| **G10** | No structured logging/metrics | Hard to operate | JSON logs + request ids; basic metrics |
| **G11** | Ballot linkability | Not anonymous | Research track (Phase D) |

---

## 18. Roadmap

| Phase | Goal | Contents | Depends on |
|---|---|---|---|
| **A. Frontend prototype** (now) | Clickable QuantumVote demo on mock data | FRONTEND_PLAN phases 1–5 | — |
| **B. Backend completion** | Close gaps for an end-to-end real run | G1 decision, G2 ledger hashing, G3 results, G4 receipts, G5 admin endpoints, G8 tidy-up, CORS | — |
| **C. Integration** | Frontend on the real API | IdP + PKCE login, swap `services/api.ts` to `fetch`, staging environment, CI pipeline, containers | A, B |
| **D. Hardening** | Production-grade internal elections | Two-person rules (G7), scheduled retention/backups (G9), observability (G10), HSM/KMS or threshold key custody, accessibility audit, pen test | C |
| **E. Research** | Stronger privacy and verifiability | Unlinkable ballots (mixnet / homomorphic tally / blind signatures), threshold ML-KEM decryption, publicly verifiable bulletin board | D |

---

## 19. Decisions log

| # | Decision | Rationale | Date |
|---|---|---|---|
| D1 | Two explicit crypto modes, no silent fallback, no mixing of BB84 and ML-KEM secrets | Clarity of security claims | Before 2026-12 |
| D2 | ML-KEM private keys never online; offline tally | Server compromise must not reveal votes | Before 2026-12 |
| D3 | One-time provisioning tokens for identity linking | IdP accounts alone must not grant a voter identity | Before 2026-12 |
| D4 | Separate DB roles per function | Least privilege | Before 2026-12 |
| D5 | Repository reorganised into `apps/`, `cli/`, `voting/core/`, `tests/`, `demos/` | Navigability | 2026-12-10 |
| D6 | Frontend built first as a mock-data prototype behind an API-shaped service layer | Fast demo; cheap integration later | 2026-12-10 |
| D7 | Frontend: name QuantumVote, yellow primary, demo panel for admins/`?demo=1`, results after close, plain language + details toggle | User decisions (FRONTEND_PLAN §13) | 2026-12-10 |
