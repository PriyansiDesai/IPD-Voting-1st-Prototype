import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

type EmptyStateProps = {
  icon: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  tone?: 'default' | 'alert';
  className?: string;
};

/** Striped placeholder card for empty lists, unavailable content and errors. */
export function EmptyState({ icon, title, description, action, tone = 'default', className }: EmptyStateProps) {
  return (
    <div className={cn('card flex flex-col items-center gap-3 bg-stripes px-6 py-14 text-center', className)}>
      <span
        className={cn(
          'grid h-12 w-12 place-items-center rounded-full [&_svg]:h-5 [&_svg]:w-5',
          tone === 'alert' ? 'bg-alert-soft text-alert' : 'bg-surface-2 text-accent',
        )}
      >
        {icon}
      </span>
      <p className="text-lg font-medium">{title}</p>
      {description && <p className="max-w-md text-sm text-ink-muted">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
