import { useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, KeyRound, LogOut, RotateCcw, ShieldAlert, ShieldCheck, UserRound, Vote, XCircle } from 'lucide-react';
import DevShell, { DevSection } from './DevShell';
import { Badge, Button, Card, CardHeader, Modal, PillSelect, StatNumber, Table, useToast, type Column } from '../../components/ui';
import { admin, castVote, demo, getMe, getSessions, getSession, provision, verifyReceipt } from '../../services/api';
import { isApiError, type ApiError } from '../../services/errors';
import { useApi } from '../../hooks/useApi';
import { useAuthStore } from '../../stores/authStore';
import { useDemoStore } from '../../stores/demoStore';
import { DEMO_PROVISIONING_TOKEN } from '../../mocks/seed';
import type { AdminSessionSummary, CastVoteResult, ReceiptVerification, Session } from '../../types/api';
import { cn } from '../../utils/cn';

// Developer page for roadmap phase A2: drive the mock backend through services/api.ts and
// see exactly what each call returns. Real screens (A3/A4) are built on the same calls.

const STATUS_TONE = { ACTIVE: 'accent', UPCOMING: 'info', COMPLETED: 'neutral', DRAFT: 'outline', APPROVED: 'outline' } as const;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line/60 py-2 text-sm last:border-0">
      <span className="shrink-0 text-ink-muted">{label}</span>
      <span className="min-w-0 break-all text-right tabular">{children}</span>
    </div>
  );
}

const short = (h?: string) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '—');
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  const e = error as ApiError;
  return (
    <div className="mt-4 rounded-2xl border border-alert/40 bg-alert-soft p-4 text-sm">
      <p className="font-medium text-alert">
        {isApiError(e) ? `${e.status} · ${e.code}` : 'Error'}
      </p>
      <p className="mt-1 text-ink">{e.message}</p>
    </div>
  );
}

/* ── Sign-in panel ──────────────────────────────────────────────────────── */

