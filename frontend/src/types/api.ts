// Types mirroring the backend (apps/api.py, voting/*). Field names stay snake_case so that
// swapping the mock service layer for real fetch() calls (roadmap C2) needs no mapping.
// See docs/MASTER_PLAN.md §11 and §14.5.

export type SessionType = 'candidate_election' | 'yes_no' | 'single_choice';
export type SessionStatus = 'DRAFT' | 'APPROVED' | 'UPCOMING' | 'ACTIVE' | 'COMPLETED';
export type CryptoMode = 'bb84_fernet' | 'mlkem_aes256gcm';

export interface Voter {
  voter_id: string;
  name: string;
  department: string;
  role: string;
}

export interface Me {
  voter_id: string | null; // null for the admin-only demo account
  name: string;
  department?: string;
  is_admin: boolean;
  provisioned: boolean;
}

export interface Session {
  session_id: string;
  title: string;
  question: string;
  session_type: SessionType;
  start_time: string;
  end_time: string;
  status: SessionStatus;
  /** NEW (backend gap): whether the current voter has already voted. */
  has_voted?: boolean;
}

export interface Choice {
  id: string;
  label: string;
  kind: 'candidate' | 'option';
}

export interface SessionDetails extends Session {
  /** Sorted by id — the order used for ballot encoding (M3-v1). */
  choices: Choice[];
}

export interface VoteReceipt {
  receipt_id: string;
  session_id: string;
  timestamp: string;
  block_index: number;
  block_hash: string;
  num_qubits: number;
  crypto_mode: CryptoMode;
}

export interface Bb84Trace {
  qubits_sent: number;
  sifted_bits: number;
  sample_size: number;
  error_count: number;
  qber: number;
  qber_threshold: number;
  reconciliation_disclosed_bits: number;
  final_key_length: number;
  eavesdrop: boolean;
  secure: boolean;
  aborted: boolean;
  reason?: string;
  /** First bits of each party's random bases, for the visualisation. */
  alice_bases_preview: string;
  bob_bases_preview: string;
}

export interface MlkemTrace {
  kem_alg: 'ML-KEM-768' | 'ML-KEM-1024';
  key_id: string;
  kem_ciphertext_bytes: number;
}

export interface PipelineTrace {
  encoding: { choice_index: number; choice_count: number; encoded_bits: string; num_qubits: number };
  bb84?: Bb84Trace;
  mlkem?: MlkemTrace;
  encryption?: { mode: CryptoMode; algorithm: string; ciphertext_preview: string; payload_bytes: number };
  block?: { index: number; prev_hash: string; hash: string };
}

export interface CastVoteResult {
  receipt: VoteReceipt;
  trace: PipelineTrace;
}

export interface ReceiptVerification {
  found: boolean;
  receipt_id: string;
  session_id?: string;
  session_title?: string;
  block_index?: number;
  block_hash?: string;
  timestamp?: string;
  chain_valid?: boolean;
}

export interface TallyEntry {
  choice: Choice;
  votes: number;
  share: number; // 0..1 of ballots cast
}

export interface SessionResults {
  session_id: string;
  title: string;
  status: SessionStatus;
  total_ballots: number;
  eligible_voters: number;
  turnout: number; // 0..1
  tally: TallyEntry[]; // sorted by votes desc
  winner_ids: string[]; // more than one on a tie
  votes_over_time: Array<{ label: string; value: number }>; // per hour
  turnout_by_department: Array<{ department: string; eligible: number; voted: number }>;
}

export interface Block {
  index: number;
  timestamp: string;
  prev_hash: string;
  hash: string;
  encrypted_vote: string;
}

export interface LedgerView {
  session_id: string;
  blocks: Array<Block & { valid: boolean }>;
  chain_valid: boolean;
  first_invalid_index: number | null;
}

export interface AuditEvent {
  id: number;
  timestamp: string;
  action: string;
  session_id: string | null;
  details: string;
}

export interface Bb84Stats {
  runs: number;
  secure_runs: number;
  aborted_runs: number;
  secure_rate: number; // 0..1
  avg_qber: number; // over secure runs
  qber_threshold: number;
}

export interface Bb84Run {
  ts: string;
  session_id: string;
  qber: number;
  secure: boolean;
}

export interface AdminSessionSummary extends Session {
  eligible_voters: number;
  ballots: number;
  turnout: number;
  certified_at: string | null;
  closed_at: string | null;
  legal_hold: boolean;
}

export interface AdminOverview {
  now: string;
  sessions: AdminSessionSummary[];
  totals: { voters: number; ballots: number; active_sessions: number; avg_turnout_completed: number };
  bb84: Bb84Stats;
  daily_activity: Array<{ date: string; votes: number }>;
  recent_events: AuditEvent[];
}

export interface ProvisioningToken {
  token: string;
  voter_id: string;
  voter_name: string;
  created_at: string;
  expires_at: string;
  consumed_at: string | null;
}
