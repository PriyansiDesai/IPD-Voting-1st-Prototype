// ─────────────────────────────────────────────────────────────────────────────
// The ONLY data-access entry point for pages and components.
//
// Today every function is backed by the in-browser mock (src/mocks/). In roadmap
// phase C2 each body becomes a fetch() to apps/api.py / apps/provisioning_api.py;
// names, arguments, return types and error codes already match those endpoints.
// See docs/MASTER_PLAN.md §11 and §14.6.
// ─────────────────────────────────────────────────────────────────────────────
import type {
  AdminOverview,
  AdminSessionSummary,
  AuditEvent,
  Bb84Run,
  Bb84Stats,
  CastVoteResult,
  CryptoMode,
  LedgerView,
  Me,
  ProvisioningToken,
  ReceiptVerification,
  Session,
  SessionDetails,
  SessionResults,
  SessionStatus,
  Voter,
  VoteReceipt,
} from '../types/api';
import { ApiError } from './errors';
import { useAuthStore } from '../stores/authStore';
import { useDemoStore } from '../stores/demoStore';
import { demoNow } from '../mocks/clock';
import { BASE_SESSIONS, CHOICES_BY_SESSION, ELIGIBLE_BY_SESSION, SESSION_BY_ID, VOTER_BY_ID, VOTERS, isEligible } from '../mocks/dataset';
import { getDb, resetDb, subscribeDb, updateDb, type DemoDb } from '../mocks/db';
import { nextBlock, verifyChain } from '../mocks/ledger';
import { QBER_THRESHOLD, runPipeline } from '../mocks/pipeline';
import { liveRng } from '../mocks/rng';

/* ── helpers ──────────────────────────────────────────────────────────────── */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Simulated network latency. */
const latency = (min = 220, max = 600) => sleep(min + Math.random() * (max - min));

const nowIso = () => demoNow().toISOString();
const ADMIN_ID = 'admin-demo';

function principal() {
  const p = useAuthStore.getState().principal;
  if (!p) throw new ApiError(401, 'unauthenticated', 'Not authenticated');
  return p;
}

/** A signed-in, provisioned voter (mirrors get_current_principal + get_voter_id_by_identity). */
function requireVoter(db: DemoDb): string {
  const p = principal();
  if (p.kind !== 'voter') throw new ApiError(403, 'forbidden', 'This action is for voters.');
  if (!VOTER_BY_ID.has(p.voter_id)) throw new ApiError(403, 'forbidden', 'Unknown identity');
  if (!db.linked[p.voter_id]) throw new ApiError(403, 'not_provisioned', 'Your account is not linked to a voter yet.');
  return p.voter_id;
}

/** Mirrors require_admin. */
function requireAdmin() {
  const p = principal();
  if (p.kind !== 'admin') throw new ApiError(403, 'forbidden', 'Admin permission required');
}

function sessionOf(db: DemoDb, sessionId: string): Session {
  const base = SESSION_BY_ID.get(sessionId);
  if (!base) throw new ApiError(404, 'session_not_found', `Session ${sessionId} not found.`);
  return { ...base, status: db.sessionMeta[sessionId].status };
}

function ballotsIn(db: DemoDb, sessionId: string) {
  return db.ledgers[sessionId].length - 1; // minus genesis
}

function audit(db: DemoDb, action: string, sessionId: string | null, details: string) {
  const id = (db.audit[db.audit.length - 1]?.id ?? 0) + 1;
  db.audit.push({ id, timestamp: nowIso(), action, session_id: sessionId, details });
}

function summary(db: DemoDb, sessionId: string): AdminSessionSummary {
  const s = sessionOf(db, sessionId);
  const meta = db.sessionMeta[sessionId];
  const eligible = ELIGIBLE_BY_SESSION.get(sessionId)?.size ?? 0;
  const ballots = ballotsIn(db, sessionId);
  return {
    ...s,
    eligible_voters: eligible,
    ballots,
    turnout: eligible ? ballots / eligible : 0,
    certified_at: meta.certified_at,
    closed_at: meta.closed_at,
    legal_hold: meta.legal_hold,
  };
}

