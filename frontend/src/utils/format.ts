import type { CryptoMode, SessionType } from '../types/api';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** "1 Oct 2026, 13:09 UTC" — times are shown in UTC to match the backend. */
export function formatDateTime(iso: string, opts: { year?: boolean } = {}) {
  const d = new Date(iso);
  const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${opts.year ? ` ${d.getUTCFullYear()}` : ''}`;
  return `${date}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

/** "1 Oct 2026" */
export function formatDate(iso: string) {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "5h 39m", "3 days", "12m" */
export function formatDuration(ms: number) {
  const abs = Math.max(0, ms);
  const mins = Math.floor(abs / 60_000);
  const days = Math.floor(mins / 1440);
  if (days >= 2) return `${days} days`;
  const hours = Math.floor(mins / 60);
  if (hours >= 1) return `${hours}h ${mins % 60}m`;
  return `${Math.max(1, mins)}m`;
}

export function greeting(now: Date) {
  const h = now.getUTCHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export const SESSION_TYPE_LABEL: Record<SessionType, string> = {
  candidate_election: 'Election',
  yes_no: 'Yes / No',
  single_choice: 'Single choice',
};

/** Plain-language name for the protection used (decision F5: plain by default). */
export const CRYPTO_LABEL: Record<CryptoMode, { short: string; technical: string }> = {
  bb84_fernet: { short: 'Quantum key exchange', technical: 'BB84 key + HKDF-SHA256 + Fernet' },
  mlkem_aes256gcm: { short: 'Post-quantum encryption', technical: 'ML-KEM-768 + HKDF-SHA256 + AES-256-GCM' },
};

export const shortHash = (h: string, head = 10, tail = 6) => (h.length > head + tail ? `${h.slice(0, head)}…${h.slice(-tail)}` : h);

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

export const percent = (x: number, digits = 0) => `${(x * 100).toFixed(digits)}%`;
