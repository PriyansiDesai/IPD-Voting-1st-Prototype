import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import Logo from '../../components/brand/Logo';
import PrototypePill from '../../components/ui/PrototypePill';

/** Header + nav shared by the developer pages (/dev/ui, /dev/data). */
export default function DevShell({ title, intro, children }: { title: ReactNode; intro: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6">
          <Logo />
          <nav className="ml-2 flex gap-1 sm:ml-4" aria-label="Developer pages">
            <NavLink to="/dev/ui" className="nav-link">
              Components
            </NavLink>
            <NavLink to="/dev/data" className="nav-link">
              Data
            </NavLink>
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden md:inline-flex">
              <PrototypePill />
            </span>
            <Link to="/login" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
              <ArrowLeft className="h-4 w-4" /> <span className="hidden sm:inline">Back to app</span>
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <h1 className="text-4xl font-light tracking-tight">{title}</h1>
        <p className="mt-2 max-w-2xl text-ink-muted">{intro}</p>
        {children}
      </main>
    </div>
  );
}

export function DevSection({ title, description, children, hidden }: { title: string; description?: string; children: ReactNode; hidden?: boolean }) {
  if (hidden) return null;
  return (
    <section className="mt-14 first:mt-0">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {description && <p className="mt-1 text-sm text-ink-muted">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}
