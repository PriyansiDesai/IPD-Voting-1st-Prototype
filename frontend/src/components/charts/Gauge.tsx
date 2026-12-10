import { useMounted } from '../../hooks/useMounted';
import { clamp01, polar, useSvgId } from '../../utils/svg';
import { C, TONE_HEX, type SeriesTone } from './palette';

type Props = {
  value: number;
  max?: number;
  /** Optional marker on the track (e.g. a threshold or target). */
  marker?: { value: number; label: string };
  tone?: SeriesTone;
  /** Text under the arc, e.g. "Turnout improved by +4%". */
  caption?: string;
  ariaLabel: string;
  className?: string;
};

const CX = 120;
const CY = 120;
const R = 92;
const STROKE = 26;

function arcPath(t0: number, t1: number) {
  const a = polar(CX, CY, R, Math.PI * (1 - t0));
  const b = polar(CX, CY, R, Math.PI * (1 - t1));
  return `M ${a.x} ${a.y} A ${R} ${R} 0 0 1 ${b.x} ${b.y}`;
}

/** Semicircle gauge (the inspo "Risk Score" card): striped track, rounded value arc, knob at the tip. */
export function Gauge({ value, max = 100, marker, tone = 'success', caption, ariaLabel, className }: Props) {
  const mounted = useMounted();
  const stripeId = useSvgId('gauge-stripes');
  const t = mounted ? clamp01(value / max) : 0;
  const color = TONE_HEX[tone];
  const tip = polar(CX, CY, R, Math.PI * (1 - Math.max(t, 0.0001)));
  const markerT = marker ? clamp01(marker.value / max) : null;

  return (
    <figure className={className}>
      <svg viewBox="0 0 240 140" role="img" aria-label={ariaLabel} className="w-full overflow-visible">
        <defs>
          <pattern id={stripeId} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="7" height="7" fill={C.surface2} />
            <rect width="2" height="7" fill="rgba(255,255,255,0.08)" />
          </pattern>
        </defs>
        {/* Track */}
        <path d={arcPath(0, 1)} fill="none" stroke={`url(#${stripeId})`} strokeWidth={STROKE} strokeLinecap="round" />
        {/* Value arc */}
        {t > 0.001 && (
          <path
            d={arcPath(0, t)}
            fill="none"
            stroke={color}
            strokeWidth={STROKE}
            strokeLinecap="round"
            className="transition-all duration-700 ease-out motion-reduce:transition-none"
          />
        )}
        {/* Threshold marker */}
        {markerT !== null && (
          <g>
            {(() => {
              const inner = polar(CX, CY, R - STROKE / 2 - 4, Math.PI * (1 - markerT));
              const outer = polar(CX, CY, R + STROKE / 2 + 4, Math.PI * (1 - markerT));
              return <line x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y} stroke={C.alert} strokeWidth="2.5" strokeLinecap="round" />;
            })()}
          </g>
        )}
        {/* Knob */}
        <circle cx={tip.x} cy={tip.y} r={STROKE / 2 + 2} fill={C.bg} />
        <circle cx={tip.x} cy={tip.y} r={STROKE / 2 - 4} fill={C.white} stroke={color} strokeWidth="4" />
      </svg>
      {(caption || marker) && (
        <figcaption className="-mt-1 text-center text-xs text-ink-muted">
          {caption}
          {marker && (
            <span className="ml-2 inline-flex items-center gap-1">
              <span className="inline-block h-2 w-0.5 rounded bg-alert" /> {marker.label}
            </span>
          )}
        </figcaption>
      )}
    </figure>
  );
}
