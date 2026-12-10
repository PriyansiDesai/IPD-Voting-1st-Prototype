// Deterministic demo history (seed 42): completed sessions with full ledgers, a half-voted
// active session, BB84 run history with occasional aborts, audit events and provisioning tokens.
// See docs/MASTER_PLAN.md §14.5.
import type { AuditEvent, Block } from '../types/api';
import type { Bb84Run, DemoDb, ParticipationRec, ReceiptRec, SessionMeta, TokenRec } from './db';
import { BASE_SESSIONS, CHOICES_BY_SESSION, DEMO_NOW, DEMO_VOTER_ID, ELIGIBLE_BY_SESSION, VOTERS } from './dataset';
import { genesisBlock, nextBlock } from './ledger';
import { runPipeline } from './pipeline';
import { createRng, type Rng } from './rng';

const SEED = 42;
const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** Demo provisioning code for the default voter (shown on the login screen). */
export const DEMO_PROVISIONING_TOKEN = 'PROV-7K2Q-9XMD';

const iso = (ms: number) => new Date(ms).toISOString();

/** Choice weights: candidates get skewed random popularity; yes/no leans yes with a few abstains. */
function choiceWeights(rng: Rng, sessionType: string, labels: string[]) {
  if (sessionType === 'yes_no') {
    return labels.map((l) => (l === 'Yes' ? rng.normal(0.6, 0.06) : l === 'No' ? rng.normal(0.33, 0.05) : 0.07)).map((w) => Math.max(0.02, w));
  }
  return labels.map(() => Math.exp(rng.normal(0, 0.85)));
}

function pickWeighted(rng: Rng, weights: number[]) {
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng.next() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r <= 0) return i;
  }
  return weights.length - 1;
}

/** Vote time within [start, end): triangular distribution peaking at 40% of the window. */
function voteTime(rng: Rng, start: number, end: number) {
  const u = rng.next();
  const c = 0.4;
  const f = u < c ? Math.sqrt(u * c) : 1 - Math.sqrt((1 - u) * (1 - c));
  return start + f * (end - start);
}

