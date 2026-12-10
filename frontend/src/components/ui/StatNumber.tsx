import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

type StatNumberProps = {
  value: ReactNode;
  /** Smaller trailing text, e.g. "/100" or "votes". */
  unit?: ReactNode;
  label?: ReactNode;
  /** Usually a <DeltaChip />. */
  delta?: ReactNode;
  size?: 'md' | 'lg';
  className?: string;
};

/** The inspo pattern: big light number, small muted unit, optional change chip. */
export function StatNumber({ value, unit, label, delta, size = 'lg', className }: StatNumberProps) {
  return (
    <div className={className}>
      {label && <p className="mb-1 text-sm text-ink-muted">{label}</p>}
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className={cn('font-light leading-none tracking-tight tabular', size === 'lg' ? 'text-5xl' : 'text-3xl')}>
          {value}
        </span>
        {unit && <span className={cn('font-light text-ink-muted', size === 'lg' ? 'text-xl' : 'text-base')}>{unit}</span>}
        {delta && <span className="self-center">{delta}</span>}
      </div>
    </div>
  );
}
