# QuantumVote — Frontend Prototype System Design Plan

**Status:** Plan approved, decisions in section 13 (nothing built yet)
**Scope:** A frontend-only clickable prototype, branded **QuantumVote**, of the IPD quantum-safe voting system. It runs entirely in the browser on mock data and has no backend connection. It is built so the real FastAPI backend (`apps/api.py`) can be connected later without rewriting the UI.

---

## 1. Goals and non-goals

### Goals
1. Demonstrate the complete **voter journey**: log in → see eligible sessions → cast a ballot → watch the quantum/crypto pipeline → get a receipt → verify the vote → see results.
2. Demonstrate the **admin view**: session overview, turnout, results, session lifecycle actions, BB84 health and a blockchain ledger viewer.
3. Make the project's distinctive technology **visible and understandable**: quantum encoding, BB84 key exchange (including eavesdropper detection), encryption mode and the hash-linked ledger.
4. Use the visual language of the `inspo/` references: dark dashboard cards, bold numbers, yellow/orange/white accents.
5. Keep the code shaped so that swapping mock data for real API calls is a **one-layer change**.

### Non-goals (for now)
- Real authentication, OIDC or security guarantees.
- Real cryptography or quantum simulation in the browser. The pipeline is a *visual simulation* with realistic numbers.
- Persistence across devices. State lives in the browser only.
- Production hardening, accessibility audits or internationalization (these come later).

---

## 2. Tech stack

| Concern | Choice | Why |
|---|---|---|
| Build tool | **Vite** | Instant dev server, zero config |
| UI | **React 18 + TypeScript** | Component model fits a dashboard; types mirror the API contract |
| Styling | **Tailwind CSS** | Fast to match the inspo look; design tokens in one config |
| Routing | **React Router v6** | Voter and admin areas, deep links to sessions and receipts |
| State | **Zustand** (with `persist` → localStorage) | Tiny; cast votes survive page reloads |
| Charts | **Recharts** + small custom SVG components | Bars and lines from Recharts; gauge, heatmap and striped bars are custom SVG |
| Animation | **Framer Motion** | Vote pipeline step animation, card transitions |
| Icons | **lucide-react** | Clean line icons that match the inspo |
| Data | JSON generated from `data/*.csv` | Same synthetic dataset as the backend |

Everything lives in a new top-level `frontend/` folder. No Python code is touched.

---

## 3. Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                        Pages (routes)                        │
│  Login · Sessions · Ballot · Casting · Receipt · Verify ·    │
│  Results · Admin Dashboard · Admin Session · Ledger · About  │
└───────────────┬──────────────────────────────────────────────┘
                │ use hooks
┌───────────────▼──────────────────────────────────────────────┐
│                     Feature components                        │
│  SessionCard · BallotForm · PipelineStepper · ReceiptCard ·   │
│  TallyBars · TurnoutGauge · ActivityHeatmap · BlockChainView  │
└───────────────┬──────────────────────────────────────────────┘
                │
┌───────────────▼──────────────────────────────────────────────┐
│               State (Zustand stores)                          │
│  authStore (who is "logged in")                               │
│  votingStore (votes cast, receipts, ledgers, tallies)         │
└───────────────┬──────────────────────────────────────────────┘
                │ calls
┌───────────────▼──────────────────────────────────────────────┐
│          Service layer  — src/services/api.ts                 │
│  Same function names/shapes as the real FastAPI endpoints.    │
│  Today: mock implementation (delay + mock data + simulation)  │
│  Later: fetch() to apps/api.py                                │
└───────────────┬──────────────────────────────────────────────┘
                │
