// The mock "server database": everything the real backend would keep in PostgreSQL.
// Persisted to localStorage so votes survive reloads; "Reset demo" re-seeds it.
import { createStore } from 'zustand/vanilla';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { AuditEvent, Block, CryptoMode, SessionStatus } from '../types/api';
import { safeStorage } from '../stores/safeStorage';
import { seedDatabase } from './seed';

export const DB_VERSION = 1;

export interface SessionMeta {
  status: SessionStatus;
  closed_at: string | null;
  certified_at: string | null;
  legal_hold: boolean;
  early_close_reason: string | null;
}

export interface ParticipationRec {
  receipt_id: string;
  block_index: number;
  timestamp: string;
  idempotency_key: string;
}

export interface ReceiptRec {
  receipt_id: string;
  session_id: string;
  block_index: number;
  timestamp: string;
  crypto_mode: CryptoMode;
  num_qubits: number;
}

export interface Bb84Run {
  ts: string;
  session_id: string;
  qber: number;
  secure: boolean;
}

export interface TokenRec {
  token: string;
  voter_id: string;
  created_at: string;
  expires_at: string;
  consumed_at: string | null;
}

export interface DemoDb {
  version: number;
  sessionMeta: Record<string, SessionMeta>;
  ledgers: Record<string, Block[]>;
  tallies: Record<string, Record<string, number>>;
  /** session_id → voter_id → participation (who voted, never how). */
  participation: Record<string, Record<string, ParticipationRec>>;
  receipts: Record<string, ReceiptRec>;
  bb84Runs: Bb84Run[];
  audit: AuditEvent[];
  tokens: TokenRec[];
  /** Voters whose identity is linked (provisioned). */
  linked: Record<string, true>;
}

type DbState = { db: DemoDb | null };

export const dbStore = createStore<DbState>()(
  persist((): DbState => ({ db: null }), {
    name: 'quantumvote-demo-db',
    storage: createJSONStorage(() => safeStorage),
  }),
);

/** Current database, seeding it on first use (or after a schema change). */
export function getDb(): DemoDb {
  const { db } = dbStore.getState();
  if (db && db.version === DB_VERSION) return db;
  const fresh = seedDatabase();
  dbStore.setState({ db: fresh });
  return fresh;
}

/** Apply a mutation to a copy of the database and save it. */
export function updateDb<T>(mutate: (draft: DemoDb) => T): T {
  const draft = structuredClone(getDb());
  const result = mutate(draft);
  dbStore.setState({ db: draft });
  return result;
}

export function resetDb() {
  dbStore.setState({ db: seedDatabase() });
}

export function subscribeDb(listener: () => void) {
  return dbStore.subscribe(listener);
}
