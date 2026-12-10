// Static synthetic dataset (generated from ../data/*.csv by `npm run data`) plus lookup indexes.
import votersJson from './data/voters.json';
import candidatesJson from './data/candidates.json';
import optionsJson from './data/ballot_options.json';
import sessionsJson from './data/voting_sessions.json';
import sessionVotersJson from './data/session_voters.json';
import sessionCandidatesJson from './data/session_candidates.json';
import sessionOptionsJson from './data/session_options.json';
import type { Choice, Session, SessionStatus, SessionType, Voter } from '../types/api';

/** Fixed demo clock: inside the SESS-004 voting window (01:09:59 – 13:09:59 UTC on 1 Oct 2026). */
export const DEMO_NOW = new Date('2026-10-01T07:30:00Z');

export const VOTERS: Voter[] = votersJson;
export const VOTER_BY_ID = new Map(VOTERS.map((v) => [v.voter_id, v]));

export const BASE_SESSIONS: Session[] = sessionsJson.map((s) => ({
  ...s,
  session_type: s.session_type as SessionType,
  status: s.status as SessionStatus,
}));
export const SESSION_BY_ID = new Map(BASE_SESSIONS.map((s) => [s.session_id, s]));

const CANDIDATE_LABEL = new Map(candidatesJson.map((c) => [c.candidate_id, c.candidate_name]));
const OPTION_LABEL = new Map(optionsJson.map((o) => [o.option_id, o.option_label]));

/** Session → choices, sorted by id (the M3-v1 encoding order). */
export const CHOICES_BY_SESSION = new Map<string, Choice[]>();
for (const s of BASE_SESSIONS) {
  const choices: Choice[] =
    s.session_type === 'candidate_election'
      ? sessionCandidatesJson
          .filter((r) => r.session_id === s.session_id)
          .map((r) => ({ id: r.candidate_id, label: CANDIDATE_LABEL.get(r.candidate_id) ?? r.candidate_id, kind: 'candidate' as const }))
      : sessionOptionsJson
          .filter((r) => r.session_id === s.session_id)
          .map((r) => ({ id: r.option_id, label: OPTION_LABEL.get(r.option_id) ?? r.option_id, kind: 'option' as const }));
  CHOICES_BY_SESSION.set(
    s.session_id,
    choices.sort((a, b) => a.id.localeCompare(b.id)),
  );
}

/** Session → set of eligible voter ids. */
export const ELIGIBLE_BY_SESSION = new Map<string, Set<string>>();
for (const r of sessionVotersJson) {
  if (!ELIGIBLE_BY_SESSION.has(r.session_id)) ELIGIBLE_BY_SESSION.set(r.session_id, new Set());
  ELIGIBLE_BY_SESSION.get(r.session_id)!.add(r.voter_id);
}

export function isEligible(sessionId: string, voterId: string): boolean {
  return ELIGIBLE_BY_SESSION.get(sessionId)?.has(voterId) ?? false;
}

/** Default demo voter (eligible for SESS-001, SESS-004, SESS-007, SESS-008). */
export const DEMO_VOTER_ID = 'V001';
