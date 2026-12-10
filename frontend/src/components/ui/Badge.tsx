import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'alert' | 'info' | 'outline';

const TONES: Record<BadgeTone, string> = {
  neutral: 'bg-surface-2 text-ink-muted',
  accent: 'bg-accent/15 text-accent',
  success: 'bg-success-soft text-success',
  alert: 'bg-alert-soft text-alert',
  info: 'bg-info/15 text-[#6B9BFF]',
  outline: 'border border-line text-ink-muted',
};

const DOTS: Record<BadgeTone, string> = {
  neutral: 'bg-ink-muted',
  accent: 'bg-accent',
  success: 'bg-success',
  alert: 'bg-alert',
  info: 'bg-info',
  outline: 'bg-ink-muted',
};

type BadgeProps = {
  tone?: BadgeTone;
  /** Leading status dot. `pulse` animates it (e.g. a live session). */
  dot?: boolean | 'pulse';
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
};

export function Badge({ tone = 'neutral', dot = false, icon, className, children }: BadgeProps) {
  return (
    <span className={cn('pill [&_svg]:h-3.5 [&_svg]:w-3.5', TONES[tone], className)}>
      {dot && (
        <span className="relative flex h-1.5 w-1.5">
          {dot === 'pulse' && (
            <span className={cn('absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 motion-reduce:hidden', DOTS[tone])} />
          )}
          <span className={cn('relative inline-flex h-1.5 w-1.5 rounded-full', DOTS[tone])} />
        </span>
      )}
      {icon}
      {children}
    </span>
  );
}