export function seedDatabase(): DemoDb {
  const rng = createRng(SEED);
  const now = DEMO_NOW.getTime();

  const sessionMeta: Record<string, SessionMeta> = {};
  const ledgers: Record<string, Block[]> = {};
  const tallies: Record<string, Record<string, number>> = {};
  const participation: Record<string, Record<string, ParticipationRec>> = {};
  const receipts: Record<string, ReceiptRec> = {};
  const bb84Runs: Bb84Run[] = [];
  const auditRaw: Array<Omit<AuditEvent, 'id'>> = [];

  for (const s of BASE_SESSIONS) {
    const sid = s.session_id;
    const start = Date.parse(s.start_time);
    const end = Date.parse(s.end_time);
    const choices = CHOICES_BY_SESSION.get(sid) ?? [];

    sessionMeta[sid] = { status: s.status, closed_at: null, certified_at: null, legal_hold: false, early_close_reason: null };
    ledgers[sid] = [genesisBlock(s.start_time)];
    tallies[sid] = Object.fromEntries(choices.map((c) => [c.id, 0]));
    participation[sid] = {};

    auditRaw.push({ timestamp: iso(start - 3 * DAY), action: 'STATUS_CHANGE', session_id: sid, details: 'Transitioned from DRAFT to APPROVED. Approver: admin-1. Reason: N/A' });

    if (s.status !== 'ACTIVE' && s.status !== 'COMPLETED') continue;

    auditRaw.push({ timestamp: iso(start), action: 'STATUS_CHANGE', session_id: sid, details: 'Transitioned from APPROVED to ACTIVE. Approver: Auto. Reason: N/A' });

    // Who votes, and when.
    const eligible = [...(ELIGIBLE_BY_SESSION.get(sid) ?? [])].sort();
    const isActive = s.status === 'ACTIVE';
    const turnout = isActive ? 0.45 : 0.72 + rng.next() * 0.18;
    let voters = rng.shuffle(eligible.filter((v) => !(isActive && v === DEMO_VOTER_ID)));
    voters = voters.slice(0, Math.round(eligible.length * turnout));
    // The demo voter has voted in completed sessions they're eligible for (so they have a receipt to verify).
    if (!isActive && eligible.includes(DEMO_VOTER_ID) && !voters.includes(DEMO_VOTER_ID)) voters[0] = DEMO_VOTER_ID;

    const windowEnd = isActive ? now : end;
    const timed = voters
      .map((voterId) => ({ voterId, t: Math.floor(voteTime(rng, start + 60_000, windowEnd - 60_000)) }))
      .sort((a, b) => a.t - b.t);

    const weights = choiceWeights(rng, s.session_type, choices.map((c) => c.label));

    for (const { voterId, t } of timed) {
      const choice = choices[pickWeighted(rng, weights)];

      // ~2% of key exchanges abort (noise/eavesdropping) and the voter's retry succeeds.
      if (rng.next() < 0.02) {
        const aborted = runPipeline({ rng, choices, choiceId: choice.id, mode: 'bb84_fernet', eavesdrop: true, sessionId: sid });
        bb84Runs.push({ ts: iso(t - 45_000), session_id: sid, qber: aborted.trace.bb84!.qber, secure: false });
      }

      const { trace, stored } = runPipeline({ rng, choices, choiceId: choice.id, mode: 'bb84_fernet', eavesdrop: false, sessionId: sid });
      bb84Runs.push({ ts: iso(t), session_id: sid, qber: trace.bb84!.qber, secure: true });

      const block = nextBlock(ledgers[sid], iso(t), stored!);
      ledgers[sid].push(block);
      tallies[sid][choice.id] += 1;

      const receiptId = rng.uuid();
      participation[sid][voterId] = { receipt_id: receiptId, block_index: block.index, timestamp: block.timestamp, idempotency_key: rng.uuid() };
      receipts[receiptId] = {
        receipt_id: receiptId,
        session_id: sid,
        block_index: block.index,
        timestamp: block.timestamp,
        crypto_mode: 'bb84_fernet',
        num_qubits: trace.encoding.num_qubits,
      };
    }

    if (!isActive) {
      sessionMeta[sid].closed_at = iso(end);
      auditRaw.push({ timestamp: iso(end), action: 'STATUS_CHANGE', session_id: sid, details: 'Transitioned from ACTIVE to COMPLETED. Approver: Auto. Reason: N/A' });
      // SESS-003 is left uncertified so the admin can demo certification.
      if (sid !== 'SESS-003') {
        sessionMeta[sid].certified_at = iso(end + DAY);
        auditRaw.push({ timestamp: iso(end + DAY), action: 'CERTIFY_SESSION', session_id: sid, details: 'Session certified by admin-1' });
      }
    }
  }

  // Identity links: everyone except the demo voter is already provisioned, so the first
  // sign-in as the demo voter shows the one-time setup step.
  const linked: Record<string, true> = {};
  for (const v of VOTERS) if (v.voter_id !== DEMO_VOTER_ID) linked[v.voter_id] = true;

  const tokens: TokenRec[] = [
    { token: DEMO_PROVISIONING_TOKEN, voter_id: DEMO_VOTER_ID, created_at: iso(now - 20 * 60_000), expires_at: iso(now + 7 * DAY), consumed_at: null },
    { token: 'PROV-H3LD-2WNA', voter_id: 'V002', created_at: iso(now - 9 * DAY), expires_at: iso(now - 9 * DAY + HOUR), consumed_at: iso(now - 9 * DAY + 12 * 60_000) },
    { token: 'PROV-Q8RT-5ZCE', voter_id: 'V003', created_at: iso(now - 2 * DAY), expires_at: iso(now - 2 * DAY + HOUR), consumed_at: null },
  ];

  const audit: AuditEvent[] = auditRaw
    .filter((e) => Date.parse(e.timestamp) <= now)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .map((e, i) => ({ ...e, id: i + 1 }));

  return {
    version: 1,
    sessionMeta,
    ledgers,
    tallies,
    participation,
    receipts,
    bb84Runs: bb84Runs.sort((a, b) => a.ts.localeCompare(b.ts)),
    audit,
    tokens,
    linked,
  };
}
