/** Deterministic PRNG (mulberry32) so the seeded demo data is identical on every machine. */
export function createRng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(arr: readonly T[]) => arr[Math.floor(next() * arr.length)],
    /** Approximately normal (sum of 6 uniforms has variance 0.5, so scale by √2). */
    normal: (mean: number, sd: number) => mean + sd * Math.SQRT2 * (next() + next() + next() + next() + next() + next() - 3),
    shuffle: <T>(arr: T[]) => {
      const out = [...arr];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
    hex: (bytes: number) => {
      let s = '';
      for (let i = 0; i < bytes; i++) s += Math.floor(next() * 256).toString(16).padStart(2, '0');
      return s;
    },
    uuid: () => {
      const h = Array.from({ length: 16 }, () => Math.floor(next() * 256));
      h[6] = (h[6] & 0x0f) | 0x40;
      h[8] = (h[8] & 0x3f) | 0x80;
      const s = h.map((b) => b.toString(16).padStart(2, '0')).join('');
      return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
    },
    bits: (n: number) => Array.from({ length: n }, () => (next() < 0.5 ? '0' : '1')).join(''),
  };
}

export type Rng = ReturnType<typeof createRng>;

/** Non-deterministic RNG for live (user-cast) votes. */
export function liveRng(): Rng {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return createRng(buf[0]);
}