function buildResults(db: DemoDb, sessionId: string): SessionResults {
  const s = sessionOf(db, sessionId);
  const choices = CHOICES_BY_SESSION.get(sessionId) ?? [];
  const tally = db.tallies[sessionId];
  const total = ballotsIn(db, sessionId);
  const eligibleSet = ELIGIBLE_BY_SESSION.get(sessionId) ?? new Set<string>();

  const entries = choices
    .map((choice) => ({ choice, votes: tally[choice.id] ?? 0, share: total ? (tally[choice.id] ?? 0) / total : 0 }))
    .sort((a, b) => b.votes - a.votes || a.choice.label.localeCompare(b.choice.label));
  const top = entries[0]?.votes ?? 0;

  // Votes per hour from ledger timestamps.
  const start = Date.parse(s.start_time);
  const end = Math.min(Date.parse(s.end_time), demoNow().getTime());
  const hours = Math.max(1, Math.ceil((end - start) / 3_600_000));
  const buckets = new Array<number>(hours).fill(0);
  for (const b of db.ledgers[sessionId].slice(1)) {
    const h = Math.floor((Date.parse(b.timestamp) - start) / 3_600_000);
    if (h >= 0 && h < hours) buckets[h] += 1;
  }
  const votes_over_time = buckets.map((value, i) => {
    const d = new Date(start + i * 3_600_000);
    const label = hours > 24 ? `${d.getUTCDate()}/${d.getUTCMonth() + 1} ${String(d.getUTCHours()).padStart(2, '0')}:00` : `${String(d.getUTCHours()).padStart(2, '0')}:00`;
    return { label, value };
  });

  // Turnout by department.
  const byDept = new Map<string, { eligible: number; voted: number }>();
  for (const vid of eligibleSet) {
    const dept = VOTER_BY_ID.get(vid)?.department ?? 'Unknown';
    const row = byDept.get(dept) ?? { eligible: 0, voted: 0 };
    row.eligible += 1;
    if (db.participation[sessionId][vid]) row.voted += 1;
    byDept.set(dept, row);
  }

  return {
    session_id: sessionId,
    title: s.title,
    status: s.status,
    total_ballots: total,
    eligible_voters: eligibleSet.size,
    turnout: eligibleSet.size ? total / eligibleSet.size : 0,
    tally: entries,
    winner_ids: top > 0 ? entries.filter((e) => e.votes === top).map((e) => e.choice.id) : [],
    votes_over_time,
    turnout_by_department: [...byDept.entries()].map(([department, r]) => ({ department, ...r })).sort((a, b) => a.department.localeCompare(b.department)),
  };
}

/* ── auth & identity ──────────────────────────────────────────────────────── */

/** GET /me (new endpoint, gap in §11.2). */
export async function getMe(): Promise<Me> {
  await latency(120, 300);
  const p = principal();
  if (p.kind === 'admin') return { voter_id: null, name: 'Election Administrator', is_admin: true, provisioned: true };
  const v = VOTER_BY_ID.get(p.voter_id);
  if (!v) throw new ApiError(403, 'forbidden', 'Unknown identity');
  return { voter_id: v.voter_id, name: v.name, department: v.department, is_admin: false, provisioned: !!getDb().linked[v.voter_id] };
}

/** POST /provision — link the signed-in identity to a voter using a one-time code. */
export async function provision(token: string): Promise<{ status: 'success'; voter_id: string }> {
  await latency(400, 800);
  const p = principal();
  if (p.kind !== 'voter') throw new ApiError(403, 'forbidden', 'Only voters can be provisioned.');
  const code = token.trim().toUpperCase();
  return updateDb((db) => {
    const rec = db.tokens.find((t) => t.token === code);
    if (!rec || rec.consumed_at || Date.parse(rec.expires_at) < demoNow().getTime()) {
      throw new ApiError(400, 'invalid_token', 'This code is invalid, expired or has already been used.');
    }
    if (rec.voter_id !== p.voter_id) throw new ApiError(400, 'invalid_token', 'This code was issued to a different voter.');
    rec.consumed_at = nowIso();
    db.linked[p.voter_id] = true;
    return { status: 'success' as const, voter_id: p.voter_id };
  });
}

