import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { cn } from '../../utils/cn';

type PageHeaderProps = {
  title: ReactNode;
  description?: ReactNode;
  /** Small line above the title (e.g. badges). */
  eyebrow?: ReactNode;
  back?: { to: string; label: string };
  actions?: ReactNode;
  className?: string;
};

/** Consistent top of every page: optional back link, eyebrow, title, description, actions. */
export function PageHeader({ title, description, eyebrow, back, actions, className }: PageHeaderProps) {
  return (
    <header className={cn('mb-8', className)}>
      {back && (
        <Link to={back.to} className="mb-5 inline-flex items-center gap-1.5 text-sm text-ink-muted transition-colors hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          {eyebrow && <div className="mb-3 flex flex-wrap items-center gap-2">{eyebrow}</div>}
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
          {description && <p className="mt-2 max-w-2xl text-ink-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </header>
  );
}
