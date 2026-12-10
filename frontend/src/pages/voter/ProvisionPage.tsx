import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { KeyRound, LogOut } from 'lucide-react';
import Logo from '../../components/brand/Logo';
import PrototypePill from '../../components/ui/PrototypePill';
import { Button, Card, useToast } from '../../components/ui';
import { useApi } from '../../hooks/useApi';
import { getMe, provision } from '../../services/api';
import { useAuthStore } from '../../stores/authStore';

const DEMO_CODE = 'PROV-7K2Q-9XMD';

/** First-time setup: link the signed-in account to a voter with a one-time code (POST /provision). */
export default function ProvisionPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const principal = useAuthStore((s) => s.principal);
  const signOut = useAuthStore((s) => s.signOut);
  const me = useApi(() => getMe(), [principal], { live: false });
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!principal) return <Navigate to="/login" replace />;
  if (principal.kind === 'admin') return <Navigate to="/admin" replace />;
  if (me.data?.provisioned) return <Navigate to="/sessions" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await provision(code);
      toast({ title: 'You’re all set', description: 'Your account is now linked to your voter record.', tone: 'success' });
      navigate('/sessions', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col px-4 py-6 sm:px-8">
      <div className="flex items-center justify-between">
        <Logo />
        <PrototypePill />
      </div>

      <div className="mx-auto my-auto w-full max-w-md py-12">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-accent text-accent-ink">
          <KeyRound className="h-5 w-5" />
        </span>
        <h1 className="mt-6 text-3xl font-semibold tracking-tight">Set up your account</h1>
        <p className="mt-2 text-ink-muted">
          {me.data ? `Welcome, ${me.data.name.split(' ')[0]}. ` : ''}Enter the one-time setup code you received from the election office. You only need to do this once.
        </p>

        <form onSubmit={submit} className="mt-8">
          <label htmlFor="code" className="text-sm font-medium">
            Setup code
          </label>
          <input
            id="code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="PROV-XXXX-XXXX"
            autoComplete="one-time-code"
            autoFocus
            aria-invalid={!!error}
            aria-describedby={error ? 'code-error' : 'code-help'}
            className="mt-2 h-12 w-full rounded-2xl border border-line bg-surface px-4 font-mono text-lg uppercase tracking-[0.2em] placeholder:font-sans placeholder:text-base placeholder:normal-case placeholder:tracking-normal placeholder:text-ink-faint focus-visible:ring-2 focus-visible:ring-accent aria-[invalid=true]:border-alert"
          />
          {error ? (
            <p id="code-error" className="mt-2 text-sm text-alert" role="alert">
              {error}
            </p>
          ) : (
            <p id="code-help" className="mt-2 text-sm text-ink-faint">
              Codes are single-use and expire after 60 minutes.
            </p>
          )}
          <Button type="submit" size="lg" className="mt-6 w-full" loading={busy} disabled={!code.trim()}>
            Link my account
          </Button>
        </form>

        <Card className="mt-6 bg-stripes" padded={false}>
          <div className="flex items-center justify-between gap-3 p-4 text-sm">
            <span className="text-ink-muted">
              Prototype code for Priya Sharma: <code className="font-mono text-ink">{DEMO_CODE}</code>
            </span>
            <button type="button" className="shrink-0 font-medium text-accent hover:underline" onClick={() => setCode(DEMO_CODE)}>
              Use it
            </button>
          </div>
        </Card>

        <div className="mt-8 text-center">
          <Link
            to="/login"
            onClick={() => signOut()}
            className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
          >
            <LogOut className="h-4 w-4" /> Sign in as someone else
          </Link>
        </div>
      </div>
    </div>
  );
}
