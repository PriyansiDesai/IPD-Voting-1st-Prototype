import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../../utils/cn';

type CardProps = HTMLAttributes<HTMLDivElement> & {
  /** Adds the standard inner padding (default true). */
  padded?: boolean;
  /** Use the diagonal stripe texture as the card background. */
  striped?: boolean;
};

export function Card({ className, padded = true, striped = false, ...rest }: CardProps) {
  return <div className={cn('card', padded && 'p-5 sm:p-6', striped && 'bg-stripes', className)} {...rest} />;
}

type CardHeaderProps = {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Right-aligned slot: a PillSelect, IconButton, etc. */
  action?: ReactNode;
  className?: string;
};

/** Small muted label top-left, optional action top-right — the pattern used across the inspo cards. */
export function CardHeader({ title, subtitle, action, className }: CardHeaderProps) {
  return (
    <div className={cn('mb-4 flex items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h3 className="text-sm font-medium text-ink-muted">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-ink-faint">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