┌───────────────▼──────────────────────────────────────────────┐
│   Mock layer — src/mocks/                                     │
│   data/*.json (from CSV) · seed.ts (pre-generated votes) ·    │
│   pipeline.ts (BB84 / encryption / block simulation)          │
└──────────────────────────────────────────────────────────────┘
```

**Key rule:** pages and components never import from `src/mocks/` directly. They only use `src/services/api.ts`. That is what makes connecting the backend later trivial.

---

## 4. Folder structure

```
frontend/
├── index.html
├── package.json
├── vite.config.ts
├── tailwind.config.ts            # design tokens (section 9)
├── scripts/
│   └── csv-to-json.mjs           # converts ../data/*.csv → src/mocks/data/*.json
└── src/
    ├── main.tsx
    ├── App.tsx                   # router + layout shells
    ├── types/
    │   └── api.ts                # TypeScript types mirroring backend responses
    ├── services/
    │   └── api.ts                # the ONLY data-access entry point
    ├── mocks/
    │   ├── data/                 # generated JSON (voters, candidates, options, sessions…)
    │   ├── seed.ts               # deterministic pre-cast votes for completed/active sessions
    │   ├── pipeline.ts           # simulated encode → BB84 → encrypt → block
    │   └── crypto.ts             # fake-but-realistic hashes, ids, ciphertext strings
    ├── stores/
    │   ├── authStore.ts
    │   └── votingStore.ts
    ├── layouts/
    │   ├── VoterLayout.tsx       # top bar, voter nav
    │   └── AdminLayout.tsx       # sidebar, admin nav
    ├── pages/
    │   ├── LoginPage.tsx
    │   ├── ProvisionPage.tsx
    │   ├── SessionsPage.tsx
    │   ├── BallotPage.tsx
    │   ├── CastingPage.tsx
    │   ├── ReceiptPage.tsx
    │   ├── VerifyPage.tsx
    │   ├── ResultsPage.tsx
    │   ├── AboutPage.tsx
    │   └── admin/
    │       ├── DashboardPage.tsx
    │       ├── SessionDetailPage.tsx
    │       └── LedgerPage.tsx
    ├── components/
    │   ├── ui/                   # Card, Button, Badge, Chip, Dropdown, Modal, Toast, Skeleton
    │   ├── charts/               # StripedBarChart, Gauge, RingScore, Heatmap, Sparkline, LineArea
    │   ├── voting/               # SessionCard, BallotForm, ChoiceTile, PipelineStepper, ReceiptCard
    │   └── ledger/               # BlockCard, ChainView
    ├── hooks/                    # useSessions, useSession, useCastVote, useResults…
    └── utils/                    # formatting, time, seeded random
```

---

## 5. Data model (mirrors the backend)

Types in `src/types/api.ts` copy the real response shapes so the UI is already "API-shaped".

```ts
type SessionType   = 'candidate_election' | 'yes_no' | 'single_choice';
type SessionStatus = 'UPCOMING' | 'ACTIVE' | 'CLOSED' | 'COMPLETED';
type CryptoMode    = 'bb84_fernet' | 'mlkem_aes256gcm';

interface Voter     { voter_id: string; name: string; department: string; role: string }
interface Candidate { candidate_id: string; candidate_name: string }
interface Option    { option_id: string; option_label: string; option_type: string }

interface Session {                       // GET /sessions item
  session_id: string; title: string; question: string;
  session_type: SessionType; start_time: string; end_time: string;
  status: SessionStatus;
  has_voted?: boolean;                    // NEW — backend needs to add this later
}

interface SessionDetails extends Session { // GET /sessions/{id}
  choices: Choice[];                      // candidates OR options, resolved with labels
}
interface Choice { id: string; label: string; kind: 'candidate' | 'option' }

interface VoteReceipt {                   // POST /vote → engine.cast_vote()
  success: true; vote_id: string; session_id: string; voter_id: string;
  timestamp: string; block_index: number; block_hash: string;
  num_qubits: number; crypto_mode: CryptoMode;
}

interface PipelineTrace {                 // UI-only, shown on the Casting page
  encoding: { encoded_bits: string; num_qubits: number };
  bb84?: { qber: number; qber_threshold: number; sifted_key_length: number;
           final_key_length: number; eavesdrop: boolean; secure: boolean; aborted: boolean;
           reason?: string };
  encryption: { mode: CryptoMode; ciphertext_preview: string };
  block: { index: number; hash: string; prev_hash: string };
}

interface VerifyResult {                  // engine.verify_vote_on_blockchain()
  decryptable: boolean; verified: boolean; vote_id: string; session_id: string;
  block_index: number; block_hash: string;
}

interface Block { index: number; timestamp: string; prev_hash: string; hash: string;
                  vote_data: { voter_id: string; encrypted_vote: string } }

type Tally = Record<string /*choice id*/, number>;
```

### Mock dataset (from `data/`)
| File | Records | Used for |
|---|---|---|
| `voters.csv` | 400 | Login picker, admin voter stats |
| `candidates.csv` | 15 | Candidate ballots |
| `ballot_options.csv` | 18 | Yes/No and single-choice ballots |
| `voting_sessions.csv` | 8 (3 completed, 1 active, 4 upcoming) | Everything |
| `session_voters.csv` | 2,000 eligibility rows | Who sees which session; turnout denominators |
| `session_candidates.csv`, `session_options.csv` | junctions | Choices per session |

### Seeded votes (`mocks/seed.ts`)
With a deterministic RNG (seed 42, like the Python generator):
- **COMPLETED sessions** (SESS-001/002/003): 70–90% turnout, skewed tallies, a full ledger with blocks and timestamps spread over the voting window.
- **ACTIVE session** (SESS-004): about 45% turnout so far, so the dashboard has live-looking numbers. The demo voter has **not** voted yet.
- **UPCOMING sessions**: no votes.
- About 2% of historical BB84 runs are recorded as **aborted** (eavesdropper or noise), so the BB84 health widgets have something to show.

**Demo clock:** "now" is fixed at a moment inside the SESS-004 window (like `DEMO_REFERENCE_TIME` in the backend), so statuses and countdowns always look right.

---

## 6. Service layer contract

`src/services/api.ts` exports async functions named after the real endpoints. Each mock adds a realistic delay of 300–800 ms.

| Function | Real endpoint later | Mock behaviour |
|---|---|---|
| `login(voterId, role)` | OIDC provider (login redirect) | Sets the "logged in" user in authStore |
| `provision(token)` | `POST /provision` | Accepts any token in the form `PROV-XXXX` |
| `getMe()` | `GET /me` *(new)* | Returns voter + `isAdmin` |
| `getSessions()` | `GET /sessions` | Sessions the voter is eligible for, plus `has_voted` |
| `getSession(id)` | `GET /sessions/{id}` | Details with resolved choice labels |
| `castVote(sessionId, choice, opts)` | `POST /vote` (+ `Idempotency-Key`) | Runs `mocks/pipeline.ts`, appends a block, updates the tally, returns receipt + trace |
| `verifyVote(voteId, expectedChoice?)` | `GET /votes/{id}/verify` *(new)* | Checks the block exists and its hash chain is valid |
| `getResults(sessionId)` | `GET /sessions/{id}/results` *(new)* | Tally + turnout (only once completed, or for admins) |
| `admin.getOverview()` | `GET /admin/overview` *(new)* | All sessions, turnout, BB84 stats |
| `admin.setStatus(id, status, reason)` | `POST /admin/sessions/{id}/status` | Updates the session status |
| `admin.certify(id)` | `POST /admin/sessions/{id}/certify` | Marks certified |
| `admin.setLegalHold(id, active)` | `POST /admin/sessions/{id}/legal-hold` | Toggles hold |
| `admin.getLedger(id)` | `GET /admin/sessions/{id}/ledger` *(new)* | Blocks for the chain viewer |
| `admin.issueToken(voterId)` | CLI today → `POST /admin/provisioning-tokens` *(new)* | Generates `PROV-XXXX` |

Endpoints marked *(new)* do not exist in the backend yet. Section 12 lists them as the backend to-do.

### Error simulation
`castVote` can fail with the same errors the backend maps to HTTP codes, so the UI handles all of them from day one:

| Case | Backend code | UI behaviour |
|---|---|---|
| Already voted | 409 | "You've already voted" + link to receipt |
| Session not active | 400 | Ballot disabled, status banner |
| Not eligible | 403 | Session hidden / "not eligible" state |
| BB84 aborted (eavesdropper) | 422 | Pipeline shows red abort at the BB84 step; **vote not recorded**; "Retry" button |
| Generic failure | 500 | Toast + retry |

---

## 7. The vote pipeline simulation (signature feature)

The Casting page animates what `VotingEngine.cast_vote` does on the server. `mocks/pipeline.ts` produces realistic values for each step, and `PipelineStepper` reveals them one at a time (about 0.8–1.5 s per step).

Per decision 5, voters see **plain-language step labels** by default (e.g. "Checking eligibility" → "Preparing your ballot" → "Securing your vote" → "Encrypting" → "Recording on the ledger" → "Done"). A **"Show technical details"** toggle expands each step to show the values in the table below. Admins and the About page always show the technical view.

| # | Step | What the UI shows | Mock values |
|---|---|---|---|
| 1 | **Validate** | Eligibility ✓, session active ✓, not yet voted ✓ | — |
| 2 | **Quantum encoding (M3)** | Choice → index → bit string → qubit diagram (X gates on 1-bits) | Bits = choice index in `ceil(log2(n))` bits, MSB-first, choices sorted by ID |
| 3 | **BB84 key exchange (M2/M4)** | Alice/Bob basis animation, sifting, error-rate gauge vs **11% threshold**, privacy amplification → 256-bit key | Error rate about 1–4% normally; **about 25%** with the eavesdropper toggle → **ABORT** |
| 4 | **Encrypt** | Mode badge (`bb84_fernet` / `mlkem_aes256gcm`), ciphertext preview (truncated hex/base64) | Random hex or a base64 envelope |
| 5 | **Append to ledger** | New block sliding onto the chain: index, prev_hash → hash | SHA-256-looking hex chained from the previous block |
| 6 | **Receipt** | Success card with vote_id, block index and hash; "Verify" and "Download" buttons | — |

**Demo controls** (a collapsible "Presenter panel", visible to admins or with `?demo=1`):
- Eavesdropper on/off (forces the BB84 abort path).
- Crypto mode switch (`bb84_fernet` ↔ `mlkem_aes256gcm`).
- Speed: slow (for presenting) / fast.
- Reset the demo state (clears localStorage and re-seeds).

---

## 8. Pages and user flows

### 8.1 Voter flow
```
Login ─► (first time?) Provision ─► My Sessions ─► Ballot ─► Confirm modal
      ─► Casting (pipeline) ─► Receipt ─► Verify  /  Results (when completed)
