import { cn } from '../../utils/cn';
import { useMounted } from '../../hooks/useMounted';
import { SERIES_CYCLE, TONE_FILL, type SeriesTone } from './palette';

export type BarDatum = { label: string; value: number; tone?: SeriesTone };

type Props = {
  data: BarDatum[];
  /** Value that fills a bar completely. Defaults to the largest value. */
  max?: number;
  orientation?: 'vertical' | 'horizontal';
  /** Track height for vertical bars (px). */
  height?: number;
  formatValue?: (value: number) => string;
  /** Accessible summary of the chart. */
  ariaLabel: string;
  className?: string;
};

/**
 * The inspo "Allocation Performance" chart: each bar sits in a full-length striped
 * track and fills to its value. Vertical for a few categories, horizontal for many
 * (e.g. 15 candidates).
 */
export function StripedBarChart({
  data,
  max,
  orientation = 'vertical',
  height = 180,
  formatValue = (v) => v.toLocaleString(),
  ariaLabel,
  className,
}: Props) {
  const mounted = useMounted();
  const top = Math.max(max ?? 0, ...data.map((d) => d.value), 1);
  const pct = (v: number) => (mounted ? Math.max(0, Math.min(100, (v / top) * 100)) : 0);
  // Default: only the first bar is yellow (the leader); the rest alternate white / grey.
  const toneOf = (d: BarDatum, i: number) => d.tone ?? (i === 0 ? SERIES_CYCLE[0] : SERIES_CYCLE[1 + ((i - 1) % 2)]);

  // Text alternative for screen readers.
  const srTable = (
    <table className="sr-only">
      <caption>{ariaLabel}</caption>
      <tbody>
        {data.map((d) => (
          <tr key={d.label}>
            <th scope="row">{d.label}</th>
            <td>{formatValue(d.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  if (orientation === 'horizontal') {
    return (
      <div className={className}>
        {srTable}
        <ul aria-hidden className="flex flex-col gap-2.5">
          {data.map((d, i) => {
            const p = pct(d.value);
            return (
              <li key={d.label} className="grid grid-cols-[minmax(0,7.5rem)_1fr_auto] items-center gap-3 sm:grid-cols-[minmax(0,10rem)_1fr_auto]">
                <span className="truncate text-sm text-ink-muted" title={d.label}>
                  {d.label}
                </span>
                <span className="relative h-8 overflow-hidden rounded-full bg-surface-2 bg-stripes">
                  <span
                    className={cn(
                      'absolute inset-y-0 left-0 rounded-full transition-[width] duration-700 ease-out motion-reduce:transition-none',
                      TONE_FILL[toneOf(d, i)],
                    )}
                    style={{ width: `${p}%` }}
                  />
                </span>
                <span className="w-14 text-right text-sm font-medium tabular">{formatValue(d.value)}</span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <div className={className}>
      {srTable}
      <div aria-hidden className="grid gap-2" style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}>
        {data.map((d, i) => {
          const p = pct(d.value);
          const labelInside = p >= 22;
          return (
            <div key={d.label} className="flex min-w-0 flex-col items-center gap-2">
              <div className="relative w-full overflow-hidden rounded-tile bg-surface-2 bg-stripes" style={{ height }}>
                <div
                  className={cn(
                    'absolute inset-x-0 bottom-0 rounded-tile transition-[height] duration-700 ease-out motion-reduce:transition-none',
                    TONE_FILL[toneOf(d, i)],
                  )}
                  style={{ height: `${p}%` }}
                >
                  {labelInside && <span className="absolute left-2.5 top-2 text-xs font-medium tabular">{formatValue(d.value)}</span>}
                </div>
                {!labelInside && (
                  <span
                    className="absolute left-2.5 text-xs font-medium text-ink tabular transition-[bottom] duration-700"
                    style={{ bottom: `calc(${p}% + 6px)` }}
                  >
                    {formatValue(d.value)}
                  </span>
                )}
              </div>
              <span className="w-full truncate text-center text-xs text-ink-muted" title={d.label}>
                {d.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
