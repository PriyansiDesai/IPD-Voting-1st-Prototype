import { useId } from 'react';

/** A DOM-safe unique id for SVG <pattern>/<linearGradient> references (React ids contain ':'). */
export function useSvgId(prefix: string): string {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

/** Point on a circle; angle in radians, 0 = right, measured counter-clockwise (y axis points down in SVG). */
export function polar(cx: number, cy: number, r: number, angle: number) {
  return { x: cx + r * Math.cos(angle), y: cy - r * Math.sin(angle) };
}

export function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
}