```

| Route | Page | Contents |
|---|---|---|
| `/login` | **Login** | Brand panel; mock login: search and pick a voter (or "Demo voter V001"), plus an "Admin" option. A note that real login will use the organisation's identity provider. |
| `/provision` | **First-time setup** | Enter a provisioning token → "Identity linked to voter V001". Shown once per mock user. |
| `/sessions` | **My Sessions** | Tabs: Active · Upcoming · Completed. `SessionCard`: title, question, type chip, status badge, countdown or time window, "Voted ✓" badge, CTA (Vote / View results / Opens in…). |
| `/sessions/:id` | **Ballot** | Question, type-specific layout: **candidate_election** → grid of candidate tiles with initials avatar; **yes_no** → two (or three with Abstain) large tiles; **single_choice** → list of option tiles. Select → "Review vote" → confirm modal ("This cannot be changed"). |
| `/sessions/:id/casting` | **Casting** | `PipelineStepper` (section 7). Cannot navigate back mid-pipeline. |
| `/receipt/:voteId` | **Receipt** | Receipt card (vote_id, session, timestamp, block #, hash, crypto mode, qubits). Copy and download (JSON). A privacy note: the receipt does not reveal the choice. |
| `/verify` | **Verify my vote** | Paste a vote_id or open it from the receipt → chain check animation → "Recorded in block #N, chain intact ✓". |
| `/sessions/:id/results` | **Results** | Winner highlight, tally bars, turnout gauge, votes-over-time line. **Completed sessions only** for voters; for active sessions the page shows "Results will be available when voting closes". |
| `/about` | **How it works** | Short explainer of the pipeline with the same visuals, plus the prototype disclaimers. |

### 8.2 Admin flow
| Route | Page | Contents |
|---|---|---|
| `/admin` | **Dashboard** | KPI row (active sessions, total votes, avg turnout, BB84 success rate); session table; **turnout gauge** for the active session; **live tally striped bars**; **activity heatmap** (votes per day/hour); **BB84 health ring** (success rate, avg error rate, aborts); a recent-activity feed. |
| `/admin/sessions/:id` | **Session detail** | Header with status and actions: Open / Close / Certify / Legal hold (with confirm and reason). Results, turnout by department, votes-over-time, eligibility count, audit log of admin actions. |
| `/admin/sessions/:id/ledger` | **Ledger viewer** | Horizontal chain of `BlockCard`s (index, time, short prev_hash → hash, encrypted payload preview). A "Validate chain" button animates hash checks. A "Tamper" demo button modifies one block → the chain turns red from that point onward. |
| `/admin/provisioning` | **Provisioning tokens** | Pick a voter → issue a token (mock) → copy. List of issued and consumed tokens. |

### 8.3 Shared layout
- **Voter:** slim top bar (logo, "My Sessions", "Verify", "How it works", user menu).
- **Admin:** left sidebar (Dashboard, Sessions, Ledger, Provisioning, Settings) + top bar.
- Header wordmark: **QuantumVote**; browser title "QuantumVote".
- A **"Prototype — simulated data"** pill is always visible in the header.

---

## 9. Design system (from `inspo/`)

### Tokens (`tailwind.config.ts`)
| Token | Value | Use |
|---|---|---|
| `bg` | `#0A0A0A` | Page background |
| `surface` | `#161616` | Cards |
| `surface-2` | `#1F1F1F` | Nested panels, inputs |
| `border` | `#2A2A2A` | 1px card borders |
| `text` | `#F5F5F5` | Primary text |
| `muted` | `#8A8A8A` | Labels, axis text |
| `accent-yellow` | `#FFD02B` | Primary accent, highlights, main series |
| `accent-orange` | `#F2491B` | Alerts, aborts, secondary series |
| `accent-white` | `#FFFFFF` | Third series, selected states |
| `success` | `#3DDC84` | Positive deltas, "verified", "secure" |
| `info-blue` | `#1E6BFF` | Occasional feature card (like "Portfolio Health") |
| `radius-card` | `24px` | Large rounded cards |
| `radius-chip` | `9999px` | Pills, badges |

