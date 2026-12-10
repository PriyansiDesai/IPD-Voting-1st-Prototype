import { useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Atom, Blocks, KeyRound, LayoutDashboard, ListChecks, LogOut, Menu, PanelLeftClose, PanelLeftOpen, ScrollText, X } from 'lucide-react';
import Logo from '../components/brand/Logo';
import PrototypePill from '../components/ui/PrototypePill';
import { PresenterPanel } from '../components/voting/PresenterPanel';
import { useAuthStore } from '../stores/authStore';
import { useUiStore } from '../stores/uiStore';
import { cn } from '../utils/cn';

// One page per admin job (docs/MASTER_PLAN.md §14.8.2).
const NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/admin/sessions', label: 'Sessions', icon: ListChecks },
  { to: '/admin/ledger', label: 'Ledger', icon: Blocks },
  { to: '/admin/security', label: 'Key exchange', icon: Atom },
  { to: '/admin/provisioning', label: 'Provisioning', icon: KeyRound },
  { to: '/admin/audit', label: 'Audit log', icon: ScrollText },
];

/** Label shown next to an icon when the sidebar is collapsed (hover or keyboard focus). */
function RailTooltip({ children }: { children: ReactNode }) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 whitespace-nowrap rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-ink opacity-0 shadow-xl transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
    >
      {children}
    </span>
  );
}

function SideNav({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col gap-1" aria-label="Admin">
      {NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={onNavigate}
          aria-label={collapsed ? label : undefined}
          className={({ isActive }) =>
            cn(
              'group relative flex items-center rounded-2xl py-2.5 text-sm transition-colors',
              collapsed ? 'justify-center px-0' : 'gap-3 px-3.5',
              isActive ? 'bg-accent font-medium text-accent-ink' : 'text-ink-muted hover:bg-surface-2 hover:text-ink',
            )
          }
        >
          <Icon className="h-4 w-4 shrink-0" aria-hidden />
          {collapsed ? <RailTooltip>{label}</RailTooltip> : label}
        </NavLink>
      ))}
    </nav>
  );
}

export default function AdminLayout() {
  const [open, setOpen] = useState(false);
  const principal = useAuthStore((s) => s.principal);
  const signOut = useAuthStore((s) => s.signOut);
  const { sidebarCollapsed: collapsed, toggleSidebar } = useUiStore();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  // Close the mobile drawer whenever the page changes.
  useEffect(() => setOpen(false), [pathname]);

  if (!principal) return <Navigate to="/login" replace />;
  if (principal.kind !== 'admin') return <Navigate to="/sessions" replace />;

  function doSignOut() {
    signOut();
    navigate('/login');
  }

  return (
    <div
      className={cn(
        'min-h-screen lg:grid lg:transition-[grid-template-columns] lg:duration-200 motion-reduce:transition-none',
        collapsed ? 'lg:grid-cols-[76px_1fr]' : 'lg:grid-cols-[240px_1fr]',
      )}
    >
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-accent-ink">
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className={cn('sticky top-0 hidden h-screen flex-col border-r border-line py-5 lg:flex', collapsed ? 'px-3' : 'px-4')}>
        <div className={cn('flex items-center', collapsed ? 'flex-col gap-4' : 'justify-between gap-2')}>
          <Link to="/admin" className={collapsed ? '' : 'px-1.5'} aria-label="QuantumVote admin home">
            <Logo markOnly={collapsed} />
          </Link>
          <button
            onClick={toggleSidebar}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
        </div>

        <p className={cn('mb-2 mt-6 text-xs uppercase tracking-wider text-ink-faint', collapsed ? 'sr-only' : 'px-3.5')}>Admin</p>
        <SideNav collapsed={collapsed} />

        <button
          onClick={doSignOut}
          aria-label={collapsed ? 'Sign out' : undefined}
          className={cn(
            'group relative mt-auto flex items-center rounded-2xl py-2.5 text-sm text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink',
            collapsed ? 'justify-center' : 'gap-3 px-3.5',
          )}
        >
          <LogOut className="h-4 w-4" aria-hidden />
          {collapsed ? <RailTooltip>Sign out</RailTooltip> : 'Sign out'}
        </button>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-bg/85 px-4 backdrop-blur sm:px-6">
          <button className="grid h-9 w-9 place-items-center rounded-full bg-surface-2 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu className="h-4 w-4" />
          </button>
          <span className="lg:hidden">
            <Logo />
          </span>
          <div className="ml-auto">
            <PrototypePill />
          </div>
        </header>

        <main id="main" className="px-4 py-8 sm:px-6">
          <Outlet />
        </main>
      </div>

      {/* Presenter controls are always available to admins (decision F3) */}
      <PresenterPanel className={collapsed ? 'lg:left-[92px]' : 'lg:left-[256px]'} />

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-30 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col border-r border-line bg-bg px-4 py-5">
            <div className="flex items-center justify-between px-1.5">
              <Logo />
              <button className="grid h-9 w-9 place-items-center rounded-full bg-surface-2" onClick={() => setOpen(false)} aria-label="Close menu">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-6">
              <SideNav />
            </div>
            <button onClick={doSignOut} className="mt-auto flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm text-ink-muted hover:bg-surface-2 hover:text-ink">
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </aside>
        </div>
      )}
    </div>
  );
}