/* ── voter endpoints ──────────────────────────────────────────────────────── */

/** GET /sessions — sessions the voter is eligible for (+ has_voted, a backend gap). */
export async function getSessions(): Promise<Session[]> {
  await latency();
  const db = getDb();
  const voterId = requireVoter(db);
  return BASE_SESSIONS.filter((s) => isEligible(s.session_id, voterId)).map((s) => ({
    ...sessionOf(db, s.session_id),
    has_voted: !!db.participation[s.session_id][voterId],
  }));
}

/** GET /sessions/{id} */
export async function getSession(sessionId: string): Promise<SessionDetails> {
  await latency();
  const db = getDb();
  const voterId = requireVoter(db);
  const s = sessionOf(db, sessionId);
  if (!isEligible(sessionId, voterId)) throw new ApiError(404, 'session_not_found', 'Session not found or not assigned to this voter');
  return { ...s, has_voted: !!db.participation[sessionId][voterId], choices: CHOICES_BY_SESSION.get(sessionId) ?? [] };
}

/** The voter's own receipt for a session, if they voted (used for "View receipt"). */
export async function getMyReceipt(sessionId: string): Promise<VoteReceipt | null> {
  await latency(120, 300);
  const db = getDb();
  const voterId = requireVoter(db);
  const part = db.participation[sessionId]?.[voterId];
  if (!part) return null;
  const r = db.receipts[part.receipt_id];
  return { ...r, block_hash: db.ledgers[sessionId][r.block_index].hash };
}

/** A receipt by id — only the voter who owns it can open it (part of GET /receipts/{id}). */
export async function getReceipt(receiptId: string): Promise<VoteReceipt & { session_title: string }> {
  await latency(150, 350);
  const db = getDb();
  const voterId = requireVoter(db);
  const r = db.receipts[receiptId];
  const owned = r && db.participation[r.session_id]?.[voterId]?.receipt_id === receiptId;
  if (!owned) throw new ApiError(404, 'not_found', 'Receipt not found.');
  return { ...r, block_hash: db.ledgers[r.session_id][r.block_index].hash, session_title: SESSION_BY_ID.get(r.session_id)?.title ?? r.session_id };
}

/**
 * POST /vote  (header Idempotency-Key)
 * Same rule order as VotingEngine.cast_vote + reserve_vote; crypto failures record nothing.
 */
