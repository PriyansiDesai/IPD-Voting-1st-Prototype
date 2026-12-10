# QuantumVote — Master Plan

**The single source of truth for the system design, the frontend design and the build roadmap.**

- **Status:** Living document. Last updated 2026-12-10.
- **Audience:** Everyone working on the project: backend, frontend, crypto, ops.
- **Replaces:** `SYSTEM_DESIGN.md` and `FRONTEND_PLAN.md`, both merged here (their history is in git).
- **Reference runbooks (still separate):** [CRYPTOGRAPHY_MODES.md](CRYPTOGRAPHY_MODES.md) · [MLKEM_KEY_OPERATIONS.md](MLKEM_KEY_OPERATIONS.md) · [DATABASE_ROLES.md](DATABASE_ROLES.md) · [BACKUP_RESTORE.md](BACKUP_RESTORE.md) · [../README.md](../README.md)

> **Status legend:** ✅ built and tested · 🟡 partial / prototype-only · 🔲 planned, not built

---

## Contents

**Part I — Overview**
1. [Purpose and scope](#1-purpose-and-scope)
2. [Where we are today](#2-where-we-are-today)
3. [Actors](#3-actors)
4. [The whole stack](#4-the-whole-stack)

**Part II — System design**
5. [Architecture](#5-architecture)
6. [Deployment topology and trust zones](#6-deployment-topology-and-trust-zones)
7. [End-to-end election lifecycle](#7-end-to-end-election-lifecycle)
8. [Vote casting, step by step](#8-vote-casting-step-by-step)
9. [Cryptography design](#9-cryptography-design)
10. [Data design](#10-data-design)
11. [API design](#11-api-design)
12. [Identity and access control](#12-identity-and-access-control)
13. [Security model](#13-security-model)

**Part III — Frontend (QuantumVote web app)**
14. [Frontend design](#14-frontend-design)

**Part IV — Delivery**
15. [Non-functional requirements](#15-non-functional-requirements)
16. [Environments, configuration and pipeline](#16-environments-configuration-and-pipeline)
17. [Testing strategy](#17-testing-strategy)
18. [Known gaps](#18-known-gaps)
19. [Unified roadmap](#19-unified-roadmap)
20. [Decisions log](#20-decisions-log)
21. [Open decisions](#21-open-decisions)
22. [To-do list](#22-to-do-list)

---

# Part I — Overview

## 1. Purpose and scope

**QuantumVote** (repository: IPD Voting) is a research prototype of an **organisational e-voting system**: board elections, policy approvals and funding choices. It explores quantum and post-quantum techniques for protecting ballots:

- **Quantum vote encoding:** each choice becomes bits, which are prepared as a qubit circuit (Qiskit).
- **Quantum key distribution:** a simulated **BB84** protocol with finite-key analysis produces symmetric keys, and detects eavesdroppers through the bit error rate.
- **Post-quantum encryption:** NIST **FIPS 203 ML-KEM** + AES-256-GCM, with election public keys signed using **FIPS 204 ML-DSA**.
- **Tamper evidence:** a hash-linked ledger of encrypted ballots.
- **Election operations:** eligibility, one-vote-per-voter, idempotent submission, session lifecycle, certification, retention and legal hold.
- **A web app (QuantumVote)** for voters and election administrators.

### Out of scope (prototype)
- Real quantum hardware / optical channels: BB84 is a software simulation.
- Anonymous / unlinkable ballots (section 13.4).
- HSM-grade key custody: keys are passphrase-protected files.
- Public or national elections.

---

## 2. Where we are today

| Area | State |
|---|---|
| **Repository** | Organised into `apps/`, `cli/`, `voting/` (+ `voting/core/`), `frontend/`, `tests/`, `docs/`, `data/`, `simulation/`, `demos/` ✅ |
| **Backend** | Voting API, Provisioning API, engine, both crypto modes, PostgreSQL layer, migrations 001–006, three CLIs ✅ |
| **Tests** | **212 passed, 47 skipped** (PostgreSQL tests need `TEST_DATABASE_URL`), 0 failed ✅ |
| **Frontend** | Phase 0 and A1–A5 done — demo-ready prototype: theme, components and charts (`/dev/ui`), mock backend + service layer (`/dev/data`), and the full voter journey (login → setup → sessions → ballot → casting → receipt → verify → results), plus the admin area (dashboard, sessions, session detail, ledger, key exchange, provisioning, audit log). Collapsible admin sidebar, How it works page, presenter reset, error states, 25-step browser test suite ✅ |
| **Identity provider** | Not chosen or configured 🔲 |
| **Hosting / CI** | None 🔲 |
| **Biggest backend gaps** | G1 BB84 ballots can't be counted in PostgreSQL · G2 database ledger not hash-chained (section 18) |

---

## 3. Actors

| Actor | Who | What they do | Interface |
|---|---|---|---|
| **Voter** | Employee eligible for one or more sessions | Links identity once, views sessions, votes, keeps a receipt, verifies, sees results | Frontend → Voting API |
| **Election Administrator** | Election office staff (`admin` permission) | Creates sessions, opens and closes them, certifies, places legal holds, issues provisioning tokens | Frontend (admin) → Voting API; `cli/admin_cli.py` |
| **Second Approver** | Another administrator | Co-approves early closure (approver + reason required) | Voting API |
| **Election Authority / Key Custodian** | Holds offline signing keys | Key ceremony: authority ML-DSA keypair, per-session ML-KEM keypairs, signed public bundles | `cli/key_management_cli.py` on an **offline host** |
| **Tally Officer** | Authorised to decrypt | Offline tally after close | `cli/tally_cli.py` on an offline host |
| **DBA / Operations** | Platform team | DB roles, migrations, backups, restore tests, retention job | `voting/setup_db.py`, SQL, `pg_dump` |
| **Identity Provider (IdP)** | External OIDC (Auth0, Keycloak, Azure AD, …) | Authenticates users; issues RS256 JWTs | OIDC / JWKS |
| **Auditor / Observer** | Internal audit | Verifies ledger integrity and the audit log | Admin ledger view; DB read access |

---

## 4. The whole stack

| Layer | Technology | Location | Status |
|---|---|---|---|
| **Web app** | React 18, TypeScript, Vite 5, Tailwind 3, React Router 6, Zustand, custom SVG charts, Framer Motion, lucide-react | `frontend/` | 🟡 Phase 0 + A1 |
| **Frontend mock data** | JSON generated from the CSV dataset | `frontend/scripts/csv-to-json.mjs` → `frontend/src/mocks/data/` | ✅ |
| **Voting API** | Python 3.12, FastAPI, Uvicorn, Pydantic, PyJWT | `apps/api.py` | ✅ |
| **Provisioning API** | FastAPI (separate app and DB role) | `apps/provisioning_api.py` | ✅ |
| **Voting engine** | Python | `voting/voting_engine.py` | ✅ |
| **Ballot encoding (M3)** | Qiskit circuit preparation | `voting/ballot_encoding.py` | ✅ |
| **BB84 QKD simulation (M2/M4)** | Qiskit + Aer, finite-key bounds, Toeplitz hashing | `voting/core/vol2_bb84.py` | ✅ simulation |
| **Authenticated classical channel** | Wegman–Carter MAC over GF(2¹²⁸) | `voting/classical_channel.py` | ✅ simulation |
| **`bb84_fernet` ballot crypto** | HKDF-SHA256 + Fernet | `voting/core/vol3_pqc.py` | ✅ |
| **`mlkem_aes256gcm` ballot crypto** | ML-KEM-768/1024 + HKDF + AES-256-GCM; ML-DSA/Ed25519 bundle signatures (`cryptography` ≥ 48) | `voting/pqc_mlkem.py` | ✅ |
| **Hash-linked ledger** | SHA-256 block chain | `voting/core/vol4_blockchain.py` | ✅ in-memory · 🟡 not in PostgreSQL (G2) |
| **Persistence** | PostgreSQL 14+, psycopg2 pool | `voting/postgres_db.py`, `voting/migrations/001–006` | ✅ |
| **Provisioning repository** | psycopg2, SHA-256 token hashes | `voting/admin_provisioning_repo.py` | ✅ |
| **CLIs** | argparse | `cli/admin_cli.py`, `cli/tally_cli.py`, `cli/key_management_cli.py` | ✅ |
| **Original M1 encoding** | Qiskit | `voting/core/vol1_encoding.py` (used by `demos/demo1.py` only) | ✅ legacy |
| **Identity** | OIDC, RS256 JWT, JWKS | env config | 🔲 no IdP yet |
| **Synthetic data** | Python generator (seed 42) | `simulation/`, `data/*.csv` | ✅ |
| **Tests** | pytest / unittest | `tests/` | ✅ |
| **Hosting / CI / containers** | — | — | 🔲 |

---

# Part II — System design

## 5. Architecture

### 5.1 Component diagram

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
                    │   (signed      │   │ PostgreSQL   │
                    │    public key  │   │ voters,      │
                    │    bundles)    │   │ sessions,    │
                    └────────────────┘   │ ballots,     │
                                         │ audit_ledger,│
   ═══════════ OFFLINE / AIR-GAPPED ═══  │ audit log …  │
   ┌───────────────────────────────┐     └──────▲───────┘
   │ cli/key_management_cli.py     │            │ read ballots
   │  authority ML-DSA keypair     │            │ (offline tally host)
   │  per-session ML-KEM keypair   │     ┌──────┴───────┐
   │  signed public bundles ───────┼──►  │ cli/tally_   │
   │  (bundle + registry copied    │     │ cli.py       │
   │   to the API host)            │     │ + session    │
   │  private keys stay here ──────┼──►  │ private key  │
   └───────────────────────────────┘     └──────────────┘
```

### 5.2 Backend layering

| Layer | Responsibility | Must not |
|---|---|---|
| **API** (`apps/`) | HTTP, JWT verification, identity → voter mapping, error → status mapping, admin checks | Hold business rules or call crypto directly |
| **Engine** (`voting/voting_engine.py`) | Choice validation, eligibility, one-vote, idempotency, crypto pipeline, receipts, verification, tally | Know about HTTP |
| **Crypto** (`voting/core/vol2_bb84.py`, `vol3_pqc.py`, `voting/pqc_mlkem.py`, `voting/classical_channel.py`) | Key establishment, encryption, envelopes | Persist anything; log secrets |
| **Repository** (`voting/postgres_db.py`, `voting/admin_provisioning_repo.py`) | SQL, transactions, locking, retention, audit log | Decrypt ballots |
| **Offline tools** (`cli/key_management_cli.py`, `cli/tally_cli.py`) | Private-key operations | Run on the API or DB host |

### 5.3 Storage modes

| Mode | Selected by | Used for | Ledger | Tally |
|---|---|---|---|---|
| **In-memory** | `USE_MEMORY_STORAGE=1` / `VotingEngine(use_postgres=False)` | Demos, benchmark, unit tests | `vol4_blockchain` hash chain ✅ | Live aggregate ✅ |
| **PostgreSQL** | default (`DATABASE_URL`) | API, real deployments | `audit_ledger` rows, no hash chain 🟡 | ML-KEM offline tally only (G1) |

---

## 6. Deployment topology and trust zones

### 6.1 Target topology (roadmap Phase C)

| Zone | Components | Exposure | Holds |
|---|---|---|---|
| **Z1 Public edge** | Static frontend (CDN/static host), TLS reverse proxy | Internet / intranet | TLS certificate |
| **Z2 Application** | Voting API, Provisioning API (separate process + DB credentials) | Only via the proxy | DB creds (`voting_app`, `voting_admin`), authority **public** verify key, ML-KEM **public** bundles + registry |
| **Z3 Data** | PostgreSQL + backups | Only Z2 and ops/tally hosts | Encrypted ballots, PII |
| **Z4 Offline** | Key-ceremony / tally workstation | None, or read-only DB during tally | Authority **ML-DSA private key**, session **ML-KEM private keys**, passphrases |
| **External** | Identity Provider | Internet | IdP signing keys |

### 6.2 Rules
1. Private ML-KEM / ML-DSA keys **never leave Z4**. They are never in PostgreSQL, git, API env or logs. `cli/key_management_cli.py` refuses to write keys inside the repository, symlinks and Windows junctions included.
2. The Provisioning API uses `ADMIN_DATABASE_URL` (`voting_admin`). The Voting API cannot write `voter_identities` or read `provisioning_tokens`.
3. Retention uses its own `RETENTION_DATABASE_URL` and never falls back to runtime credentials.
4. Backups are encrypted; backup operators have no access to ML-KEM private keys, and vice versa.

---

## 7. End-to-end election lifecycle

### 7.1 Session state machine (implemented in `update_session_status`)

```mermaid
stateDiagram-v2
    [*] --> DRAFT : setup_session()
    DRAFT --> APPROVED : admin approves
    DRAFT --> COMPLETED : cancel
    APPROVED --> ACTIVE : open (needs voters, choices, inside window)
    APPROVED --> COMPLETED : cancel
    UPCOMING --> ACTIVE : legacy status
    UPCOMING --> COMPLETED
    ACTIVE --> COMPLETED : close (early close needs approver and reason)
    COMPLETED --> COMPLETED : certify sets certified_at
    COMPLETED --> [*] : retention pruning after certification
```

- Choices are **frozen** once a session leaves `DRAFT` (DB trigger, migration 006).
- `UPCOMING` is legacy, kept for the synthetic dataset.
- `legal_hold` is an independent flag that blocks pruning.

### 7.2 The whole process

| # | Phase | Who | What happens | Tooling | Status |
|---|---|---|---|---|---|
| **0** | Platform setup | DBA, Ops | Create DB roles, run migrations, apply grants, configure OIDC, choose the crypto mode | `python -m voting.setup_db`, [DATABASE_ROLES.md](DATABASE_ROLES.md) | ✅ · 🔲 IdP |
| **1** | Voter registry | Admin / HR | Load voters (id, name, department, role) | CSV import | ✅ CSV · 🔲 UI/API |
| **2** | Create session (DRAFT) | Admin | Title, question, type, window, choices, eligible voters | `repo.setup_session` | ✅ repo · 🔲 API + UI |
| **3** | Key ceremony (ML-KEM) | Election Authority on Z4 | Authority ML-DSA keypair (once) → session ML-KEM-768 keypair → bundle signed and bound to `session_id` → copy **public** bundle + registry entry to the API host; private key stays offline, passphrase-encrypted | `python -m cli.key_management_cli`, [MLKEM_KEY_OPERATIONS.md](MLKEM_KEY_OPERATIONS.md) | ✅ |
| **4** | Approve | Admin | Review; choices frozen | `POST /admin/sessions/{id}/status` | ✅ |
| **5** | Voter onboarding | Admin → Voter | One-time token (SHA-256 stored, 60 min); voter signs in with the IdP and calls `POST /provision`, which links `(issuer, subject)` → `voter_id` | `cli/admin_cli.py`, Provisioning API | ✅ CLI · 🔲 UI/API |
| **6** | Open (ACTIVE) | Admin | Only if there are voters and choices, and now is inside the window | status endpoint | ✅ |
| **7** | Voting | Voters | Sign in → sessions → ballot → receipt (section 8) | Frontend → `POST /vote` | ✅ API · 🟡 UI |
| **8** | Close (COMPLETED) | Admin (+ second approver if early) | `closed_at`; early close needs approver + reason (written to the audit log) | status endpoint | ✅ |
| **9** | Tally | Tally Officer on Z4 | Decrypt each envelope with the offline key, check `key_id` + session binding, decode → **aggregate counts only** | `python -m cli.tally_cli` | ✅ ML-KEM · ❌ `bb84_fernet` + PostgreSQL (G1) |
| **10** | Publish results | Admin | Make the tally visible to voters | — | 🔲 (G3) |
| **11** | Certify | Admin | `certified_at` starts the retention clocks | `POST /admin/sessions/{id}/certify` | ✅ |
| **12** | Verify and audit | Voter / Auditor | Receipt check; ledger integrity; audit log review | in-memory only | 🟡 · 🔲 API (G2, G4) |
| **13** | Retention | Retention job | +30 days: delete eligibility + participation · +1 year: delete ballots, ledger, old audit log · **legal hold blocks** · voter master records kept | `repo.prune_retained_data()` | ✅ · 🔲 scheduler |
| **14** | Backup and restore | Ops | Daily encrypted `pg_dump`, WAL, 35-day window, restore tests | [BACKUP_RESTORE.md](BACKUP_RESTORE.md) | 🟡 manual |

### 7.3 Lifecycle swim-lane (ML-KEM mode, happy path)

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
    Authority->>Authority: key_management_cli: ML-KEM keypair + ML-DSA-signed bundle
    Authority-->>API: copy public bundle + registry entry
    Admin->>API: status → APPROVED
    Admin->>DB: admin_cli issues provisioning token (hash stored)
    Admin-->>Voter: deliver token out-of-band
    Voter->>IdP: sign in
    IdP-->>Voter: JWT
    Voter->>Prov: POST /provision {token} + JWT
    Prov->>DB: consume token, link identity → voter_id
    Admin->>API: status → ACTIVE
    Voter->>API: GET /sessions, POST /vote (+ Idempotency-Key)
    API->>DB: reserve → encrypt with public key → finalize
    API-->>Voter: receipt
    Admin->>API: status → COMPLETED
    Tally->>DB: read encrypted ballots
    Tally->>Tally: decrypt offline → aggregate counts
    Admin->>API: certify
    Note over DB: +30 days: delete voter links · +1 year: delete ballots and ledger (unless legal hold)
```

---

## 8. Vote casting, step by step

### 8.1 Sequence (PostgreSQL mode, as implemented)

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
    E->>E: exactly one choice parameter?
    E->>R: validate_choice(session, choice)
    E->>R: reserve_vote(session, voter, key)
    Note right of R: session ACTIVE + in window,<br/>voter exists + eligible,<br/>not COMMITTED,<br/>PENDING reservation (5-min TTL)
    E->>E: encode_choice → bits (MSB-first, sorted ids) + circuit
    E->>C: encrypt bits (mode-specific)
    C-->>E: ciphertext / envelope
    E->>R: finalize_vote(token, payload)
    Note right of R: one transaction: participation → COMMITTED,<br/>INSERT ballots, INSERT audit_ledger,<br/>receipt_id
    E-->>API: {status, receipt, num_qubits, crypto_mode}
    API-->>V: 200 + receipt
```

### 8.2 Guarantees

| Property | How |
|---|---|
| One vote per voter per session | PK `(session_id, voter_id)` on `voter_participation` + `COMMITTED` |
| Safe retries | `Idempotency-Key`: the same key after commit returns the existing receipt; a different key gets `409` |
| No double-processing | `PENDING` reservation token; concurrent attempts get `409`; stale (> 5 min) reclaimed atomically |
| Atomic commit | Participation, ballot, ledger row and receipt are written in one transaction |
| Fail closed | Any crypto failure means no ballot is written; the voter can retry |
| No plaintext at rest | Ciphertext only; receipts don't contain the choice |

### 8.3 Error → HTTP mapping

| Condition | Code |
|---|---|
| Missing/invalid token | 401 |
| Identity not linked, or voter ineligible | 403 |
| Unknown session | 404 |
| Already voted / vote in progress | 409 |
| Invalid/unknown/unassigned/multiple choice; crypto failure | 422 |
| Session not active / outside window | 400 |
| Unexpected / DB not initialised | 500 |

---

## 9. Cryptography design

Details: [CRYPTOGRAPHY_MODES.md](CRYPTOGRAPHY_MODES.md) and [MLKEM_KEY_OPERATIONS.md](MLKEM_KEY_OPERATIONS.md).

### 9.1 Ballot encoding (both modes)
The choice index among **sorted** session choice IDs becomes `ceil(log2(n))` bits (minimum 1), MSB-first (`M3-v1`). A Qiskit circuit is prepared (an X gate per 1-bit). The **bits** are what gets encrypted.

### 9.2 Mode A — `bb84_fernet` (M2–M4, default)
1. **BB84 simulation:** random bits and bases → measurement → sifting → error-rate estimate on a 25% sample → **abort if the bit error rate (QBER) > 11%** (an eavesdropper pushes it to about 25%) → multi-pass error reconciliation → **Toeplitz privacy amplification** → finite-key bound (Tomamichel et al.) → **≥ 256-bit key**. Target 4,000 sifted bits, at most 15 rounds, ε = 1e-10.
2. **Classical channel:** all classical messages are authenticated with a **Wegman–Carter MAC** using a pre-shared key (simulated provider).
3. **Encryption:** HKDF-SHA256 (`ipd-voting-system:ballot-encryption:v1`) → **Fernet** (AES-128-CBC + HMAC-SHA256), stored as hex.
4. This is **not** post-quantum public-key crypto, and **not** physical QKD.

### 9.3 Mode B — `mlkem_aes256gcm` (M5, post-quantum)
1. **Public key:** the session ML-KEM-768/1024 key from a **signed bundle** (`m5-ek-bundle-v1`, ML-DSA or Ed25519, bound to `session_id`) via `MLKEM_SESSION_REGISTRY_PATH` + `MLKEM_AUTHORITY_VERIFY_KEY_PATH`. Unauthenticated keys are refused.
2. **Per ballot:** `encapsulate()` → HKDF-SHA256 → **AES-256-GCM** (96-bit nonce; AAD binds version, mode, algorithm, `key_id`, SHA-256 of the KEM ciphertext and `session_id`).
3. **Stored:** canonical JSON envelope `m5-mlkem-aes256gcm-v1` (about 1.7 KB).
4. **Decryption** only in the offline tally; implicit rejection + GCM tag catch tampering and cross-session replay.

### 9.4 Key inventory

| Key / secret | Type | Created by | Lives in | Used by | Lifetime |
|---|---|---|---|---|---|
| Authority signing key | ML-DSA-65 private | `cli/key_management_cli.py generate-authority` | **Z4**, encrypted PEM | Signing bundles | Long-term |
| Authority verify key | ML-DSA public | same | API host | Voting API startup | Long-term |
| Session decapsulation key | ML-KEM-768 private | `cli/key_management_cli.py create-session` | **Z4**, encrypted PKCS#8 | `cli/tally_cli.py` | One session; no rotation |
| Session encapsulation key | ML-KEM public (signed bundle) | same | API host + registry JSON | Voting API per vote | One session |
| BB84 authentication key | 16 + 4700×16 random bytes | `simulation_auth_key_provider` | API memory | Wegman–Carter MAC | Per vote |
| BB84 ballot key | ≥ 256 bits | BB84 run | **Discarded** in PostgreSQL mode (G1); keystore in demo mode | Fernet | Per vote |
| OIDC signing keys | RSA | IdP | IdP; public half via JWKS | JWT verification | IdP-managed |
| Provisioning token | 32-byte random | `cli/admin_cli.py` | Only its **SHA-256** in the DB | `/provision` | 60 min, single use |
| DB credentials | Passwords | DBA | Env per process/role | psycopg2 | Rotated by ops |

---

## 10. Data design

### 10.1 Tables (migrations 001–006)

| Table | Purpose | Contains PII? | Retention |
|---|---|---|---|
| `voters` | Voter master record (id, name, department, role) | **Yes** | Kept |
| `candidates` | People on candidate ballots | Yes | Kept |
| `ballot_options` | Yes/No/Abstain, projects, providers, policies | No | Kept |
| `voting_sessions` | Definition + lifecycle (`status`, window, `closed_at`, `early_close_reason`, `certified_at`, `legal_hold`) | No | Kept |
| `session_voters` | Eligibility | **Yes** (link) | −30 days after certification |
| `session_choices` | Choices per session (candidate **xor** option; frozen after DRAFT) | No | Kept |
| `voter_participation` | Who voted (not how): PENDING/COMMITTED, idempotency key, `receipt_id` | **Yes** (link) | −30 days after certification |
| `ballots` | Encrypted payloads | No | −1 year after certification |
| `audit_ledger` | Ordered encrypted payloads `(session_id, block_index)` | No | −1 year after certification |
| `security_audit_log` | Admin actions; **no voter identity** | No | 1 year, except legal hold |
| `voter_identities` | `(issuer, subject)` → `voter_id` | **Yes** | Kept; read-only to the runtime role |
| `provisioning_tokens` | Token **hashes**, expiry, consumed | Link | Not pruned yet 🔲 |
| `schema_migrations` | Applied migrations | No | Kept |

**Separation by design:** `ballots` / `audit_ledger` hold no `voter_id`, and `voter_participation` holds no payload. (The in-memory blockchain *does* store `voter_id` per block; see section 13.4.)

### 10.2 Database roles

| Role | Used by | Can | Cannot |
|---|---|---|---|
| `voting_migrator` | Migrations | DDL | Be used at runtime |
| `voting_app` | Voting API / engine | Runtime read/write; read `voter_identities` | Write identities; access tokens; DDL |
| `voting_admin` | Provisioning API, `admin_cli` | Read voters; manage tokens; insert identities | Touch ballots/ledger |
| `voting_backup` | Backups | Read for `pg_dump` | Write; access ML-KEM keys |
| retention role | `prune_retained_data` | Policy deletes | Anything else |

### 10.3 Synthetic dataset
400 voters · 15 candidates · 18 options · 8 sessions (3 completed, 1 active, 4 upcoming) · 2,000 eligibility rows. Seed 42 (`simulation/generate_synthetic_data.py`). Shared with the frontend via `npm run data`.

---

## 11. API design

### 11.1 Existing ✅

| Method | Path | App | Auth | Purpose |
|---|---|---|---|---|
| GET | `/sessions` | Voting | Voter JWT | Sessions the voter is eligible for |
| GET | `/sessions/{id}` | Voting | Voter JWT | Details + choices |
| POST | `/vote` | Voting | Voter JWT + `Idempotency-Key` | Cast → receipt |
| POST | `/admin/sessions/{id}/status` | Voting | `admin` | Change status (`reason` for early close) |
| POST | `/admin/sessions/{id}/certify` | Voting | `admin` | Certify |
| POST | `/admin/sessions/{id}/legal-hold` | Voting | `admin` | Legal hold on/off |
| GET | `/admin/check-auth` | Voting | `admin` + `DEV_ADMIN_CHECK_ENABLED=1` | Dev check |
| POST | `/provision` | Provisioning | JWT | Link identity using a one-time token |

### 11.2 Needed for the web app 🔲

| Method | Path | Purpose | Gap |
|---|---|---|---|
| GET | `/me` | Voter, name, `is_admin`, provisioned? | — |
| — | `/sessions` | Add `has_voted` per item | — |
| GET | `/sessions/{id}/results` | Published tally + turnout (COMPLETED + published only) | G3 |
| GET | `/receipts/{receipt_id}` | Confirm a receipt is recorded; never reveals the choice | G4 |
| GET | `/admin/overview` | Sessions, turnout, counts, recent audit events | — |
| POST | `/admin/sessions` | Create a DRAFT session | G5 |
| POST | `/admin/sessions/{id}/results` | Publish the offline tally | G3 |
| GET | `/admin/sessions/{id}/ledger` | Ledger + integrity status | G2 |
| GET | `/admin/audit-log` | `security_audit_log` | — |
| POST | `/admin/provisioning-tokens` | Issue a token (Provisioning API, `voting_admin`) | G5 |
| — | CORS | Allow the web app's origin | G6 |

### 11.3 Conventions
JSON + snake_case; errors `{ "detail": "…" }` with the codes in section 8.3; an `Idempotency-Key` (UUID) on mutating voter calls; unversioned during the prototype, `/v1` before any external consumer.

---

## 12. Identity and access control

1. **Authentication:** an external OIDC IdP. The APIs verify **RS256** JWTs via JWKS (`exp`, `iss`, `sub`, `aud` required).
2. **Identity linking:** `(iss, sub)` → `voter_id` only via a **one-time provisioning token**. An IdP account alone grants nothing.
3. **Authorisation:** voter = linked identity, scoped by `session_voters`; admin = `permissions` contains `"admin"`; early close = approver + reason (G7: same caller today).
4. **DB enforcement:** the runtime role cannot create identity links or read tokens.
5. **Web app:** mock login in the prototype (section 14.6); OIDC Authorization Code + PKCE in Phase C.

---

## 13. Security model

### 13.1 Assets
Ballot secrecy · ballot integrity · one-person-one-vote · voter PII · private keys · audit trail · availability during voting.

### 13.2 Trust boundaries
Browser ↔ API (TLS + JWT) · API ↔ DB (role credentials) · API ↔ IdP (JWKS) · online zones ↔ offline Z4 (manual one-way transfer of public bundles; read-only ballot export).

### 13.3 Threats and mitigations

| Threat | Mitigation | Status |
|---|---|---|
| Voter impersonation | OIDC + one-time provisioning link; runtime role can't write identities | ✅ |
| Double voting / races | PK on participation, reservation tokens, row locks, idempotency keys | ✅ |
| Server reads votes (ML-KEM) | API holds public keys only; private key offline | ✅ |
| Eavesdropping on the key exchange (BB84) | Error-rate abort; authenticated classical channel | ✅ simulated |
| Ciphertext tampering | AES-GCM tag + AAD; Fernet HMAC | ✅ |
| Moving a ballot across sessions | AAD binds `session_id`; bundle bound to session | ✅ ML-KEM |
| Deleting/reordering ledger rows in the DB | Hash chain only in memory | 🟡 G2 |
| Changing choices after approval | DB freeze trigger | ✅ |
| Rogue early close | Approver + reason + audit log | 🟡 G7 |
| Key theft | Keys never on API/DB hosts; encrypted PEM; CLI refuses in-repo paths | 🟡 not HSM |
| Over-retention | Retention policy + legal hold | ✅ · 🔲 scheduler |
| "Harvest now, decrypt later" | ML-KEM + AES-256 | ✅ mode B |

### 13.4 Known limitations
1. **Linkability:** participation records tie voters to *having voted*; the in-memory chain stores `voter_id` next to the ciphertext. **No anonymity claim.**
2. **BB84 is simulated:** protocol and analysis, not physical security.
3. **The tally officer** sees decrypted choices in memory (only aggregates are output); threshold decryption is future work.
4. **Single-file key custody:** no HSM, no k-of-n split.

---

# Part III — Frontend (QuantumVote web app)

## 14. Frontend design

### 14.1 Goals and non-goals
**Goals:**
1. Show the full **voter journey**: sign in → sessions → ballot → pipeline → receipt → verify → results.
2. Show the **admin view**: overview, turnout, results, lifecycle actions, BB84 health, ledger viewer, provisioning.
3. Make the distinctive technology **visible and understandable**: encoding, BB84 (incl. eavesdropper detection), encryption mode, ledger.
4. Match the `inspo/` look: dark dashboard cards, bold numbers, yellow/orange/white accents.
5. Make swapping mock data for the real API a **one-file change**.

**Non-goals (prototype):** real auth or security, real crypto in the browser (the pipeline is a *visual simulation* with realistic numbers), cross-device persistence, production hardening.

### 14.2 Stack

| Concern | Choice | Why |
|---|---|---|
| Build | **Vite 5** | Instant dev server, zero config |
| UI | **React 18 + TypeScript** | Components fit a dashboard; types mirror the API |
| Styling | **Tailwind CSS 3** | Tokens in one config; fast to match the inspo |
| Routing | **React Router 6** | Voter + admin areas; deep links |
| State | **Zustand** + `persist` | Tiny; votes survive reloads |
| Charts | **Custom SVG** (no chart library) | The inspo shapes (striped bars, semicircle gauge, rings, highlighted line band) need custom drawing anyway; smaller bundle |
| Animation | **Framer Motion** | Pipeline steps, transitions |
| Icons | **lucide-react** | Clean line icons |

### 14.3 Architecture

```
Pages (routes) ──► Feature components ──► Stores (Zustand) ──► services/api.ts ──► mocks/ (today)
                                                                    └──────────► apps/api.py (Phase C)
```
**Rule:** pages and components never import from `src/mocks/`. They only use `src/services/api.ts`.

### 14.4 Folder structure

```
frontend/
├── index.html · package.json · vite.config.ts · tailwind.config.ts · tsconfig.json
├── scripts/csv-to-json.mjs            # ../data/*.csv → src/mocks/data/*.json      ✅
└── src/
    ├── main.tsx · App.tsx · index.css                                             ✅
    ├── types/api.ts                   # types mirroring backend responses
    ├── services/api.ts                # the ONLY data-access entry point
    ├── mocks/ data/ (✅) · seed.ts · pipeline.ts · crypto.ts
    ├── stores/ authStore.ts · votingStore.ts
    ├── layouts/ VoterLayout.tsx · AdminLayout.tsx                                 ✅
    ├── pages/ Login (✅) · Provision · Sessions · Ballot · Casting · Receipt · Verify · Results · About
    │   └── admin/ Dashboard · SessionDetail · Ledger · Provisioning
    ├── components/ brand/ (✅) · ui/ · charts/ · voting/ · ledger/
    ├── hooks/ · utils/
```

### 14.5 Data model (mirrors the backend)

```ts
type SessionType   = 'candidate_election' | 'yes_no' | 'single_choice';
type SessionStatus = 'DRAFT' | 'APPROVED' | 'UPCOMING' | 'ACTIVE' | 'COMPLETED';
type CryptoMode    = 'bb84_fernet' | 'mlkem_aes256gcm';

interface Voter     { voter_id: string; name: string; department: string; role: string }
interface Session   { session_id: string; title: string; question: string; session_type: SessionType;
                      start_time: string; end_time: string; status: SessionStatus; has_voted?: boolean }
interface Choice    { id: string; label: string; kind: 'candidate' | 'option' }
interface SessionDetails extends Session { choices: Choice[] }
interface VoteReceipt { receipt_id: string; session_id: string; timestamp: string;
                        block_index: number; block_hash: string; num_qubits: number; crypto_mode: CryptoMode }
interface PipelineTrace {
  encoding:   { encoded_bits: string; num_qubits: number };
  bb84?:      { qber: number; qber_threshold: number; sifted_key_length: number; final_key_length: number;
                eavesdrop: boolean; secure: boolean; aborted: boolean; reason?: string };
  encryption: { mode: CryptoMode; ciphertext_preview: string };
  block:      { index: number; hash: string; prev_hash: string };
}
interface Block   { index: number; timestamp: string; prev_hash: string; hash: string; encrypted_vote: string }
type Tally = Record<string, number>;
```

**Seeded mock votes** (`mocks/seed.ts`, seed 42): completed sessions get 70–90% turnout with full ledgers; the active session SESS-004 is about 45% voted (the demo voter has not voted); upcoming sessions have none; about 2% of historical BB84 runs are aborts. **Demo clock:** "now" is fixed inside the SESS-004 window.

### 14.6 Service layer contract (`src/services/api.ts`)
Mock delay 300–800 ms. Same names as the real endpoints (section 11).

| Function | Real endpoint (Phase C) | Mock behaviour |
|---|---|---|
| `login(voterId, role)` | OIDC + PKCE | Sets authStore |
| `provision(token)` | `POST /provision` | Accepts `PROV-XXXX` |
| `getMe()` | `GET /me` | Voter + `isAdmin` |
| `getSessions()` | `GET /sessions` | Eligible sessions + `has_voted` |
| `getSession(id)` | `GET /sessions/{id}` | Details with labels |
| `castVote(...)` | `POST /vote` | Runs `mocks/pipeline.ts`; appends a block; updates the tally |
| `verifyReceipt(id)` | `GET /receipts/{id}` | Checks the block + chain |
| `getResults(id)` | `GET /sessions/{id}/results` | Only when COMPLETED (voters) |
| `admin.getOverview()` | `GET /admin/overview` | Sessions, turnout, BB84 stats |
| `admin.setStatus / certify / setLegalHold` | existing admin endpoints | Update the store |
| `admin.getLedger(id)` | `GET /admin/sessions/{id}/ledger` | Blocks |
| `admin.issueToken(voterId)` | `POST /admin/provisioning-tokens` | `PROV-XXXX` |

**Simulated errors** (same codes as section 8.3): 409 already voted · 400 not active · 403 not eligible · 422 BB84 abort (vote **not** recorded, retry offered) · 500 generic.

### 14.7 Vote pipeline simulation (signature feature)

| # | Voter label (default) | Technical detail (toggle) | Mock values |
|---|---|---|---|
| 1 | Checking eligibility | Eligible ✓, session active ✓, not yet voted ✓ | — |
| 2 | Preparing your ballot | Choice → index → bits → qubit diagram | `ceil(log2 n)` bits, MSB-first |
| 3 | Securing your vote | BB84: bases animation, sifting, error-rate gauge vs **11%**, privacy amplification → 256-bit key | 1–4% normally; ~25% with eavesdropper → **ABORT** |
| 4 | Encrypting | Mode badge + ciphertext preview | hex / base64 envelope |
| 5 | Recording on the ledger | New block: index, prev_hash → hash | SHA-256-like hex chain |
| 6 | Done | Receipt card | — |

**Presenter panel** (admins or `?demo=1`): eavesdropper on/off · crypto mode switch · speed slow/fast · reset demo.

### 14.8 Pages and flows

**Page principles (agreed):**
1. **One job per page.** Each page answers one question or completes one task; anything else is a link to its own page.
2. **Answer first, detail second.** The top of a page shows the outcome or the next action (e.g. "Your vote is waiting", "Result: Meera Joshi"); supporting data comes below.
3. **Nothing shown twice.** If something is highlighted (e.g. the waiting-vote card), it isn't repeated in the list below it.
4. **Technical detail on demand.** Voter pages use plain language; technical values sit behind a toggle or on admin/About pages (F5).
5. **Every page has the same frame:** back link (when nested) → status chips → title → one-line description → content → actions.

**14.8.1 Voter:** `Login → (first time) Provision → My Sessions → Ballot → Confirm → Casting → Receipt → Verify / Results`

| Route | Page | Its one job | Contents (top → bottom) |
|---|---|---|---|
| `/login` ✅ | Sign in | Choose who you are | Suggested demo voter · administrator · search all 400 voters |
| `/provision` ✅ | First-time setup | Link your account | One code field · prototype hint · "sign in as someone else" |
| `/sessions` ✅ | My sessions | See what needs your vote | Greeting + status line · yellow "Your vote is waiting" card(s) · tabs Open / Upcoming / Closed (waiting session not repeated) |
| `/sessions/:id` ✅ | Ballot | Make one choice | Status chips + closing time · question · choices (candidate grid / Yes-No tiles / lettered list) · sticky review bar · confirm dialog. Already voted / not open → a single explanatory panel instead |
| `/sessions/:id/casting` ✅ | Casting | Watch the vote being secured | Five plain steps · "Show technical details" toggle · outcome card (receipt, or eavesdropper abort + try again) |
| `/receipt/:id` ✅ | Receipt | Keep proof of your vote | Receipt card (ID, session, block, hash, protection) · privacy note · verify / download |
| `/verify` ✅ | Verify | Check a receipt | One input · result card · how-it-works note |
| `/sessions/:id/results` ✅ | Results | See who/what won | Row 1: result + turnout · Row 2: full count · Row 3: votes over time. **Closed sessions only** |
| `/about` ✅ | How it works | Understand the technology | On-this-page menu · the five steps (plain + technical) · what you can check · two encryption modes · what’s simulated |

**14.8.2 Admin** — split into one page per job instead of a single crowded dashboard:

| Route | Page | Its one job | Contents |
|---|---|---|---|
| `/admin` ✅ | Dashboard | See what needs attention | 4 KPIs · the live session (turnout + leader) · "needs action" list (e.g. sessions to certify) · links out |
| `/admin/sessions` ✅ | Sessions | Find a session | Filterable table: status, ballots/eligible, certified |
| `/admin/sessions/:id` ✅ | Session detail | Run one session | Header with lifecycle actions (close + reason, certify, legal hold) · tabs: Results · Turnout · Audit trail |
| `/admin/ledger` ✅ | Ledger | Prove integrity | Session picker · chain status · block list · validate · tamper demo |
| `/admin/security` ✅ | Key exchange | Watch BB84 health | Health ring · error-rate trend vs 11% limit · recent aborts |
| `/admin/provisioning` ✅ | Provisioning | Onboard voters | Issue a code for a voter · issued / used / expired list |
| `/admin/audit` ✅ | Audit log | Review admin actions | Filterable event list (no voter identities) |

**14.8.3 Shared:** QuantumVote wordmark; an always-visible **"Prototype — simulated data"** pill ✅; voter top bar ✅; admin sidebar + mobile drawer ✅.

### 14.9 Design system (from `inspo/`)

| Token | Value | Use |
|---|---|---|
| `bg` | `#0A0A0A` | Page |
| `surface` / `-2` / `-3` | `#161616` / `#1F1F1F` / `#2A2A2A` | Cards, nested, borders |
| `ink` / `muted` / `faint` | `#F5F5F5` / `#A3A3A3` / `#8C8C8C` | Text (all pass WCAG AA contrast on every surface) |
| `accent` | `#FFD02B` | **Primary**: buttons, highlights, main series |
| `alert` | `#F2491B` | Alerts, errors, BB84 aborts **only** |
| `success` | `#3DDC84` | Verified, positive deltas |
| `info` | `#1E6BFF` | Occasional feature card |
| radii | card 24px · tile 16px · pills full | |

**Motifs:** diagonal stripes for empty/remaining space · pill dropdowns · ↗ round icon buttons · delta chips · gauges/rings · Inter with large light tabular numerals.

**Inspo → app mapping:** allocation striped bars → live tally · risk gauge → turnout · portfolio health ring → BB84 health · portfolio line → votes over time · daily heatmap → voting activity · income bars → votes per department · ticker strip → session strip.

**Responsive:** desktop-first dashboards (12-column grid); voter pages fully usable from 360px; admin collapses to one column + drawer.

### 14.10 State and persistence
`authStore` (user, isAdmin, provisioned) and `votingStore` (votes, receipts, ledgers, tallies, admin changes, demo settings), both persisted to localStorage with try/catch fallback. Seeded once; "Reset demo" re-seeds.

### 14.11 Frontend decisions (agreed)

| # | Topic | Decision |
|---|---|---|
| F1 | Name | **QuantumVote** |
| F2 | Accent | **Yellow primary**; orange only for alerts/errors/aborts |
| F3 | Presenter panel | **Admins + `?demo=1`** |
| F4 | Results | Voters see results **only after COMPLETED**; admins anytime |
| F5 | Tone | **Plain language + "Show technical details" toggle**; admin/About fully technical |

---

# Part IV — Delivery

## 15. Non-functional requirements

| Area | Target (prototype) | Current |
|---|---|---|
| Vote latency | < 5 s incl. BB84, with a progress UI | Measure with `python -m demos.benchmark_voting` |
| Throughput | 400 voters per 12-hour window | Single process; pool 1–10 |
| Concurrency | No duplicates under parallel submits | ✅ tested |
| Durability | No lost committed votes | ✅ single transaction · 🟡 backups manual |
| Observability | Structured logs, request ids, audit log | 🟡 audit log only |
| Accessibility | WCAG 2.1 AA on voter screens | 🔲 frontend Phase 5 |
| Browsers | Last 2 versions of Chrome/Edge/Firefox/Safari; mobile voter pages | 🔲 |

---

## 16. Environments, configuration and pipeline

### 16.1 Environments

| Env | Storage | Crypto | Auth | Purpose |
|---|---|---|---|---|
| Local demo | In-memory | `bb84_fernet` | None | `demos/`, benchmark |
| Frontend prototype | Browser mock | Simulated | Mock | `frontend/` |
| Local dev/test | PostgreSQL (`TEST_DATABASE_URL`) | Either | Test JWTs | Integration tests |
| Staging 🔲 | PostgreSQL | `mlkem_aes256gcm` | IdP test tenant | End-to-end rehearsal + key-ceremony dry run |
| Production 🔲 | PostgreSQL + backups | `mlkem_aes256gcm` | IdP | Real internal elections |

### 16.2 Configuration
Full table in [README.md](../README.md#environment-variables). Key variables: `DATABASE_URL`, `ADMIN_DATABASE_URL`, `RETENTION_DATABASE_URL`, `USE_MEMORY_STORAGE`, `VOTING_CRYPTO_MODE`, `MLKEM_SESSION_REGISTRY_PATH`, `MLKEM_AUTHORITY_VERIFY_KEY_PATH`, `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URL`.

### 16.3 Run commands
Backend and frontend commands: [README.md](../README.md#common-commands). Everything runs from the repo root; scripts in folders use `python -m <folder>.<module>`.

### 16.4 Delivery pipeline (target 🔲)
1. **CI on every push:** `pytest`; PostgreSQL integration tests against a service container; `npm run build` for the frontend.
2. **Containers:** one API image (two process types), a static frontend build, managed PostgreSQL.
3. **Releases:** tag-based; migrations by `voting_migrator` before the new API starts.
4. **Secrets:** a per-environment secret store; never in git.

---

## 17. Testing strategy

| Level | What | Where | Status |
|---|---|---|---|
| Unit | Encoding, BB84 maths, MAC, Fernet, ML-KEM envelopes, blockchain | `tests/test_vol*`, `test_ballot_encoding`, `test_classical_channel`, `test_pqc_mlkem` | ✅ |
| Engine | Eligibility, duplicates, idempotency, aborts, concurrency | `tests/test_voting_engine`, `test_m3_integration`, `test_auth_key_provider` | ✅ |
| API | Endpoints, auth, errors, admin | `tests/test_api`, `test_auth`, `test_provisioning_api` | ✅ |
| DB integration | Migrations, reservations, retention, provisioning, M5 end to end | `tests/test_postgres_db`, `test_m5_api_postgres`, `test_admin_provisioning` | ✅ (need `TEST_DATABASE_URL`) |
| Key tooling | Key ceremony CLI incl. in-repo path / symlink / junction refusal | `tests/test_key_management_cli.py` | ✅ |
| Frontend | Browser end-to-end tests (playwright-core + installed Chrome): voter and admin journeys, 25 steps, incl. phone-width overflow checks | `frontend/e2e/`, `npm run test:e2e` | ✅ (component unit tests 🔲) |
| Security | Dependency audit, secret scanning | CI | 🔲 |

**Current:** 212 passed · 47 skipped · 0 failed.

---

## 18. Known gaps

| ID | Gap | Impact | Fix | Roadmap |
|---|---|---|---|---|
| **G1** | `bb84_fernet` + PostgreSQL discards the BB84 key; `get_tally` raises `NotImplementedError` | Those ballots **can't be counted** | Decide the production crypto mode (section 21, Q1) | B1 |
| **G2** | `audit_ledger` has no `prev_hash`/`hash` (migration 002 despite its name) | DB ledger not tamper-evident | Migration 007 + hashing in `finalize_vote` + `verify_ledger()` | B2 |
| **G3** | No results store / publication | No source for the results page | `session_results` + publish endpoint | B3 |
| **G4** | No receipt verification in PostgreSQL mode | Voters can't verify | `GET /receipts/{id}` | B3 |
| **G5** | Sessions/tokens only via repo, CSV or CLI | Admins can't run an election from the UI | Admin endpoints (section 11.2) | B4 |
| **G6** | No IdP, no CORS | Web app can't call the API | Choose an IdP; CORS / reverse proxy | B5, C1 |
| **G7** | Early close approver = caller | No real two-person rule | Pending approval + second admin | D |
| **G9** | Retention and backups not scheduled | Policy not enforced | Scheduled jobs | D |
| **G10** | No structured logs/metrics | Hard to operate | JSON logs, request ids, metrics | D |
| **G11** | Ballot linkability | Not anonymous | Research | E |
| ~~G8~~ | ~~Key CLI + test at the repo root~~ | — | **Resolved:** moved to `cli/` + `tests/`, repo-root guard updated, doc links fixed | ✅ |

---

## 19. Unified roadmap

Three workstreams run in parallel: **FE** (frontend), **BE** (backend) and **OPS** (environments/CI). The frontend uses mock data until **Phase C**, so FE and BE don't block each other.

### 19.1 Phases

| Phase | Workstream | Goal | Contents | Done when | Depends on |
|---|---|---|---|---|---|
| **0. Foundations** ✅ | All | Clean base | Repo reorg; tests green; key CLI moved; docs; FE scaffold + theme + layouts + mock data | Pushed (`main`) | — |
| **A1. Design system** ✅ | FE | Building blocks | `ui/` (Card, Button, Badge, DeltaChip, StatNumber, PillSelect, IconButton, Modal, Toast, Tabs, Table, Skeleton) + `charts/` (StripedBarChart, Gauge, RingScore, Heatmap, LineArea, Sparkline) on `/dev/ui` | All components render with sample data on desktop + mobile | 0 |
| **A2. Mock layer** ✅ | FE | Data + behaviour | `types/api.ts`, `mocks/` (dataset, seed, pipeline, SHA-256 hash-chained ledger, persisted db, demo clock), `services/api.ts`, `stores/` (auth, demo settings), `hooks/useApi`, inspector at `/dev/data` | Services return seeded data; all backend error cases simulated (verified by a scripted check) | A1 |
| **A3. Voter flow** ✅ | FE | Clickable voter journey | Login picker, Provision, Sessions, Ballot (3 types), Casting pipeline, Receipt, Verify, Results; page principles in §14.8 | A voter can vote in SESS-004 end to end, incl. eavesdropper abort + retry (verified by a scripted browser run) | A2 |
| **A4. Admin flow** ✅ | FE | Clickable admin area, one page per job | Dashboard, Sessions, Session detail + actions, Ledger + tamper demo, Key exchange, Provisioning, Audit log (§14.8.2) | An admin can close and certify a session and see the results (verified by a scripted browser run) | A2 |
| **A5. Polish** ✅ | FE | Presentation-ready | Presenter panel, About, empty/loading/error states, responsive + keyboard pass, collapsible admin sidebar, browser end-to-end tests | Demo run-through with no dead ends | A3, A4 |
| **B1. Crypto mode decision** | BE | Close G1 | Implement the decision from section 21, Q1 | Every stored ballot is countable | — |
| **B2. Ledger hashing** | BE | Close G2 | Migration 007, hash chain in `finalize_vote`, `verify_ledger()` | Tampering with a row is detected in tests | — |
| **B3. Results + receipts** | BE | Close G3, G4 | `session_results`, publish endpoint, `GET /sessions/{id}/results`, `GET /receipts/{id}` | Endpoints + tests | B2 |
| **B4. Admin API** | BE | Close G5 | `POST /admin/sessions`, `GET /admin/overview`, `GET /admin/sessions/{id}/ledger`, `GET /admin/audit-log`, `POST /admin/provisioning-tokens` | Election runnable without CLI/CSV | B2 |
| **B5. Web-app support** | BE | Close G6 (API side) | `/me`, `has_voted`, CORS | Frontend contract satisfied | — |
| **C1. Identity** | OPS/BE | Real login | Choose an IdP (section 21, Q2); configure test tenant; admin permission claim | Real JWTs accepted | B5 |
| **C2. Integration** | FE | Web app on the real API | Swap `services/api.ts` to `fetch`; keep `VITE_USE_MOCKS=1`; PKCE login | Voter + admin flows work against staging | A5, B1–B5, C1 |
| **C3. Pipeline + staging** | OPS | Repeatable delivery | CI (pytest + Postgres service + `npm run build`), containers, staging env, key-ceremony dry run | Green CI; staging election rehearsal | C2 |
| **D. Hardening** | All | Production-grade internal use | Two-person rules (G7), scheduled retention/backups (G9), observability (G10), HSM/KMS or threshold custody, accessibility audit, pen test | Sign-off checklist | C3 |
| **E. Research** | BE | Stronger privacy | Unlinkable ballots (mixnet / homomorphic tally / blind signatures), threshold ML-KEM, public bulletin board | Paper / prototype | D |

### 19.2 Dependency view

```
0 ✅ ──► A1 ──► A2 ──┬─► A3 ──┐
                     └─► A4 ──┴─► A5 ──┐
B1 ─────────────────────────────────────┤
B2 ──► B3 ──────────────────────────────┼──► C2 ──► C3 ──► D ──► E
       B4 ──────────────────────────────┤
B5 ──► C1 ──────────────────────────────┘
```

### 19.3 Next steps, in order
1. ~~**A1** design-system components (frontend)~~ ✅ (see `/dev/ui`)
2. ~~**A2** mock layer and services~~ ✅ (see `/dev/data`)
3. ~~**A3** voter flow~~ ✅
4. Decide **Q1** (production crypto mode) → **B1**
5. **B2** ledger hashing (can run in parallel with A3/A4)
6. ~~**A4** admin flow~~ ✅
7. **B3–B5** backend endpoints
8. ~~**A5** polish~~ ✅ → **demo-ready prototype**
9. **C1–C3** identity, integration, CI/staging

---

## 20. Decisions log

| # | Decision | Rationale | Date |
|---|---|---|---|
| D1 | Two explicit crypto modes; no silent fallback; never mix BB84 and ML-KEM secrets | Clear security claims | Before 2026-12 |
| D2 | ML-KEM private keys never online; offline tally | Server compromise must not reveal votes | Before 2026-12 |
| D3 | One-time provisioning tokens for identity linking | An IdP account alone must not grant a voter identity | Before 2026-12 |
| D4 | Separate DB roles per function | Least privilege | Before 2026-12 |
| D5 | Repo reorganised (`apps/`, `cli/`, `voting/core/`, `tests/`, `demos/`) | Navigability | 2026-12-10 |
| D6 | Frontend first, as a mock-data prototype behind an API-shaped service layer | Fast demo; cheap integration | 2026-12-10 |
| D7 | Frontend decisions F1–F5 (section 14.11) | User decisions | 2026-12-10 |
| D8 | Key-management CLI moved to `cli/`, its test to `tests/`; `REPO_ROOT` now points at the repo root | Consistent layout; keeps the "no keys in the repo" guard correct | 2026-12-10 |
| D9 | One master plan document (this file) replaces SYSTEM_DESIGN.md + FRONTEND_PLAN.md | One source of truth; no drift | 2026-12-10 |

---

## 21. Open decisions

| # | Question | Options | Needed by |
|---|---|---|---|
| **Q1** | Which crypto mode is used for real, database-backed elections? | (a) **ML-KEM only** in PostgreSQL; BB84 for demos/visualisation · (b) keep BB84 + store per-ballot keys (weakens the design) · (c) hybrid: run BB84 for display/audit, encrypt with ML-KEM | B1 |
| **Q2** | Which identity provider? | Keycloak (self-hosted) · Auth0 · Azure AD / Entra ID · Google Workspace | C1 |
| **Q3** | Where will staging/production be hosted? | University/organisation servers · a cloud provider · local-only demo | C3 |
| **Q4** | Is a real two-person rule required for early close and certification? | Yes (build in D) · No (document as accepted risk) | D |

All four are **parked** (decided 2026-12-11: frontend first, answer these later). They are tracked in section 22.

---

## 22. To-do list

Everything still to do, in order. Tick items here as they land. IDs link back to the gaps (section 18), roadmap phases (section 19) and open decisions (section 21).

### 22.1 Frontend — remaining (prototype is demo-ready)

- [ ] **Component tests** — Vitest + Testing Library for the service-layer rules (eligibility, one vote, idempotency, status machine) and key components (ChoiceGroup keyboard use, PipelineStepper states). The 25-step browser suite (`npm run test:e2e`) already covers the journeys.
- [ ] **Accessibility audit** — automated axe scan of every page, a screen-reader pass (NVDA) of the voter journey, and a check that every chart has a usable text alternative. Grey text contrast already fixed (all ≥ 4.5:1).
- [x] **Hide developer pages in production builds** — `/dev/ui` and `/dev/data` only exist in `npm run dev`.
- [ ] **Smaller first load** — the bundled 400-voter dataset makes the JS ~450 KB (114 KB gzipped); lazy-load the mock data and split admin pages into their own chunk.
- [ ] **Local time** — show the viewer's local time next to UTC on ballots, receipts and session cards.
- [ ] **Admin: create a session** (DRAFT → choices → eligible voters → approve) — UI first on mock data, then wire to `POST /admin/sessions` (needs B4).
- [ ] **Admin: publish results** step between close and certify (needs B3 / G3).
- [ ] **Admin: voter import** (CSV upload with validation preview) — needs a backend import endpoint.

### 22.2 Backend — Phase B (gives the frontend real data)

- [ ] **Q1 — decide the crypto mode for real elections** (recommended: ML-KEM only in PostgreSQL; BB84 for demos and visualisation). *Parked.*
- [ ] **B1 / G1** — implement the Q1 decision so every stored ballot can be counted.
- [ ] **B2 / G2** — migration 007: `prev_hash` + `block_hash` on `audit_ledger`, hashing in `finalize_vote`, `verify_ledger(session_id)`, tests that detect an edited row.
- [ ] **B3 / G3, G4** — `session_results` table + `POST /admin/sessions/{id}/results`, `GET /sessions/{id}/results`, `GET /receipts/{id}`.
- [ ] **B4 / G5** — `POST /admin/sessions`, `GET /admin/overview`, `GET /admin/sessions/{id}/ledger`, `GET /admin/audit-log`, `POST /admin/provisioning-tokens`, BB84 run history for the Key exchange page.
- [ ] **B5 / G6** — `GET /me`, `has_voted` on `GET /sessions`, CORS for the web app's origin.
- [ ] Optional: return a pipeline trace (error rate, key length, qubits, block hash) from `POST /vote` so the casting screen shows real values.

### 22.3 Integration and operations — Phase C

- [ ] **Q2 — choose the identity provider** (Keycloak / Auth0 / Entra ID / Google). *Parked.*
- [ ] **C1** — configure a test tenant; OIDC Authorization Code + PKCE login in the web app; `admin` permission claim.
- [ ] **C2** — replace each mock body in `frontend/src/services/api.ts` with `fetch()`; keep `VITE_USE_MOCKS=1` for offline demos; run `npm run test:e2e` against the real API.
- [ ] **Q3 — choose hosting** (organisation servers / cloud / local-only). *Parked.*
- [ ] **C3** — CI on every push (pytest + PostgreSQL service + `npm run build` + `npm run test:e2e`), container images, staging environment, key-ceremony dry run in staging.

### 22.4 Hardening — Phase D

- [ ] **Q4 — is a real two-person rule required?** *Parked.*
- [ ] **G7** — second-administrator approval for early close and certification (if Q4 = yes).
- [ ] **G9** — scheduled retention job and automated encrypted backups with restore tests.
- [ ] **G10** — structured JSON logs, request ids, basic metrics.
- [ ] HSM/KMS or threshold (k-of-n) custody for election keys; prune expired provisioning tokens.
- [ ] Accessibility sign-off (WCAG 2.1 AA) and an external penetration test.

### 22.5 Research — Phase E

- [ ] **G11** — unlinkable ballots (mixnet, homomorphic tally or blind signatures).
- [ ] Threshold ML-KEM decryption so no single tally officer sees every ballot.
- [ ] Publicly verifiable bulletin board.

### 22.6 Done (for reference)

- [x] Repository reorganised; all tests green; key-management CLI moved into `cli/`.
- [x] Master plan (this document) replacing the separate design docs.
- [x] Frontend A1–A5: design system, mock backend and service layer, voter journey, admin area (one page per job, collapsible sidebar), How it works page, presenter controls, error states, phone/tablet layouts, accessible contrast, 25-step browser test suite.
