import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUpRight, Search, ShieldCheck, Sparkles } from 'lucide-react';
import Logo from '../components/brand/Logo';
import PrototypePill from '../components/ui/PrototypePill';
import { Badge, Skeleton } from '../components/ui';
import { useApi } from '../hooks/useApi';
import { demo } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { initials } from '../utils/format';

const DEMO_VOTER = 'V001';

/**
 * Sign in. In the prototype you choose who you are; in the real system this page is
 * a single "Sign in with your organisation account" button (OIDC, roadmap C1).
 */
export default function LoginPage() {
  const navigate = useNavigate();
  const signIn = useAuthStore((s) => s.signIn);
  const voters = useApi(() => demo.listVoters(), [], { live: false });
  const [query, setQuery] = useState('');

  const demoVoter = voters.data?.find((v) => v.voter_id === DEMO_VOTER);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return (voters.data ?? [])
      .filter((v) => v.voter_id !== DEMO_VOTER && (v.name.toLowerCase().includes(q) || v.voter_id.toLowerCase().includes(q) || v.department.toLowerCase().includes(q)))
      .slice(0, 6);
  }, [query, voters.data]);

  function asVoter(voterId: string) {
    signIn({ kind: 'voter', voter_id: voterId });
    navigate('/sessions');
  }

  function asAdmin() {
    signIn({ kind: 'admin' });
    navigate('/admin');
  }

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
            Ballots are encoded into qubits, protected with keys from a BB84 quantum key exchange, and recorded on a tamper-evident ledger.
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

        <div className="mx-auto my-auto w-full max-w-md py-12">
          <h2 className="text-3xl font-semibold tracking-tight">Sign in</h2>
          <p className="mt-2 text-sm text-ink-muted">
            The real system uses your organisation account. In this prototype, choose who you'd like to be.
          </p>

          {/* Suggested voter */}
          <p className="mb-2 mt-8 text-xs font-medium uppercase tracking-wider text-ink-faint">Suggested</p>
          {demoVoter ? (
            <button onClick={() => asVoter(demoVoter.voter_id)} className="card group flex w-full items-center gap-4 p-4 text-left transition-colors hover:border-accent">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent font-semibold text-accent-ink">{initials(demoVoter.name)}</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {demoVoter.name}
                  {!demoVoter.provisioned && (
                    <Badge tone="accent" icon={<Sparkles />}>
                      First sign-in
                    </Badge>
                  )}
                </span>
                <span className="block text-sm text-ink-muted">
                  Voter · {demoVoter.department}
                </span>
              </span>
              <ArrowUpRight className="h-5 w-5 shrink-0 text-ink-muted group-hover:text-accent" />
            </button>
          ) : (
            <Skeleton className="h-[78px]" />
          )}

          <button onClick={asAdmin} className="card group mt-3 flex w-full items-center gap-4 p-4 text-left transition-colors hover:border-accent">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-surface-2">
              <ShieldCheck className="h-5 w-5 text-accent" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">Election administrator</span>
              <span className="block text-sm text-ink-muted">Manage sessions, results and the ledger</span>
            </span>
            <ArrowUpRight className="h-5 w-5 shrink-0 text-ink-muted group-hover:text-accent" />
          </button>

          {/* Any other voter */}
          <p className="mb-2 mt-8 text-xs font-medium uppercase tracking-wider text-ink-faint">Or another voter</p>
          <label className="relative block">
            <span className="sr-only">Search voters by name, id or department</span>
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search 400 voters by name, id or department"
              className="h-11 w-full rounded-full border border-line bg-surface pl-10 pr-4 text-sm placeholder:text-ink-faint focus-visible:ring-2 focus-visible:ring-accent"
            />
          </label>
          {query.trim() && (
            <ul className="mt-2 overflow-hidden rounded-2xl border border-line">
              {matches.length === 0 && <li className="px-4 py-3 text-sm text-ink-muted">No voters match “{query}”.</li>}
              {matches.map((v) => (
                <li key={v.voter_id} className="border-b border-line last:border-0">
                  <button onClick={() => asVoter(v.voter_id)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-semibold text-ink-muted">{initials(v.name)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{v.name}</span>
                      <span className="block truncate text-xs text-ink-muted">
                        {v.voter_id} · {v.department} · {v.role}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
