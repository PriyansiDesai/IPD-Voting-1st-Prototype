# IPD Voting — Quantum-Safe Voting Prototype

A research prototype of an electronic voting system that combines:

1. **Quantum vote encoding**: the ballot choice is encoded into qubits (Qiskit Aer simulation).
2. **BB84 quantum key distribution**: a simulated QKD protocol with finite-key security analysis produces a per-vote symmetric key.
3. **Ballot encryption** in one of two modes:
   - `bb84_fernet`: the BB84 key goes through HKDF-SHA256 and Fernet (AES-128-CBC + HMAC). This is the default.
   - `mlkem_aes256gcm`: NIST FIPS 203 ML-KEM, then HKDF-SHA256, then AES-256-GCM (the M5 post-quantum mode).
4. **Tamper-evident ledger**: a hash-linked blockchain per session, plus a PostgreSQL audit ledger.
5. **REST API**: FastAPI with OIDC/JWT authentication, voter provisioning and admin operations.

> ⚠️ This is a simulation and prototype, not production software. BB84 runs in software, not over a physical quantum channel. See [docs/CRYPTOGRAPHY_MODES.md](docs/CRYPTOGRAPHY_MODES.md).

---

## Folder layout

```
IPD-Voting-1st-Prototype/
├── apps/                  # Web APIs (FastAPI)
│   ├── api.py             #   main voting API
│   └── provisioning_api.py#   voter identity provisioning API
├── cli/                   # Command-line tools
│   ├── admin_cli.py       #   issue voter provisioning tokens
│   ├── key_management_cli.py # offline key ceremony (ML-DSA authority + ML-KEM session keys)
│   └── tally_cli.py       #   offline ML-KEM tally (needs external private key)
├── voting/                # Core application package
│   ├── core/              #   original "volume" modules (M1–M4)
│   │   ├── vol1_encoding.py
│   │   ├── vol2_bb84.py
│   │   ├── vol3_pqc.py
│   │   └── vol4_blockchain.py
│   ├── voting_engine.py   #   central orchestrator (VotingEngine)
│   ├── ballot_encoding.py
│   ├── classical_channel.py
│   ├── pqc_mlkem.py
│   ├── postgres_db.py
│   ├── admin_provisioning_repo.py
│   ├── setup_db.py
│   └── migrations/        #   SQL schema 001–006
├── frontend/              # QuantumVote web UI prototype (React + Vite, mock data)
├── demos/                 # Demos & benchmark
├── simulation/            # Synthetic data generator
├── data/                  # Synthetic CSV dataset
├── docs/                  # Design docs + project_overview.pdf
├── tests/                 # All tests (pytest)
├── pytest.ini
└── requirements.txt
```

---

## How a vote flows

```
Voter ──► apps/api.py (/vote, JWT auth)
            │
            ▼
   voting/voting_engine.py  (eligibility, duplicate-vote prevention, session rules)
            │
            ├─► voting/ballot_encoding.py   encode choice → bits → quantum circuit (M3)
            │
            ├─► [bb84_fernet]   voting/core/vol2_bb84.py ──► voting/classical_channel.py (Wegman-Carter MAC)
            │                    └─► voting/core/vol3_pqc.py  HKDF + Fernet encryption
            │
            ├─► [mlkem_aes256gcm] voting/pqc_mlkem.py  ML-KEM + HKDF + AES-256-GCM
            │
            ├─► voting/core/vol4_blockchain.py   append block to session chain
            │
            └─► voting/postgres_db.py  persist ballot + audit ledger
                (or in-memory when USE_MEMORY_STORAGE=1)

Tallying (ML-KEM mode): cli/tally_cli.py + external private key ──► VotingEngine.tally_mlkem_session
```

---

## What each file does

### `voting/core/`: original "volume" modules

| File | Milestone | What it does |
|---|---|---|
| `vol1_encoding.py` | M1 | Original quantum vote encoding (candidate → qubits → measurement). Used only by `demos/demo1.py`; replaced by `voting/ballot_encoding.py`. |
| `vol2_bb84.py` | M2/M4 | Simulated BB84 QKD: sifting, parameter estimation, error reconciliation, Toeplitz privacy amplification, finite-key bounds. |
| `vol3_pqc.py` | M2–M4 | `bb84_fernet` ballot encryption (HKDF-SHA256 + Fernet). Despite the name, this is **not** post-quantum crypto. |
| `vol4_blockchain.py` | M3 | `Block` / `Blockchain`: a SHA-256 hash-linked, tamper-evident vote ledger. |

### `voting/`: application package

| File | What it does |
|---|---|
| `voting_engine.py` | **Central orchestrator.** `VotingEngine` handles sessions, eligibility, casting votes, verification, tallying and all the error types. |
| `ballot_encoding.py` | M3 deterministic choice encoding (`encode_choice`, `decode_choice`, `prepare_circuit`). |
| `classical_channel.py` | Authenticated classical channel for BB84 (Wegman-Carter MAC over GF(2^128), frame allocation). |
| `pqc_mlkem.py` | M5 ML-KEM-768/1024 + AES-256-GCM ballot envelopes, election key authentication and private-key loading. |
| `postgres_db.py` | `PostgresVotingRepository`: migrations, ballot storage, audit ledger, retention. |
| `admin_provisioning_repo.py` | One-time voter provisioning tokens (issue and consume). |
| `setup_db.py` | Runs migrations and loads `data/*.csv` into PostgreSQL. |

