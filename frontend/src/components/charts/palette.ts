// Hex values for SVG charts. Must stay in sync with tailwind.config.ts.
export const C = {
  bg: '#0A0A0A',
  surface: '#161616',
  surface2: '#1F1F1F',
  surface3: '#2A2A2A',
  ink: '#F5F5F5',
  muted: '#8A8A8A',
  faint: '#5C5C5C',
  accent: '#FFD02B',
  alert: '#F2491B',
  success: '#3DDC84',
  info: '#1E6BFF',
  white: '#FFFFFF',
} as const;

/** Series tones for categorical charts. Orange (`alert`) is reserved for errors/aborts, so it isn't in the default cycle. */
export type SeriesTone = 'accent' | 'white' | 'muted' | 'success' | 'info' | 'alert';

export const SERIES_CYCLE: SeriesTone[] = ['accent', 'white', 'muted'];

export const TONE_HEX: Record<SeriesTone, string> = {
  accent: C.accent,
  white: C.white,
  muted: '#4A4A4A',
  success: C.success,
  info: C.info,
  alert: C.alert,
};

/** Tailwind classes for a filled area of each tone + readable text on top of it. */
export const TONE_FILL: Record<SeriesTone, string> = {
  accent: 'bg-accent text-accent-ink',
  white: 'bg-white text-bg',
  muted: 'bg-[#4A4A4A] text-ink',
  success: 'bg-success text-bg',
  info: 'bg-info text-white',
  alert: 'bg-alert text-white',
};
