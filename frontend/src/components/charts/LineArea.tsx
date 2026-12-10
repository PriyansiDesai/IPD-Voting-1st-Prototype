import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useSvgId } from '../../utils/svg';
import { C } from './palette';

export type LinePoint = { label: string; value: number };

type Props = {
  data: LinePoint[];
  height?: number;
  /** Index range drawn in yellow with a lit background band (inspo "Portfolio Value"). Whole line is yellow if omitted. */
  highlight?: { from: number; to: number };
  formatValue?: (v: number) => string;
  /** How many x-axis labels to show at most. */
  maxTicks?: number;
  ariaLabel: string;
  className?: string;
};

const VB_W = 1000;

/**
 * Line + gradient area chart drawn in SVG. Text, the hover line and the tooltip are
 * HTML overlays so they stay crisp at any width. Keyboard: focus the chart and use ←/→.
 */
export function LineArea({ data, height = 200, highlight, formatValue = (v) => v.toLocaleString(), maxTicks = 7, ariaLabel, className }: Props) {
  const gradId = useSvgId('line-grad');
  const wrapRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(0);

  // Fit the number of x-axis labels to the chart's real width so they never overlap.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { min, max, pts } = useMemo(() => {
    const values = data.map((d) => d.value);
    const lo = Math.min(...values, 0);
    const hi = Math.max(...values, 1);
    const pad = (hi - lo) * 0.12 || 1;
    const mn = Math.max(0, lo - pad);
    const mx = hi + pad;
    const step = data.length > 1 ? VB_W / (data.length - 1) : 0;
    return {
      min: mn,
      max: mx,
      pts: data.map((d, i) => ({ x: i * step, y: height - ((d.value - mn) / (mx - mn)) * height })),
    };
  }, [data, height]);

  if (data.length < 2) return null;

  const line = (from = 0, to = pts.length - 1) =>
    pts.slice(from, to + 1).map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const area = (from = 0, to = pts.length - 1) => `${line(from, to)} L ${pts[to].x} ${height} L ${pts[from].x} ${height} Z`;

  const hl = highlight && {
    from: Math.max(0, Math.min(highlight.from, data.length - 1)),
    to: Math.max(0, Math.min(highlight.to, data.length - 1)),
  };

  const xPct = (i: number) => (i / (data.length - 1)) * 100;
  const longest = Math.max(...data.map((d) => d.label.length));
  const fitTicks = width ? Math.max(2, Math.floor(width / (longest * 6.5 + 18))) : maxTicks;
  const tickEvery = Math.max(1, Math.ceil(data.length / Math.min(maxTicks, fitTicks)));
  const gridValues = [0.25, 0.5, 0.75].map((f) => min + (max - min) * f);

  function onPointer(e: PointerEvent<HTMLDivElement>) {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const ratio = (e.clientX - rect.left) / rect.width;
    setActive(Math.max(0, Math.min(data.length - 1, Math.round(ratio * (data.length - 1)))));
  }

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setActive((a) => {
      const cur = a ?? (e.key === 'ArrowLeft' ? data.length : -1);
      return Math.max(0, Math.min(data.length - 1, cur + (e.key === 'ArrowRight' ? 1 : -1)));
    });
  }

  const a = active !== null ? data[active] : null;

  return (
    <div className={className}>
      <div
        ref={wrapRef}
        role="img"
        aria-label={`${ariaLabel}. ${a ? `${a.label}: ${formatValue(a.value)}` : 'Use left and right arrow keys to read values.'}`}
        tabIndex={0}
        onPointerMove={onPointer}
        onPointerLeave={() => setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        className="relative touch-pan-y rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-accent"
        style={{ height }}
      >
        {/* Horizontal grid + y labels */}
        {gridValues.map((v) => (
          <div
            key={v}
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-white/[0.07]"
            style={{ top: height - ((v - min) / (max - min)) * height }}
          >
            <span className="absolute -top-2 left-0 bg-surface pr-1.5 text-[10px] text-ink-faint tabular">{formatValue(Math.round(v))}</span>
          </div>
        ))}

        <svg viewBox={`0 0 ${VB_W} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={C.accent} stopOpacity="0.28" />
              <stop offset="100%" stopColor={C.accent} stopOpacity="0" />
            </linearGradient>
          </defs>

          {hl ? (
            <>
              <rect x={pts[hl.from].x} y={0} width={pts[hl.to].x - pts[hl.from].x} height={height} fill="rgba(255,255,255,0.045)" />
              <path d={area()} fill="rgba(255,255,255,0.035)" />
              <path d={line()} fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
              <path d={area(hl.from, hl.to)} fill={`url(#${gradId})`} />
              <path d={line(hl.from, hl.to)} fill="none" stroke={C.accent} strokeWidth="2.25" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            </>
          ) : (
            <>
              <path d={area()} fill={`url(#${gradId})`} />
              <path d={line()} fill="none" stroke={C.accent} strokeWidth="2.25" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            </>
          )}
        </svg>

        {/* Highlight band edges (the lit pillars in the inspo) */}
        {hl &&
          [hl.from, hl.to].map((i) => (
            <span
              key={`edge-${i}`}
              aria-hidden
              className="pointer-events-none absolute inset-y-0 w-3 -translate-x-1/2 bg-gradient-to-b from-white/25 via-white/10 to-transparent"
              style={{ left: `${xPct(i)}%` }}
            />
          ))}

        {/* Hover line, dot and tooltip */}
        {active !== null && a && (
          <>
            <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-white/30" style={{ left: `${xPct(active)}%` }} />
            <span
              aria-hidden
              className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg bg-white"
              style={{ left: `${xPct(active)}%`, top: pts[active].y }}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute z-10 min-w-[7rem] rounded-xl border border-line bg-bg px-3 py-2 text-xs shadow-xl"
              style={{
                left: `${xPct(active)}%`,
                top: Math.max(0, pts[active].y - 64),
                transform: `translateX(${xPct(active) > 70 ? 'calc(-100% - 10px)' : '10px'})`,
              }}
            >
              <p className="text-ink-muted">{a.label}</p>
              <p className="mt-0.5 text-sm font-semibold tabular">{formatValue(a.value)}</p>
            </div>
          </>
        )}
      </div>

      {/* X axis */}
      <div className="relative mt-2 h-4 text-[11px] text-ink-faint" aria-hidden>
        {data.map((d, i) =>
          i === data.length - 1 || (i % tickEvery === 0 && data.length - 1 - i >= Math.max(1, tickEvery * 0.6)) ? (
            <span
              key={d.label + i}
              className="absolute -translate-x-1/2 whitespace-nowrap first:translate-x-0 last:-translate-x-full"
              style={{ left: `${xPct(i)}%` }}
            >
              {d.label}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}