export async function castVote(
  sessionId: string,
  choiceId: string,
  opts: { idempotencyKey: string; eavesdrop?: boolean; cryptoMode?: CryptoMode },
): Promise<CastVoteResult> {
  await latency(500, 900);
  const demo = useDemoStore.getState();
  const mode = opts.cryptoMode ?? demo.cryptoMode;
  const eavesdrop = opts.eavesdrop ?? demo.eavesdrop;

  // Set when BB84 aborts: the run is saved to the log, then the error is thrown outside the update.
  let abort: ApiError | null = null;

  const result = updateDb((db) => {
    const voterId = requireVoter(db);
    const s = sessionOf(db, sessionId);
    const choices = CHOICES_BY_SESSION.get(sessionId) ?? [];
    if (!choices.some((c) => c.id === choiceId)) throw new ApiError(422, 'invalid_choice', 'Choice not valid for session.');
    if (s.status !== 'ACTIVE') throw new ApiError(400, 'session_inactive', `Session ${sessionId} is not ACTIVE.`);
    const now = demoNow().getTime();
    if (now < Date.parse(s.start_time) || now >= Date.parse(s.end_time)) {
      throw new ApiError(400, 'session_inactive', 'Current time is outside the valid session window.');
    }
    if (!isEligible(sessionId, voterId)) throw new ApiError(403, 'not_eligible', `You are not eligible to vote in ${s.title}.`);

    const existing = db.participation[sessionId][voterId];
    if (existing) {
      if (existing.idempotency_key === opts.idempotencyKey) {
        // Idempotent replay: same request → same receipt.
        const r = db.receipts[existing.receipt_id];
        const block = db.ledgers[sessionId][r.block_index];
        return {
          receipt: { ...r, block_hash: block.hash },
          trace: { encoding: { choice_index: -1, choice_count: choices.length, encoded_bits: '', num_qubits: r.num_qubits } },
        };
      }
      throw new ApiError(409, 'duplicate_vote', 'Voter has already cast a vote.');
    }

    const rng = liveRng();
    const { trace, stored } = runPipeline({ rng, choices, choiceId, mode, eavesdrop, sessionId });
    if (trace.bb84) db.bb84Runs.push({ ts: nowIso(), session_id: sessionId, qber: trace.bb84.qber, secure: trace.bb84.secure });

    if (!stored) {
      // Fail closed: no ballot, block or participation is recorded; the voter may retry.
      abort = new ApiError(
        422,
        'crypto_failure',
        `Cryptographic pipeline failed: BB84 security check failed: ${trace.bb84?.reason ?? 'unknown'}`,
        trace,
      );
      return null;
    }

    const chain = db.ledgers[sessionId];
    const lastTs = Date.parse(chain[chain.length - 1].timestamp);
    const ts = new Date(Math.max(now, lastTs + 1000)).toISOString();
    const block = nextBlock(chain, ts, stored);
    chain.push(block);
    db.tallies[sessionId][choiceId] = (db.tallies[sessionId][choiceId] ?? 0) + 1;

    const receiptId = rng.uuid();
    db.participation[sessionId][voterId] = { receipt_id: receiptId, block_index: block.index, timestamp: ts, idempotency_key: opts.idempotencyKey };
    db.receipts[receiptId] = { receipt_id: receiptId, session_id: sessionId, block_index: block.index, timestamp: ts, crypto_mode: mode, num_qubits: trace.encoding.num_qubits };

    trace.block = { index: block.index, prev_hash: block.prev_hash, hash: block.hash };
    return {
      receipt: { receipt_id: receiptId, session_id: sessionId, timestamp: ts, block_index: block.index, block_hash: block.hash, num_qubits: trace.encoding.num_qubits, crypto_mode: mode },
      trace,
    } satisfies CastVoteResult;
  });

  if (abort || !result) throw abort ?? new ApiError(422, 'crypto_failure', 'Cryptographic pipeline failed.');
  return result;
}

/** GET /receipts/{id} (new endpoint, gap G4). Never reveals the choice. */
export async function verifyReceipt(receiptId: string): Promise<ReceiptVerification> {
  await latency(600, 1000);
  principal();
  const db = getDb();
  const id = receiptId.trim().toLowerCase();
  const r = db.receipts[id];
  if (!r) return { found: false, receipt_id: id };
  const view = verifyChain(db.ledgers[r.session_id]);
  const block = view.blocks[r.block_index];
  return {
    found: true,
    receipt_id: id,
    session_id: r.session_id,
    session_title: SESSION_BY_ID.get(r.session_id)?.title,
    block_index: r.block_index,
    block_hash: block?.hash,
    timestamp: r.timestamp,
    chain_valid: view.chain_valid,
  };
}

/** GET /sessions/{id}/results (new endpoint, gap G3). Voters only see completed sessions. */
export async function getResults(sessionId: string): Promise<SessionResults> {
  await latency();
  const db = getDb();
  const p = principal();
  const s = sessionOf(db, sessionId);
  if (p.kind === 'voter') {
    const voterId = requireVoter(db);
    if (!isEligible(sessionId, voterId)) throw new ApiError(404, 'session_not_found', 'Session not found or not assigned to this voter');
    if (s.status !== 'COMPLETED') throw new ApiError(403, 'results_not_available', 'Results will be available when voting closes.');
  }
  return buildResults(db, sessionId);
}

/* ── admin endpoints ──────────────────────────────────────────────────────── */