### Typography
- **Inter** (or Manrope): large light/regular numerals for KPIs (`text-5xl`, tabular-nums), small uppercase-free labels in `muted`.
- Pattern from the inspo: small label at the top left → huge number → small delta chip (`↗ 2.4%`).

### Visual motifs
- **Diagonal stripe pattern** for empty or remaining bar space and inactive heatmap cells (CSS `repeating-linear-gradient`).
- **Pill dropdowns** in card headers ("Monthly ⌄", "Asset class ⌄").
- **Round icon button** at the card's top right (↗) linking to detail.
- **Delta chips:** green for positive, orange-red for negative.
- **Gauge / ring** charts for scores (turnout, BB84 health).
- Subtle hover lift on cards; no heavy shadows.

### Component inventory
`Card`, `CardHeader`, `StatNumber`, `DeltaChip`, `Badge` (status), `Chip` (session type), `PillSelect`, `IconButton`, `Button` (primary yellow / secondary ghost / danger orange), `Modal`, `Toast`, `Skeleton`, `Tabs`, `Table`, `StripedBarChart`, `Gauge`, `RingScore`, `Heatmap`, `LineArea`, `Sparkline`, `PipelineStepper`, `QubitDiagram`, `BlockCard`, `ChainView`, `ReceiptCard`, `ChoiceTile`, `SessionCard`, `PresenterPanel`.

