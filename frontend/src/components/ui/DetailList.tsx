import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export type DetailItem = { label: string; value: ReactNode; mono?: boolean };

/** Label / value rows (receipts, session facts). Uses a real <dl> for screen readers. */
export function DetailList({ items, className }: { items: DetailItem[]; className?: string }) {
  return (
    <dl className={cn('divide-y divide-line/70', className)}>
      {items.map((it) => (
        <div key={it.label} className="flex items-start justify-between gap-6 py-3 text-sm">
          <dt className="shrink-0 text-ink-muted">{it.label}</dt>
          <dd className={cn('min-w-0 break-all text-right', it.mono && 'font-mono text-[13px]')}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}