export const admin = {
  /** GET /admin/overview */
  async getOverview(): Promise<AdminOverview> {
    await latency();
    requireAdmin();
    const db = getDb();
    const sessions = BASE_SESSIONS.map((s) => summary(db, s.session_id));
    const completed = sessions.filter((s) => s.status === 'COMPLETED');
    const runs = db.bb84Runs;
    const secure = runs.filter((r) => r.secure);

    const perDay = new Map<string, number>();
    for (const chain of Object.values(db.ledgers)) {
      for (const b of chain.slice(1)) {
        const day = b.timestamp.slice(0, 10);
        perDay.set(day, (perDay.get(day) ?? 0) + 1);
      }
    }

    return {
      now: nowIso(),
      sessions,
      totals: {
        voters: VOTERS.length,
        ballots: sessions.reduce((a, s) => a + s.ballots, 0),
        active_sessions: sessions.filter((s) => s.status === 'ACTIVE').length,
        avg_turnout_completed: completed.length ? completed.reduce((a, s) => a + s.turnout, 0) / completed.length : 0,
      },
      bb84: {
        runs: runs.length,
        secure_runs: secure.length,
        aborted_runs: runs.length - secure.length,
        secure_rate: runs.length ? secure.length / runs.length : 1,
        avg_qber: secure.length ? secure.reduce((a, r) => a + r.qber, 0) / secure.length : 0,
        qber_threshold: QBER_THRESHOLD,
      },
      daily_activity: [...perDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, votes]) => ({ date, votes })),
      recent_events: [...db.audit].reverse().slice(0, 10),
    };
  },

  /** Session detail for admins: summary, live results, audit trail. */
  async getSession(sessionId: string): Promise<{ summary: AdminSessionSummary; results: SessionResults; audit: AuditEvent[] }> {
    await latency();
    requireAdmin();
    const db = getDb();
    return {
      summary: summary(db, sessionId),
      results: buildResults(db, sessionId),
      audit: db.audit.filter((e) => e.session_id === sessionId).reverse(),
    };
  },

  /** POST /admin/sessions/{id}/status — same state machine as update_session_status. */
  async setStatus(sessionId: string, newStatus: SessionStatus, reason?: string): Promise<{ status: 'success' }> {
    await latency(400, 800);
    requireAdmin();
    return updateDb((db) => {
      const s = sessionOf(db, sessionId);
      const meta = db.sessionMeta[sessionId];
      const current = meta.status;
      const transitions: Record<SessionStatus, SessionStatus[]> = {
        DRAFT: ['APPROVED', 'COMPLETED'],
        APPROVED: ['ACTIVE', 'COMPLETED'],
        UPCOMING: ['ACTIVE', 'COMPLETED'],
        ACTIVE: ['COMPLETED'],
        COMPLETED: [],
      };
      if (current === newStatus) return { status: 'success' as const };
      if (!transitions[current].includes(newStatus)) {
        throw new ApiError(400, 'invalid_transition', `Invalid transition from ${current} to ${newStatus}`);
      }
      const now = demoNow().getTime();
      if (newStatus === 'ACTIVE' && (now < Date.parse(s.start_time) || now >= Date.parse(s.end_time))) {
        throw new ApiError(400, 'invalid_transition', 'Cannot open session outside of its configured time window.');
      }
      if (newStatus === 'COMPLETED') {
        const early = now < Date.parse(s.end_time);
        if (early && !reason?.trim()) {
          throw new ApiError(400, 'invalid_transition', 'Early closure requires a second approver and a recorded reason.');
        }
        meta.closed_at = nowIso();
        meta.early_close_reason = early ? reason!.trim() : null;
      }
      meta.status = newStatus;
      audit(db, 'STATUS_CHANGE', sessionId, `Transitioned from ${current} to ${newStatus}. Approver: ${ADMIN_ID}. Reason: ${reason?.trim() || 'N/A'}`);
      return { status: 'success' as const };
    });
  },

  /** POST /admin/sessions/{id}/certify */
  async certify(sessionId: string): Promise<{ status: 'success' }> {
    await latency(400, 800);
    requireAdmin();
    return updateDb((db) => {
      const meta = db.sessionMeta[sessionId];
      if (!meta || meta.status !== 'COMPLETED') throw new ApiError(400, 'invalid_transition', `Session ${sessionId} not found or not in COMPLETED status.`);
      meta.certified_at = nowIso();
      audit(db, 'CERTIFY_SESSION', sessionId, `Session certified by ${ADMIN_ID}`);
      return { status: 'success' as const };
    });
  },

  /** POST /admin/sessions/{id}/legal-hold */
  async setLegalHold(sessionId: string, active: boolean): Promise<{ status: 'success' }> {
    await latency(300, 600);
    requireAdmin();
    return updateDb((db) => {
      sessionOf(db, sessionId);
      db.sessionMeta[sessionId].legal_hold = active;
      const action = active ? 'PLACED' : 'REMOVED';
      audit(db, `LEGAL_HOLD_${action}`, sessionId, `Legal hold ${action.toLowerCase()} by ${ADMIN_ID}`);
      return { status: 'success' as const };
    });
  },

  /** GET /admin/sessions/{id}/ledger (new endpoint, needs gap G2). */
  async getLedger(sessionId: string): Promise<LedgerView> {
    await latency(300, 700);
    requireAdmin();
    const db = getDb();
    sessionOf(db, sessionId);
    return { session_id: sessionId, ...verifyChain(db.ledgers[sessionId]) };
  },

  /** Demo only: alter one stored ballot without re-hashing, to show tamper detection. */
  async tamperBlock(sessionId: string, blockIndex: number): Promise<void> {
    await latency(200, 400);
    requireAdmin();
    updateDb((db) => {
      const b = db.ledgers[sessionId]?.[blockIndex];
      if (!b || blockIndex === 0) throw new ApiError(404, 'not_found', 'Block not found.');
      const v = b.encrypted_vote;
      b.encrypted_vote = v.slice(0, 12) + (v[12] === 'A' ? 'B' : 'A') + v.slice(13);
    });
  },

  /** Key-exchange history (newest last) for the BB84 health page. */
  async getBb84Runs(limit = 120): Promise<{ runs: Bb84Run[]; stats: Bb84Stats }> {
    await latency();
    requireAdmin();
    const runs = getDb().bb84Runs;
    const secure = runs.filter((r) => r.secure);
    return {
      runs: runs.slice(-limit),
      stats: {
        runs: runs.length,
        secure_runs: secure.length,
        aborted_runs: runs.length - secure.length,
        secure_rate: runs.length ? secure.length / runs.length : 1,
        avg_qber: secure.length ? secure.reduce((a, r) => a + r.qber, 0) / secure.length : 0,
        qber_threshold: QBER_THRESHOLD,
      },
    };
  },

  /** GET /admin/audit-log */
  async getAuditLog(): Promise<AuditEvent[]> {
    await latency();
    requireAdmin();
    return [...getDb().audit].reverse();
  },

  /** POST /admin/provisioning-tokens */
  async issueToken(voterId: string): Promise<ProvisioningToken> {
    await latency(400, 700);
    requireAdmin();
    const voter = VOTER_BY_ID.get(voterId);
    if (!voter) throw new ApiError(404, 'not_found', `Unknown voter: ${voterId}`);
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const rng = liveRng();
    const part = () => Array.from({ length: 4 }, () => rng.pick(alphabet.split(''))).join('');
    const token = `PROV-${part()}-${part()}`;
    const created = demoNow().getTime();
    const rec = { token, voter_id: voterId, created_at: new Date(created).toISOString(), expires_at: new Date(created + 3_600_000).toISOString(), consumed_at: null };
    updateDb((db) => {
      db.tokens.push(rec);
    });
    return { ...rec, voter_name: voter.name };
  },

  /** Provisioning tokens, newest first. */
  async listTokens(): Promise<ProvisioningToken[]> {
    await latency();
    requireAdmin();
    return [...getDb().tokens]
      .reverse()
      .map((t) => ({ ...t, voter_name: VOTER_BY_ID.get(t.voter_id)?.name ?? t.voter_id }));
  },
};

/* ── demo-only helpers (no backend equivalent) ────────────────────────────── */

export const demo = {
  /** Voters for the mock login picker, with their provisioning state. */
  async listVoters(): Promise<Array<Voter & { provisioned: boolean }>> {
    await latency(100, 250);
    const db = getDb();
    return VOTERS.map((v) => ({ ...v, provisioned: !!db.linked[v.voter_id] }));
  },
  now: () => demoNow(),
  /** Wipe all demo activity and restore the seeded history. */
  reset: () => resetDb(),
};

/** Re-run queries when the (mock) server data changes. With a real API this becomes polling or a websocket. */
export function subscribe(listener: () => void): () => void {
  return subscribeDb(listener);
}
