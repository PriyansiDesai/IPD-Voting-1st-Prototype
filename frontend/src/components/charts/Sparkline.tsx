import { TONE_HEX, type SeriesTone } from './palette';

type Props = {
  values: number[];
  /** Defaults to green if the series ends higher than it starts, otherwise orange. */
  tone?: SeriesTone;
  width?: number;
  height?: number;
  ariaLabel?: string;
  className?: string;
};

/** Tiny trend line for session strips and table cells. */
export function Sparkline({ values, tone, width = 80, height = 28, ariaLabel, className }: Props) {
  if (values.length < 2) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const pad = 3;
  const pts = values.map((v, i) => ({
    x: pad + (i / (values.length - 1)) * (width - pad * 2),
    y: pad + (1 - (v - lo) / span) * (height - pad * 2),
  }));
  const color = TONE_HEX[tone ?? (values[values.length - 1] >= values[0] ? 'success' : 'alert')];
  const end = pts[pts.length - 1];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      className={className}
    >
      <polyline
        points={pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={end.x} cy={end.y} r="2.5" fill={color} />
    </svg>
  );
}
