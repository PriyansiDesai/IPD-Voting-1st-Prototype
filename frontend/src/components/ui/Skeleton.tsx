import { cn } from '../../utils/cn';

/** Loading placeholder. Size it with className (e.g. "h-6 w-32"). */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-xl bg-surface-2 motion-reduce:animate-none', className)} />;
}
