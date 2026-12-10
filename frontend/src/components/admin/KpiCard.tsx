import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { Card, Skeleton } from '../ui';

type KpiCardProps = {
  label: string;
  value?: ReactNode;
  unit?: string;
  hint?: ReactNode;
  to?: string;
  icon?: ReactNode;
};

/** One headline number. Links to the page that explains it. */
export function KpiCard({ label, value, unit, hint, to, icon }: KpiCardProps) {
  const body = (
    <Card className="h-full transition-colors group-hover:border-ink-faint">
      <div className="flex items-start justify-between gap-3">
        <p className="flex items-center gap-2 text-sm text-ink-muted [&_svg]:h-4 [&_svg]:w-4">
          {icon}
          {label}
        </p>
        {to && <ArrowUpRight className="h-4 w-4 text-ink-faint transition-colors group-hover:text-accent" aria-hidden />}
      </div>
      {value === undefined ? (
        <Skeleton className="mt-3 h-10 w-24" />
      ) : (
        <p className="mt-3 text-3xl font-light tracking-tight tabular sm:text-4xl">
          {value}
          {unit && <span className="ml-1 text-lg text-ink-muted">{unit}</span>}
        </p>
      )}
      {hint && <p className="mt-1 text-xs text-ink-faint">{hint}</p>}
    </Card>
  );
  return to ? (
    <Link to={to} className="group block rounded-card">
      {body}
    </Link>
  ) : (
    body
  );
}