### Mapping inspo → this app
| Inspo widget | Becomes |
|---|---|
| "Allocation Performance" striped bars | Live tally per candidate/option |
| "Risk Score" semicircle gauge | Session turnout % |
| "Portfolio Health" ring | BB84 key-exchange health |
| "Portfolio Value" line + range tabs | Votes over time (1H / 6H / All) |
| "Daily Performance" heatmap calendar | Voting activity heatmap |
| "Portfolio Income" yellow/striped bars | Votes per department |
| Ticker strip (AAPL/META/AMZN) | Session strip: active/upcoming sessions with mini sparklines |

### Responsiveness
- Desktop first (dashboards) at ≥1280px with a 12-column grid.
- Voter pages fully usable on mobile (≥360px). Admin pages collapse to one column with the sidebar as a drawer.

---

## 10. State and persistence

| Store | Holds | Persisted |
|---|---|---|
| `authStore` | Current user (voter id, name, `isAdmin`), provisioned flag | ✓ |
| `votingStore` | Votes cast in this browser, receipts, per-session ledgers and tallies (seeded + new), admin changes (status, certify, hold), demo settings | ✓ |

- Seed data is generated once at first load; anything the user does layers on top.
- "Reset demo" wipes the stores and re-seeds.
- All persistence access is wrapped in try/catch, so the app works in private mode, just without persistence.

