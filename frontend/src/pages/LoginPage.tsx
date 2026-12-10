import { Link } from 'react-router-dom';
import { ArrowUpRight, ShieldCheck, UserRound } from 'lucide-react';
import Logo from '../components/brand/Logo';
import PrototypePill from '../components/ui/PrototypePill';

// Phase 0: navigation-only login. Phase 3 adds the voter picker + auth store.
export default function LoginPage() {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* Brand panel */}
      <section className="relative hidden overflow-hidden border-r border-line bg-surface lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="absolute inset-0 bg-stripes opacity-60" aria-hidden />
        <div className="relative">
          <Logo size="lg" />
        </div>
        <div className="relative max-w-md">
          <h1 className="text-5xl font-light leading-tight tracking-tight">
            Every vote, <span className="text-accent">quantum-secured</span>.
          </h1>
          <p className="mt-4 text-ink-muted">
            Ballots are encoded into qubits, protected with keys from a BB84 quantum key exchange,
            and recorded on a tamper-evident ledger.
          </p>
        </div>
        <p className="relative text-xs text-ink-faint">IPD research prototype · simulated quantum pipeline</p>
      </section>

      {/* Sign-in panel */}
      <section className="flex flex-col px-4 py-6 sm:px-8">
        <div className="flex items-center justify-between">
          <span className="lg:hidden">
            <Logo />
          </span>
          <span className="ml-auto">
            <PrototypePill />
          </span>
        </div>

        <div className="mx-auto my-auto w-full max-w-sm py-12">
          <h2 className="text-3xl font-semibold tracking-tight">Sign in</h2>
          <p className="mt-2 text-sm text-ink-muted">
            In the real system you'd sign in with your organisation's account. For this prototype, choose a role.
          </p>

          <div className="mt-8 flex flex-col gap-3">
            <Link to="/sessions" className="card group flex items-center gap-4 p-4 transition-colors hover:border-accent">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-surface-2">
                <UserRound className="h-5 w-5 text-accent" />
              </span>
              <span className="flex-1">
                <span className="block font-medium">Continue as voter</span>
                <span className="block text-sm text-ink-muted">Vote in your sessions</span>
              </span>
              <ArrowUpRight className="h-5 w-5 text-ink-muted group-hover:text-accent" />
            </Link>

            <Link to="/admin" className="card group flex items-center gap-4 p-4 transition-colors hover:border-accent">
              <span className="grid h-11 w-11 place-items-center rounded-full bg-surface-2">
                <ShieldCheck className="h-5 w-5 text-accent" />
              </span>
              <span className="flex-1">
                <span className="block font-medium">Continue as admin</span>
                <span className="block text-sm text-ink-muted">Manage sessions and the ledger</span>
              </span>
              <ArrowUpRight className="h-5 w-5 text-ink-muted group-hover:text-accent" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
