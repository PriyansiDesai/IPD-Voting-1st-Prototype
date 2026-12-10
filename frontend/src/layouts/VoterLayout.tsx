import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useNavigate, useSearchParams } from 'react-router-dom';
import { LogOut, Menu, X } from 'lucide-react';
import Logo from '../components/brand/Logo';
import PrototypePill from '../components/ui/PrototypePill';
import { LoadError, Skeleton } from '../components/ui';
import { PresenterPanel } from '../components/voting/PresenterPanel';
import { useApi } from '../hooks/useApi';
import { getMe } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { useDemoStore } from '../stores/demoStore';
import { initials } from '../utils/format';

const NAV = [
  { to: '/sessions', label: 'My sessions' },
  { to: '/verify', label: 'Verify a vote' },
  { to: '/about', label: 'How it works' },
];

/** Reads ?demo=1 / ?demo=0 to unlock or hide the presenter panel for voters. */
function usePresenterFlag() {
  const [params] = useSearchParams();
  const set = useDemoStore((s) => s.set);
  const flag = params.get('demo');
  useEffect(() => {
    if (flag === '1') set({ presenter: true });
    if (flag === '0') set({ presenter: false });
  }, [flag, set]);
  return useDemoStore((s) => s.presenter);
}

export default function VoterLayout() {
  const [open, setOpen] = useState(false);
  const principal = useAuthStore((s) => s.principal);
  const signOut = useAuthStore((s) => s.signOut);
  const navigate = useNavigate();
  const presenter = usePresenterFlag();
  const me = useApi(() => getMe(), [principal]);

  if (!principal) return <Navigate to="/login" replace />;
  if (principal.kind === 'admin') return <Navigate to="/admin" replace />;
  if (me.data && !me.data.provisioned) return <Navigate to="/provision" replace />;

  function doSignOut() {
    signOut();
    navigate('/login');
  }

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-accent-ink">
        Skip to content
      </a>
      <header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link to="/sessions" aria-label="QuantumVote home">
            <Logo />
          </Link>

          <nav className="ml-6 hidden items-center gap-1 md:flex" aria-label="Main">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} className="nav-link">
                {n.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <span className="hidden lg:inline-flex">
              <PrototypePill />
            </span>
            {me.data ? (
              <span className="hidden items-center gap-2.5 md:inline-flex">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-surface-2 text-xs font-semibold text-accent">{initials(me.data.name)}</span>
                <span className="text-sm">{me.data.name.split(' ')[0]}</span>
              </span>
            ) : (
              <Skeleton className="hidden h-8 w-24 rounded-full md:block" />
            )}
            <button onClick={doSignOut} className="hidden items-center gap-1.5 text-sm text-ink-muted hover:text-ink md:inline-flex">
              <LogOut className="h-4 w-4" /> Sign out
            </button>
            <button
              className="grid h-9 w-9 place-items-center rounded-full bg-surface-2 md:hidden"
              onClick={() => setOpen((o) => !o)}
              aria-label={open ? 'Close menu' : 'Open menu'}
              aria-expanded={open}
            >
              {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {open && (
          <nav className="flex flex-col gap-1 border-t border-line px-4 py-3 md:hidden" aria-label="Main">
            {me.data && <p className="px-3.5 pb-2 text-sm text-ink-muted">Signed in as {me.data.name}</p>}
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} className="nav-link" onClick={() => setOpen(false)}>
                {n.label}
              </NavLink>
            ))}
            <button onClick={doSignOut} className="nav-link inline-flex items-center gap-1.5 text-left">
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </nav>
        )}
      </header>

      <main id="main" className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        {me.data ? (
          <Outlet />
        ) : me.error ? (
          <LoadError error={me.error} onRetry={me.reload} />
        ) : (
          <div className="space-y-4" aria-busy>
            <Skeleton className="h-10 w-64" />
            <Skeleton className="h-5 w-96 max-w-full" />
            <div className="grid gap-4 pt-6 md:grid-cols-2">
              <Skeleton className="h-48" />
              <Skeleton className="h-48" />
            </div>
          </div>
        )}
      </main>

      {presenter && <PresenterPanel />}
    </div>
  );
}
