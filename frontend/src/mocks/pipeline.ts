// Visual simulation of VotingEngine.cast_vote's crypto pipeline (docs/MASTER_PLAN.md §9, §14.7).
// Numbers follow the backend's parameters (voting/core/vol2_bb84.py): 4,000 sifted bits,
// 25% sample, abort above 11% error rate, 256-bit final key. Nothing here is real cryptography.
import type { Bb84Trace, Choice, CryptoMode, MlkemTrace, PipelineTrace } from '../types/api';
import type { Rng } from './rng';
import { sha256Hex } from './sha256';

export const QBER_THRESHOLD = 0.11;
const TARGET_SIFTED_BITS = 4000;
const SAMPLE_RATIO = 0.25;
const FINAL_KEY_BITS = 256;

/** M3-v1: index of the choice among id-sorted choices, as ceil(log2 n) bits (min 1), MSB-first. */
export function encodeChoice(choices: Choice[], choiceId: string) {
  const sorted = [...choices].sort((a, b) => a.id.localeCompare(b.id));
  const index = sorted.findIndex((c) => c.id === choiceId);
  if (index < 0) throw new Error(`Choice ${choiceId} is not part of this session`);
  const numQubits = Math.max(1, Math.ceil(Math.log2(sorted.length)));
  return {
    choice_index: index,
    choice_count: sorted.length,
    encoded_bits: index.toString(2).padStart(numQubits, '0'),
    num_qubits: numQubits,
  };
}

function binaryEntropy(p: number) {
  if (p <= 0 || p >= 1) return 0;
  return -p * Math.log2(p) - (1 - p) * Math.log2(1 - p);
}

const BASES = ['+', '×'] as const;

export function simulateBb84(rng: Rng, eavesdrop: boolean): Bb84Trace {
  const qubitsSent = Math.round(rng.normal(TARGET_SIFTED_BITS * 2.04, 40));
  const sifted = TARGET_SIFTED_BITS; // aligned and capped, like align_and_cap_sifted_arrays
  const sample = Math.round(sifted * SAMPLE_RATIO);
  // Intercept-resend by an eavesdropper gives ~25% errors; honest noise is ~1–4%.
  const rate = eavesdrop ? rng.normal(0.25, 0.012) : Math.min(0.06, Math.max(0.003, rng.normal(0.021, 0.007)));
  const errors = Math.max(0, Math.round(rate * sample));
  const qber = errors / sample;
  const secure = qber <= QBER_THRESHOLD;
  const remaining = sifted - sample;

  const alice = Array.from({ length: 24 }, () => rng.pick(BASES)).join('');
  const bob = Array.from({ length: 24 }, () => rng.pick(BASES)).join('');

  return {
    qubits_sent: qubitsSent,
    sifted_bits: sifted,
    sample_size: sample,
    error_count: errors,
    qber,
    qber_threshold: QBER_THRESHOLD,
    reconciliation_disclosed_bits: secure ? Math.round(remaining * binaryEntropy(qber) * 1.22 + 3 * 32) : 0,
    final_key_length: secure ? FINAL_KEY_BITS : 0,
    eavesdrop,
    secure,
    aborted: !secure,
    reason: secure ? undefined : 'qber_threshold_exceeded',
    alice_bases_preview: alice,
    bob_bases_preview: bob,
  };
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const b64 = (rng: Rng, n: number) => Array.from({ length: n }, () => B64[Math.floor(rng.next() * 64)]).join('');

/** The ML-KEM key id for a session (stands in for SHA-256 of the session's encapsulation key). */
export function sessionKeyId(sessionId: string) {
  return sha256Hex(`ml-kem-768:encapsulation-key:${sessionId}`);
}

export function simulateEncryption(rng: Rng, mode: CryptoMode, sessionId: string) {
  if (mode === 'bb84_fernet') {
    // Fernet tokens start with version byte 0x80 → "gAAAAA" in base64url.
    const token = `gAAAAA${b64(rng, 94)}`;
    return {
      encryption: { mode, algorithm: 'HKDF-SHA256 → Fernet (AES-128-CBC + HMAC-SHA256)', ciphertext_preview: token, payload_bytes: 100 },
      stored: token,
      mlkem: undefined as MlkemTrace | undefined,
    };
  }
  const keyId = sessionKeyId(sessionId);
  const kemCt = b64(rng, 48);
  const ct = b64(rng, 24);
  const stored = `m5-mlkem-aes256gcm-v1:${keyId.slice(0, 16)}:${kemCt}:${ct}`;
  return {
    encryption: { mode, algorithm: 'ML-KEM-768 → HKDF-SHA256 → AES-256-GCM', ciphertext_preview: stored, payload_bytes: 1712 },
    stored,
    mlkem: { kem_alg: 'ML-KEM-768', key_id: keyId, kem_ciphertext_bytes: 1088 } as MlkemTrace,
  };
}

/**
 * Runs encode → key establishment → encrypt. Returns the trace and, if successful, the
 * payload to store. On a BB84 abort, `stored` is null and the vote must not be recorded.
 */
export function runPipeline(opts: { rng: Rng; choices: Choice[]; choiceId: string; mode: CryptoMode; eavesdrop: boolean; sessionId: string }) {
  const trace: PipelineTrace = { encoding: encodeChoice(opts.choices, opts.choiceId) };

  if (opts.mode === 'bb84_fernet') {
    trace.bb84 = simulateBb84(opts.rng, opts.eavesdrop);
    if (trace.bb84.aborted) return { trace, stored: null };
  }

  const enc = simulateEncryption(opts.rng, opts.mode, opts.sessionId);
  trace.encryption = enc.encryption;
  if (enc.mlkem) trace.mlkem = enc.mlkem;
  return { trace, stored: enc.stored };
}
