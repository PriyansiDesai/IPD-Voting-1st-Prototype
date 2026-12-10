import { cn } from '../../utils/cn';

export type HeatCell = {
  key: string;
  /** Short text shown inside the cell (e.g. day of month or hour). */
  label: string;
  value: number;
  /** Full description for tooltips / screen readers. */
  title?: string;
  /** Visually de-emphasise (e.g. days outside the voting window). */
  muted?: boolean;
  /** Draw an underline (e.g. "today"). */
  current?: boolean;
};

type Props = {
  cells: HeatCell[];
  columns?: number;
  /** Labels above the columns (e.g. Mon…Sun). */
  columnLabels?: string[];
  unit?: string;
  ariaLabel: string;
  className?: string;
};

// Empty → striped; then three intensity levels. Yellow is the hottest (orange is reserved for alerts).
const LEVELS = ['bg-surface-3 text-ink', 'bg-white text-bg', 'bg-accent text-accent-ink'];

/** Calendar-style activity heatmap (the inspo "Daily Performance" card). */
export function Heatmap({ cells, columns = 7, columnLabels, unit = 'votes', ariaLabel, className }: Props) {
  const max = Math.max(...cells.map((c) => c.value), 0);
  const level = (v: number) => (v <= 0 || max === 0 ? -1 : Math.min(LEVELS.length - 1, Math.floor((v / max) * LEVELS.length - 1e-9)));

  return (
    <div className={className}>
      <div role="group" aria-label={ariaLabel} className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {columnLabels?.map((l) => (
          <div key={`h-${l}`} aria-hidden className="pb-1 text-center text-[11px] text-ink-faint">
            {l}
          </div>
        ))}
        {cells.map((c) => {
          const lv = level(c.value);
          const desc = c.title ?? `${c.label}: ${c.value} ${unit}`;
          return (
            <div
              key={c.key}
              role="img"
              aria-label={desc}
              title={desc}
              className={cn(
                'relative grid aspect-square min-h-7 place-items-center rounded-lg text-[11px] font-medium tabular',
                lv < 0 ? 'bg-surface-2 bg-stripes text-ink-faint' : LEVELS[lv],
                c.muted && 'opacity-40',
              )}
            >
              {c.label}
              {c.current && <span className="absolute bottom-1 h-0.5 w-3 rounded-full bg-current" />}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex items-center justify-end gap-1.5 text-[11px] text-ink-faint" aria-hidden>
        Less
        <span className="h-3 w-3 rounded bg-surface-2 bg-stripes" />
        {LEVELS.map((l) => (
          <span key={l} className={cn('h-3 w-3 rounded', l)} />
        ))}
        More
      </div>
    </div>
  );
}
