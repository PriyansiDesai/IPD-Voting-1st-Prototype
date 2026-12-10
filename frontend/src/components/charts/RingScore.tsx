import { useMounted } from '../../hooks/useMounted';
import { clamp01, useSvgId } from '../../utils/svg';
import { C, TONE_HEX, type SeriesTone } from './palette';

export type Ring = { label: string; value: number; tone?: SeriesTone };

type Props = {
  /** Big number in the middle. */
  score: number | string;
  /** Outer → inner. Values are 0–100. */
  rings: Ring[];
  ariaLabel: string;
  /** Show the labelled list next to the rings (default true). */
  legend?: boolean;
  className?: string;
};

const SIZE = 200;
const STROKE = 14;
const GAP = 6;

/** Concentric progress rings (the inspo "Portfolio Health" card). */
export function RingScore({ score, rings, ariaLabel, legend = true, className }: Props) {
  const mounted = useMounted();
  const stripeId = useSvgId('ring-stripes');
  const defaultTones: SeriesTone[] = ['alert', 'accent', 'white'];

  return (
    <div className={className}>
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center">
        <div className="relative w-40 shrink-0 sm:w-44">
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={ariaLabel} className="w-full -rotate-90">
            <defs>
              <pattern id={stripeId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="6" height="6" fill={C.surface2} />
                <rect width="2" height="6" fill="rgba(255,255,255,0.08)" />
              </pattern>
            </defs>
            {rings.map((ring, i) => {
              const r = SIZE / 2 - STROKE / 2 - i * (STROKE + GAP);
              const circ = 2 * Math.PI * r;
              const t = mounted ? clamp01(ring.value / 100) : 0;
              const color = TONE_HEX[ring.tone ?? defaultTones[i % defaultTones.length]];
              return (
                <g key={ring.label}>
                  <circle cx={SIZE / 2} cy={SIZE / 2} r={r} fill="none" stroke={`url(#${stripeId})`} strokeWidth={STROKE} />
                  <circle
                    cx={SIZE / 2}
                    cy={SIZE / 2}
                    r={r}
                    fill="none"
                    stroke={color}
                    strokeWidth={STROKE}
                    strokeLinecap="round"
                    strokeDasharray={circ}
                    strokeDashoffset={circ * (1 - t)}
                    className="transition-[stroke-dashoffset] duration-1000 ease-out motion-reduce:transition-none"
                  />
                </g>
              );
            })}
          </svg>
          <span className="absolute inset-0 grid place-items-center text-3xl font-light tabular" aria-hidden>
            {score}
          </span>
        </div>

        {legend && (
          <ul className="flex w-full flex-col gap-2.5 text-sm">
            {rings.map((ring, i) => (
              <li key={ring.label} className="flex items-center gap-2.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: TONE_HEX[ring.tone ?? defaultTones[i % defaultTones.length]] }}
                />
                <span className="flex-1 text-ink-muted">{ring.label}</span>
                <span className="font-medium tabular">{Math.round(ring.value)}%</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