---

## 11. Build phases

| Phase | Deliverable | Contents |
|---|---|---|
| **0. Setup** | Running empty app | Vite + React + TS + Tailwind + Router; design tokens; CSV→JSON script; layout shells |
| **1. Design system** | Component library page (`/dev/ui`) | All `ui/` and `charts/` components with sample data |
| **2. Mock layer** | Data + services | Types, seed, `services/api.ts` with all mock functions and error cases |
| **3. Voter flow** | Fully clickable voter journey | Login, Provision, Sessions, Ballot (3 types), Casting pipeline, Receipt, Verify, Results |
| **4. Admin flow** | Admin dashboard | Dashboard, Session detail with actions, Ledger viewer with tamper demo, Provisioning |
| **5. Polish** | Presentation-ready | Presenter panel, About page, empty/loading/error states, responsive pass, keyboard focus states |

Each phase ends in a working app you can click through.

---

## 12. Later: connecting the real backend

When it's time to connect `apps/api.py`:

1. Replace the mock bodies in `src/services/api.ts` with `fetch()` calls. Pages, components and stores stay unchanged.
2. **Login:** pick an OIDC provider (Auth0 / Keycloak / Azure AD) and use a PKCE login library; send the JWT as `Authorization: Bearer`.
3. **Backend additions needed:**
   - CORS middleware in `apps/api.py` and `apps/provisioning_api.py` (or one reverse proxy serving both).
   - `GET /me`: voter id, name, admin flag.
   - `has_voted` in the `GET /sessions` items.
   - `GET /sessions/{id}/results`: tally + turnout (respecting session status).
   - `GET /votes/{vote_id}/verify`: wraps `verify_vote_on_blockchain`.
   - `GET /admin/overview` and `GET /admin/sessions/{id}/ledger`.
   - `POST /admin/provisioning-tokens` (currently CLI-only).
   - Optional: return a pipeline trace (error rate, key length, qubits) from `POST /vote` for the Casting page.
4. Keep the mock implementation available behind a `VITE_USE_MOCKS=1` flag for offline demos.

---

## 13. Decisions

| # | Topic | Decision |
|---|---|---|
| 1 | **Branding** | App name **QuantumVote** in the header, login page and browser title, with a simple text/wordmark logo. |
| 2 | **Accent colour** | **Yellow is primary** (buttons, highlights, main chart series). Orange is used only for alerts, errors and BB84 aborts. White is the third chart tone. |
| 3 | **Presenter panel** | Visible to **admins**, or to anyone who opens the app with **`?demo=1`**. Hidden from normal voters. |
| 4 | **Results visibility** | Voters see results **only after a session is completed**. Admins can see live tallies at any time. |
| 5 | **Voter-screen tone** | **Plain language by default** ("Securing your vote…", "Recorded"), with a **"Show technical details"** toggle that reveals the BB84 error rate, qubits, key length, encryption mode and hashes. Admin and About pages stay fully technical. |