function SignInPanel() {
  const toast = useToast();
  const { principal, signIn, signOut } = useAuthStore();
  const voters = useApi(() => demo.listVoters(), [], { live: true });
  const me = useApi(() => (principal ? getMe() : Promise.resolve(null)), [principal]);
  const [voterId, setVoterId] = useState('V001');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);

  const options = useMemo(
    () => (voters.data ?? []).slice(0, 60).map((v) => ({ value: v.voter_id, label: `${v.voter_id} · ${v.name}${v.provisioned ? '' : ' (not linked)'}` })),
    [voters.data],
  );

  async function doProvision() {
    setBusy(true);
    try {
      await provision(token);
      toast({ title: 'Identity linked', tone: 'success' });
      setToken('');
    } catch (e) {
      toast({ title: 'Could not link identity', description: (e as Error).message, tone: 'alert' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="Sign in (mock)" subtitle="Phase C replaces this with the organisation's login provider" />
        <div className="flex flex-wrap items-center gap-2">
          <PillSelect label="Voter" value={voterId} onChange={setVoterId} options={options.length ? options : [{ value: 'V001', label: 'V001' }]} />
          <Button size="sm" icon={<UserRound className="h-3.5 w-3.5" />} onClick={() => signIn({ kind: 'voter', voter_id: voterId })}>
            Sign in as voter
          </Button>
          <Button size="sm" variant="secondary" icon={<ShieldCheck className="h-3.5 w-3.5" />} onClick={() => signIn({ kind: 'admin' })}>
            Sign in as admin
          </Button>
          {principal && (
            <Button size="sm" variant="ghost" icon={<LogOut className="h-3.5 w-3.5" />} onClick={signOut}>
              Sign out
            </Button>
          )}
        </div>
        <div className="mt-5">
          {!principal && <p className="text-sm text-ink-muted">Not signed in. Every call returns 401.</p>}
          {me.data && (
            <>
              <Field label="name">{me.data.name}</Field>
              <Field label="voter_id">{me.data.voter_id ?? '—'}</Field>
              <Field label="department">{me.data.department ?? '—'}</Field>
              <Field label="is_admin">{String(me.data.is_admin)}</Field>
              <Field label="provisioned">
                {me.data.provisioned ? <Badge tone="success">linked</Badge> : <Badge tone="alert">not linked</Badge>}
              </Field>
            </>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="First-time setup · POST /provision" subtitle={`Demo code for V001: ${DEMO_PROVISIONING_TOKEN}`} />
        <div className="flex flex-wrap gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Provisioning code</span>
            <input
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="PROV-XXXX-XXXX"
              className="h-10 w-full rounded-full border border-line bg-surface-2 px-4 text-sm uppercase tracking-wider placeholder:normal-case placeholder:tracking-normal placeholder:text-ink-faint focus-visible:ring-2 focus-visible:ring-accent"
            />
          </label>
          <Button icon={<KeyRound className="h-4 w-4" />} loading={busy} onClick={doProvision} disabled={!token.trim()}>
            Link identity
          </Button>
        </div>
        <p className="mt-3 text-xs text-ink-faint">
          Codes are single-use, expire after 60 minutes and only work for the voter they were issued to.
        </p>
      </Card>
    </div>
  );
}

/* ── Voter panel ────────────────────────────────────────────────────────── */

function VoterPanel() {
  const toast = useToast();
  const principal = useAuthStore((s) => s.principal);
  const demoSettings = useDemoStore();
  const sessions = useApi(() => getSessions(), [principal]);
  const active = (sessions.data ?? []).filter((s) => s.status === 'ACTIVE');
  const [sessionId, setSessionId] = useState('SESS-004');
  const details = useApi(() => getSession(sessionId), [sessionId, principal], { live: false });
  const [choiceId, setChoiceId] = useState('');
  const [result, setResult] = useState<CastVoteResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [receiptInput, setReceiptInput] = useState('');
  const [verification, setVerification] = useState<ReceiptVerification | null>(null);

  const choice = choiceId || details.data?.choices[0]?.id || '';

  async function cast() {
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      const r = await castVote(sessionId, choice, { idempotencyKey: crypto.randomUUID() });
      setResult(r);
      setReceiptInput(r.receipt.receipt_id);
      toast({ title: 'Vote recorded', description: `Block #${r.receipt.block_index}`, tone: 'success' });
    } catch (e) {
      setError(e);
      if (isApiError(e) && e.trace) setResult({ receipt: undefined as never, trace: e.trace });
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<Session>[] = [
    { key: 't', header: 'Session', render: (s) => <div><p className="font-medium">{s.title}</p><p className="text-xs text-ink-faint">{s.session_id} · {s.session_type}</p></div> },
    { key: 's', header: 'Status', render: (s) => <Badge tone={STATUS_TONE[s.status]} dot={s.status === 'ACTIVE' ? 'pulse' : true}>{s.status.toLowerCase()}</Badge> },
    { key: 'v', header: 'Voted', align: 'right', render: (s) => (s.has_voted ? <CheckCircle2 className="ml-auto h-4 w-4 text-success" aria-label="Voted" /> : <span className="text-ink-faint">—</span>) },
  ];

  const trace = result?.trace;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="GET /sessions" subtitle="Sessions this voter is eligible for" />
        {sessions.error ? <ErrorBox error={sessions.error} /> : <Table columns={columns} rows={sessions.data ?? []} rowKey={(s) => s.session_id} empty={sessions.loading ? 'Loading…' : 'No sessions.'} />}
      </Card>

      <Card>
        <CardHeader title="POST /vote" subtitle="Runs the simulated pipeline; BB84 aborts record nothing" />
        <div className="flex flex-wrap items-center gap-2">
          <PillSelect
            label="Session"
            value={sessionId}
            onChange={(v) => {
              setSessionId(v);
              setChoiceId('');
            }}
            options={(active.length ? active : [{ session_id: 'SESS-004', title: 'Department Head Election' } as Session]).map((s) => ({ value: s.session_id, label: s.title }))}
          />
          <PillSelect
            label="Choice"
            value={choice}
            onChange={setChoiceId}
            options={(details.data?.choices ?? []).map((c) => ({ value: c.id, label: c.label }))}
          />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-line bg-surface-2 px-3.5 py-1.5 text-xs">
            <input type="checkbox" className="accent-[#F2491B]" checked={demoSettings.eavesdrop} onChange={(e) => demoSettings.set({ eavesdrop: e.target.checked })} />
            Eavesdropper on the channel
          </label>
          <PillSelect
            label="Crypto mode"
            value={demoSettings.cryptoMode}
            onChange={(v) => demoSettings.set({ cryptoMode: v as typeof demoSettings.cryptoMode })}
            options={[
              { value: 'bb84_fernet', label: 'bb84_fernet' },
              { value: 'mlkem_aes256gcm', label: 'mlkem_aes256gcm' },
            ]}
          />
          <Button className="ml-auto" icon={<Vote className="h-4 w-4" />} loading={busy} onClick={cast} disabled={!choice}>
            Cast vote
          </Button>
        </div>

        <ErrorBox error={error} />

        {trace && (
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs uppercase tracking-wider text-ink-faint">Encoding</p>
              <Field label="choice index">{trace.encoding.choice_index} of {trace.encoding.choice_count}</Field>
              <Field label="bits / qubits">
                <code className="text-accent">{trace.encoding.encoded_bits}</code> / {trace.encoding.num_qubits}
              </Field>
            </div>
            {trace.bb84 && (
              <div>
                <p className="mb-1 text-xs uppercase tracking-wider text-ink-faint">BB84</p>
                <Field label="error rate">
                  <span className={cn(trace.bb84.secure ? 'text-success' : 'text-alert')}>{pct(trace.bb84.qber)}</span> / {pct(trace.bb84.qber_threshold)}
                </Field>
                <Field label="sifted → final">{trace.bb84.sifted_bits} → {trace.bb84.final_key_length} bits</Field>
                <Field label="result">{trace.bb84.secure ? <Badge tone="success">secure</Badge> : <Badge tone="alert">aborted</Badge>}</Field>
              </div>
            )}
            {trace.mlkem && (
              <div>
                <p className="mb-1 text-xs uppercase tracking-wider text-ink-faint">ML-KEM</p>
                <Field label="algorithm">{trace.mlkem.kem_alg}</Field>
                <Field label="key_id">{short(trace.mlkem.key_id)}</Field>
              </div>
            )}
            {trace.encryption && (
              <div>
                <p className="mb-1 text-xs uppercase tracking-wider text-ink-faint">Encryption</p>
                <Field label="ciphertext">{trace.encryption.ciphertext_preview.slice(0, 28)}…</Field>
                <Field label="size">{trace.encryption.payload_bytes} bytes</Field>
              </div>
            )}
            {trace.block && result?.receipt && (
              <div>
                <p className="mb-1 text-xs uppercase tracking-wider text-ink-faint">Ledger & receipt</p>
                <Field label="block">#{trace.block.index}</Field>
                <Field label="hash">{short(trace.block.hash)}</Field>
                <Field label="receipt">{short(result.receipt.receipt_id)}</Field>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader title="GET /receipts/{id}" subtitle="Checks the receipt's block is on an intact chain — never reveals the choice" />
        <div className="flex flex-wrap gap-2">
          <input
            value={receiptInput}
            onChange={(e) => setReceiptInput(e.target.value)}
            placeholder="receipt id"
            aria-label="Receipt id"
            className="h-10 min-w-0 flex-1 rounded-full border border-line bg-surface-2 px-4 text-sm placeholder:text-ink-faint focus-visible:ring-2 focus-visible:ring-accent"
          />
          <Button variant="secondary" onClick={async () => setVerification(await verifyReceipt(receiptInput))} disabled={!receiptInput.trim()}>
            Verify
          </Button>
        </div>
        {verification && (
          <div className="mt-4">
            {verification.found ? (
              <>
                <Field label="session">{verification.session_title}</Field>
                <Field label="block">#{verification.block_index} · {short(verification.block_hash)}</Field>
                <Field label="recorded">{verification.timestamp}</Field>
                <Field label="chain">{verification.chain_valid ? <Badge tone="success" icon={<CheckCircle2 />}>intact</Badge> : <Badge tone="alert" icon={<XCircle />}>tampered</Badge>}</Field>
              </>
            ) : (
              <p className="text-sm text-alert">No vote with this receipt id was found.</p>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

/* ── Admin panel ────────────────────────────────────────────────────────── */

function AdminPanel() {
  const toast = useToast();
  const overview = useApi(() => admin.getOverview(), []);
  const [sessionId, setSessionId] = useState('SESS-004');
  const ledger = useApi(() => admin.getLedger(sessionId), [sessionId]);
  const [closeOpen, setCloseOpen] = useState(false);

  async function act(label: string, fn: () => Promise<unknown>) {
    try {
      await fn();
      toast({ title: label, tone: 'success' });
    } catch (e) {
      toast({ title: `${label} failed`, description: (e as Error).message, tone: 'alert' });
    }
  }

  const o = overview.data;
  const columns: Column<AdminSessionSummary>[] = [
    { key: 't', header: 'Session', render: (s) => <div><p className="font-medium">{s.title}</p><p className="text-xs text-ink-faint">{s.session_id}</p></div> },
    { key: 's', header: 'Status', render: (s) => <Badge tone={STATUS_TONE[s.status]} dot>{s.status.toLowerCase()}</Badge> },
    { key: 'b', header: 'Ballots', align: 'right', render: (s) => `${s.ballots} / ${s.eligible_voters}` },
    { key: 'c', header: 'Certified', hideOnMobile: true, render: (s) => (s.certified_at ? s.certified_at.slice(0, 10) : '—') },
    {
      key: 'a',
      header: '',
      align: 'right',
      render: (s) => (
        <div className="flex justify-end gap-1.5">
          {s.status === 'ACTIVE' && (
            <Button size="sm" variant="danger" onClick={() => { setSessionId(s.session_id); setCloseOpen(true); }}>
              Close
            </Button>
          )}
          {s.status === 'COMPLETED' && !s.certified_at && (
            <Button size="sm" onClick={() => act('Session certified', () => admin.certify(s.session_id))}>
              Certify
            </Button>
          )}
        </div>
      ),
    },
  ];

  const blocks = ledger.data?.blocks ?? [];

  return (
    <div className="grid gap-4">
      {o && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card><StatNumber label="Ballots recorded" value={o.totals.ballots.toLocaleString()} size="md" /></Card>
          <Card><StatNumber label="Avg turnout (completed)" value={(o.totals.avg_turnout_completed * 100).toFixed(0)} unit="%" size="md" /></Card>
          <Card><StatNumber label="Secure key exchanges" value={(o.bb84.secure_rate * 100).toFixed(1)} unit="%" size="md" /><p className="mt-1 text-xs text-ink-faint">{o.bb84.aborted_runs} aborted of {o.bb84.runs}</p></Card>
          <Card><StatNumber label="Avg error rate" value={(o.bb84.avg_qber * 100).toFixed(2)} unit="%" size="md" /><p className="mt-1 text-xs text-ink-faint">abort above {(o.bb84.qber_threshold * 100).toFixed(0)}%</p></Card>
        </div>
      )}

      <Card>
        <CardHeader title="GET /admin/overview · sessions" />
        <Table columns={columns} rows={o?.sessions ?? []} rowKey={(s) => s.session_id} empty="Loading…" />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title="GET /admin/sessions/{id}/ledger"
            action={
              <PillSelect
                label="Ledger session"
                value={sessionId}
                onChange={setSessionId}
                options={(o?.sessions ?? []).filter((s) => s.ballots > 0).map((s) => ({ value: s.session_id, label: s.session_id }))}
              />
            }
          />
          {ledger.data && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {ledger.data.chain_valid ? (
                <Badge tone="success" icon={<ShieldCheck />}>Chain intact · {blocks.length} blocks</Badge>
              ) : (
                <Badge tone="alert" icon={<ShieldAlert />}>Broken from block #{ledger.data.first_invalid_index}</Badge>
              )}
              <Button size="sm" variant="secondary" className="ml-auto" onClick={() => act('Block altered', () => admin.tamperBlock(sessionId, Math.max(1, blocks.length - 3)))}>
                Tamper with a block
              </Button>
            </div>
          )}
          <ol className="space-y-1.5">
            {blocks.slice(-6).map((b) => (
              <li key={b.index} className={cn('flex items-center gap-3 rounded-xl px-3 py-2 text-xs tabular', b.valid ? 'bg-surface-2' : 'bg-alert-soft')}>
                <span className="w-10 font-medium">#{b.index}</span>
                <span className="hidden text-ink-faint sm:inline">{short(b.prev_hash)} →</span>
                <span className={cn('flex-1', b.valid ? 'text-ink' : 'text-alert')}>{short(b.hash)}</span>
                {b.valid ? <CheckCircle2 className="h-4 w-4 text-success" aria-label="valid" /> : <XCircle className="h-4 w-4 text-alert" aria-label="invalid" />}
              </li>
            ))}
          </ol>
        </Card>

        <Card>
          <CardHeader title="Audit log" subtitle="security_audit_log — never contains voter identity" />
          <ul className="space-y-3">
            {(o?.recent_events ?? []).slice(0, 7).map((e) => (
              <li key={e.id} className="text-sm">
                <p className="font-medium">
                  {e.action} <span className="font-normal text-ink-faint">· {e.session_id}</span>
                </p>
                <p className="text-xs text-ink-muted">{e.timestamp.replace('T', ' ').slice(0, 16)} UTC · {e.details}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Modal
        open={closeOpen}
        onClose={() => setCloseOpen(false)}
        title={`Close ${sessionId} early?`}
        description="Voting is still open. Early closure needs a recorded reason (and, in production, a second approver)."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCloseOpen(false)}>Cancel</Button>
            <Button variant="danger" onClick={() => { setCloseOpen(false); act('Session closed', () => admin.setStatus(sessionId, 'COMPLETED', 'Closed early from the data inspector')); }}>
              Close session
            </Button>
          </>
        }
      />
    </div>
  );
}

/* ── Page ───────────────────────────────────────────────────────────────── */

export default function DataInspectorPage() {
  const toast = useToast();
  const principal = useAuthStore((s) => s.principal);
  const [resetOpen, setResetOpen] = useState(false);

  return (
    <DevShell
      title={
        <>
          Mock <span className="text-accent">backend</span>
        </>
      }
      intro={`Phase A2: everything here goes through services/api.ts, the same calls the real screens use. Demo clock: ${demo.now().toISOString().slice(0, 16).replace('T', ' ')} UTC.`}
    >
      <div className="mt-6">
        <Button variant="secondary" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => setResetOpen(true)}>
          Reset demo data
        </Button>
      </div>

      <DevSection title="Identity" description="Who the service layer thinks is calling.">
        <SignInPanel />
      </DevSection>

      {principal?.kind === 'voter' && (
        <DevSection title="Voter calls">
          <VoterPanel />
        </DevSection>
      )}

      {principal?.kind === 'admin' && (
        <DevSection title="Admin calls">
          <AdminPanel />
        </DevSection>
      )}

      <Modal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="Reset demo data?"
        description="All votes, tokens and admin actions made in this browser are removed and the seeded history is restored."
        footer={
          <>
            <Button variant="ghost" onClick={() => setResetOpen(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                demo.reset();
                setResetOpen(false);
                toast({ title: 'Demo data reset', tone: 'info' });
              }}
            >
              Reset
            </Button>
          </>
        }
      />
    </DevShell>
  );
}
