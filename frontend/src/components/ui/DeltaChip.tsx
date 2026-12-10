import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { cn } from '../../utils/cn';

type DeltaChipProps = {
  value: number;
  suffix?: string;
  /** Set when a decrease is the good outcome (e.g. error rate falling). */
  invert?: boolean;
  className?: string;
};

/** Small "↗ 2.35%" change indicator: green when good, orange when bad. */
export function DeltaChip({ value, suffix = '%', invert = false, className }: DeltaChipProps) {
  const up = value >= 0;
  const good = invert ? !up : up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold tabular',
        good ? 'bg-success text-bg' : 'bg-alert text-white',
        className,
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      <span className="sr-only">{up ? 'up' : 'down'} </span>
      {Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: 2 })}
      {suffix}
    </span>
  );
}
