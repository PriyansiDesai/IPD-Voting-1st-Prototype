import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { LogOut, Menu, X } from 'lucide-react';
import Logo from '../components/brand/Logo';
import PrototypePill from '../components/ui/PrototypePill';

const NAV = [
  { to: '/sessions', label: 'My sessions' },
  { to: '/verify', label: 'Verify a vote' },
  { to: '/about', label: 'How it works' },
];

export default function VoterLayout() {
  const [open, setOpen] = useState(false);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link to="/sessions" aria-label="QuantumVote home">
            <Logo />
          </Link>

          <nav className="ml-6 hidden items-center gap-1 md:flex">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} className="nav-link">
                {n.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <PrototypePill />
            <Link to="/login" className="hidden items-center gap-1.5 text-sm text-ink-muted hover:text-ink md:inline-flex">
              <LogOut className="h-4 w-4" /> Sign out
            </Link>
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
          <nav className="flex flex-col gap-1 border-t border-line px-4 py-3 md:hidden">
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} className="nav-link" onClick={() => setOpen(false)}>
                {n.label}
              </NavLink>
            ))}
            <Link to="/login" className="nav-link inline-flex items-center gap-1.5">
              <LogOut className="h-4 w-4" /> Sign out
            </Link>
          </nav>
        )}
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
