import { useState } from 'react';
import { Link, Navigate, NavLink, Outlet } from 'react-router-dom';
import { Atom, Blocks, KeyRound, LayoutDashboard, ListChecks, LogOut, Menu, ScrollText, X } from 'lucide-react';
import Logo from '../components/brand/Logo';
import PrototypePill from '../components/ui/PrototypePill';
import { PresenterPanel } from '../components/voting/PresenterPanel';
import { useAuthStore } from '../stores/authStore';

// One page per admin job (docs/MASTER_PLAN.md §14.8.2).
const NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/sessions', label: 'Sessions', icon: ListChecks },
  { to: '/admin/ledger', label: 'Ledger', icon: Blocks },
  { to: '/admin/security', label: 'Key exchange', icon: Atom },
  { to: '/admin/provisioning', label: 'Provisioning', icon: KeyRound },
  { to: '/admin/audit', label: 'Audit log', icon: ScrollText },
];

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col gap-1">
      {NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm transition-colors ${
              isActive ? 'bg-accent text-accent-ink font-medium' : 'text-ink-muted hover:bg-surface-2 hover:text-ink'
            }`
          }
        >
          <Icon className="h-4 w-4" />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}

export default function AdminLayout() {
  const [open, setOpen] = useState(false);
  const principal = useAuthStore((s) => s.principal);
  const signOut = useAuthStore((s) => s.signOut);

  if (!principal) return <Navigate to="/login" replace />;
  if (principal.kind !== 'admin') return <Navigate to="/sessions" replace />;

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[240px_1fr]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-line px-4 py-5 lg:flex">
        <Link to="/admin" className="px-1.5">
          <Logo />
        </Link>
        <p className="mt-6 mb-2 px-3.5 text-xs uppercase tracking-wider text-ink-faint">Admin</p>
        <SideNav />
        <Link to="/login" onClick={() => signOut()} className="mt-auto flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm text-ink-muted hover:bg-surface-2 hover:text-ink">
          <LogOut className="h-4 w-4" /> Sign out
        </Link>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-bg/85 px-4 backdrop-blur sm:px-6">
          <button
            className="grid h-9 w-9 place-items-center rounded-full bg-surface-2 lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
          >
            <Menu className="h-4 w-4" />
          </button>
          <span className="lg:hidden">
            <Logo />
          </span>
          <div className="ml-auto">
            <PrototypePill />
          </div>
        </header>

        <main className="px-4 py-8 sm:px-6">
          <Outlet />
        </main>
      </div>

      {/* Presenter controls are always available to admins (decision F3) */}
      <PresenterPanel />

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-30 lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col border-r border-line bg-bg px-4 py-5">
            <div className="flex items-center justify-between px-1.5">
              <Logo />
              <button className="grid h-9 w-9 place-items-center rounded-full bg-surface-2" onClick={() => setOpen(false)} aria-label="Close menu">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-6">
              <SideNav onNavigate={() => setOpen(false)} />
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