### `apps/`, `cli/`, `demos/`

| File | Purpose |
|---|---|
| `apps/api.py` | Main voting REST API (`/sessions`, `/vote`, `/admin/sessions/...`). |
| `apps/provisioning_api.py` | Links an OIDC identity to a voter using a provisioning token (`/provision`). |
| `cli/admin_cli.py` | Issues a provisioning token for a voter. |
| `cli/key_management_cli.py` | Offline key ceremony: `generate-authority` (ML-DSA signing keypair) and `create-session` (per-session ML-KEM keypair + signed public bundle + registry entry). Refuses to write keys inside the repo. |
| `cli/tally_cli.py` | Offline, authorized tally for ML-KEM sessions, using an external private-key PEM. |
| `demos/demo1.py` | Original M1 end-to-end console demo (vol1 → vol4). |
| `demos/presentation_demo.py` | M3 → M4 → encryption console demo, including an eavesdropper scenario (in-memory). |
| `demos/api_presentation_demo.py` | Web/API presentation demo backed by PostgreSQL. |
| `demos/benchmark_voting.py` | Casts 300–400 votes through the full pipeline and reports timings. |
| `simulation/generate_synthetic_data.py` | Regenerates the synthetic dataset in `data/` (seed 42). |

### `data/`

Synthetic CSVs: 400 voters, 15 candidates, 18 ballot options, 8 sessions (`candidate_election`, `yes_no`, `single_choice`), plus the eligibility and assignment junction tables.

### `docs/`

- `MASTER_PLAN.md`: **start here.** The single master plan: actors, the whole stack, architecture, the election lifecycle, crypto, data, API, security, the frontend design, known gaps and the unified roadmap.
- `MLKEM_KEY_OPERATIONS.md`: key ceremony and tally runbook for ML-KEM mode.
- `CRYPTOGRAPHY_MODES.md`: the two encryption modes compared, and FIPS 203 notes.
- `DATABASE_ROLES.md`: least-privilege PostgreSQL roles.
- `BACKUP_RESTORE.md`: encrypted backup and restore procedure.
- `project_overview.pdf`: project overview.

---

## Setup

```bash
pip install -r requirements.txt
```

### Environment variables

| Variable | Used by | Meaning |
|---|---|---|
| `DATABASE_URL` | engine, setup_db, tally_cli | PostgreSQL DSN for the app |
| `USE_MEMORY_STORAGE=1` | engine | Skip PostgreSQL and keep everything in memory |
| `ADMIN_DATABASE_URL` | admin_cli, provisioning_api | DSN for the admin/provisioning role |
| `RETENTION_DATABASE_URL` | postgres_db | DSN for the retention/pruning role |
| `TEST_DATABASE_URL` | Postgres tests, api_presentation_demo | Test database |
| `VOTING_CRYPTO_MODE` | api | `bb84_fernet` (default) or `mlkem_aes256gcm` |
| `MLKEM_SESSION_REGISTRY_PATH`, `MLKEM_AUTHORITY_VERIFY_KEY_PATH` | api | ML-KEM election public-key registry and authority verify key |
| `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URL` | api, provisioning_api | JWT validation |
| `DEV_ADMIN_CHECK_ENABLED=1` | api | Enables the `/admin/check-auth` dev endpoint |
| `DEMO_REFERENCE_TIME` | generate_synthetic_data | Fixed "now" for reproducible session windows |

### Common commands

Run everything from the **repo root**, using `python -m` for scripts inside folders:

```bash
python -m demos.demo1                             # quick console demo
python -m demos.presentation_demo                 # M3/M4 demo with eavesdropper scenario
python -m demos.benchmark_voting --votes 350      # benchmark
python -m demos.api_presentation_demo             # web presentation demo (needs DATABASE_URL)
python -m voting.setup_db                         # create schema + load data (needs DATABASE_URL)
python -m cli.admin_cli V001                      # issue provisioning token (needs ADMIN_DATABASE_URL)
python -m cli.key_management_cli --help           # offline key ceremony (run outside the repo's folder for outputs)
python -m cli.tally_cli SESS-004 --private-key-file key.pem
uvicorn apps.api:app --reload                     # run the voting API
uvicorn apps.provisioning_api:app                 # run the provisioning API
python simulation/generate_synthetic_data.py      # regenerate data/
pytest                                            # run all tests
```

---

## Frontend (QuantumVote prototype)

A frontend-only clickable prototype that runs on mock data generated from `data/*.csv`. No backend is required. Its design and build phases are in [docs/MASTER_PLAN.md](docs/MASTER_PLAN.md) (Part III and section 19).

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173
npm run data         # regenerate src/mocks/data/*.json after changing data/*.csv
npm run build        # type-check + production build
npm run test:e2e     # end-to-end tests in your installed Chrome (starts its own server)
```
