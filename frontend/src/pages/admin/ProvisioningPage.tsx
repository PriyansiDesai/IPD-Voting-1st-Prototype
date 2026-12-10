import { useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Search } from 'lucide-react';
import { Badge, Button, Card, CardHeader, LoadError, PageHeader, Skeleton, Table, type Column } from '../../components/ui';
import { useAction } from '../../hooks/useAction';
import { useApi } from '../../hooks/useApi';
import { admin, demo } from '../../services/api';
import type { ProvisioningToken } from '../../types/api';
import { formatDateTime, initials } from '../../utils/format';

function tokenStatus(t: ProvisioningToken, now: number) {
  if (t.consumed_at) return <Badge tone="neutral">Used</Badge>;
  if (Date.parse(t.expires_at) < now) return <Badge tone="outline">Expired</Badge>;
  return <Badge tone="accent" dot>Active</Badge>;
}

/** Onboard voters: issue a one-time setup code, then see which codes were used. */
export default function ProvisioningPage() {
  const voters = useApi(() => demo.listVoters(), []);
  const tokens = useApi(() => admin.listTokens(), []);
  const { busy, run } = useAction();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [issued, setIssued] = useState<ProvisioningToken | null>(null);
  const [copied, setCopied] = useState(false);
  const now = demo.now().getTime();

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return (voters.data ?? []).filter((v) => v.name.toLowerCase().includes(q) || v.voter_id.toLowerCase().includes(q)).slice(0, 5);
  }, [query, voters.data]);
  const voter = voters.data?.find((v) => v.voter_id === selected);

  const columns: Column<ProvisioningToken>[] = [
    { key: 'code', header: 'Code', render: (t) => <span className="font-mono text-[13px]">{t.token}</span> },
    { key: 'voter', header: 'Voter', render: (t) => <span>{t.voter_name} <span className="text-ink-faint">· {t.voter_id}</span></span> },
    { key: 'created', header: 'Issued', hideOnMobile: true, render: (t) => <span className="text-ink-muted">{formatDateTime(t.created_at)}</span> },
    { key: 'status', header: 'Status', align: 'right', render: (t) => tokenStatus(t, now) },
  ];

  return (
    <>
      <PageHeader title="Provisioning" description="Voters link their account once, using a single-use code that expires after 60 minutes. Only the code’s hash is stored." />

      <div className="grid gap-4 lg:grid-cols-5">
        {/* Issue */}
        <Card className="lg:col-span-2">
          <CardHeader title="Issue a setup code" />
          <label className="relative block">
            <span className="sr-only">Find a voter</span>
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setIssued(null);
              }}
              placeholder="Find a voter by name or id"
              className="h-11 w-full rounded-full border border-line bg-surface-2 pl-10 pr-4 text-sm placeholder:text-ink-faint focus-visible:ring-2 focus-visible:ring-accent"
            />
          </label>
          {matches.length > 0 && !voter && (
            <ul className="mt-2 overflow-hidden rounded-2xl border border-line">
              {matches.map((v) => (
                <li key={v.voter_id} className="border-b border-line last:border-0">
                  <button onClick={() => setSelected(v.voter_id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-surface-2">
                    <span className="grid h-7 w-7 place-items-center rounded-full bg-surface-2 text-[11px] font-semibold text-ink-muted">{initials(v.name)}</span>
                    <span className="flex-1">{v.name}</span>
                    <span className="text-xs text-ink-faint">{v.voter_id}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {voter && (
            <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-surface-2 p-3 text-sm">
              <span>
                {voter.name} <span className="text-ink-faint">· {voter.voter_id} · {voter.provisioned ? 'already linked' : 'not linked'}</span>
              </span>
              <button className="text-xs text-ink-muted hover:text-ink" onClick={() => { setSelected(null); setIssued(null); }}>
                Change
              </button>
            </div>
          )}
          <Button
            className="mt-4 w-full"
            icon={<KeyRound className="h-4 w-4" />}
            disabled={!voter}
            loading={busy === 'issue'}
            onClick={() => run('issue', 'Setup code issued', async () => setIssued(await admin.issueToken(voter!.voter_id)))}
          >
            Issue code
          </Button>

          {issued && (
            <div className="mt-5 rounded-2xl border border-accent/40 bg-accent/[0.06] p-4 text-center">
              <p className="text-xs text-ink-muted">Give this code to {issued.voter_name} securely</p>
              <p className="mt-2 font-mono text-2xl tracking-[0.15em] text-accent">{issued.token}</p>
              <p className="mt-1 text-xs text-ink-faint">Expires {formatDateTime(issued.expires_at)}</p>
              <Button
                size="sm"
                variant="secondary"
                className="mt-3"
                icon={copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(issued.token);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  } catch {
                    /* clipboard unavailable */
                  }
                }}
              >
                {copied ? 'Copied' : 'Copy code'}
              </Button>
            </div>
          )}
        </Card>

        {/* History */}
        <Card className="lg:col-span-3">
          <CardHeader title="Issued codes" subtitle="Newest first" />
          {tokens.error && !tokens.data ? (
            <LoadError error={tokens.error} onRetry={tokens.reload} className="border-0" />
          ) : tokens.data ? (
            <Table caption="Issued setup codes" columns={columns} rows={tokens.data} rowKey={(t) => t.token} />
          ) : (
            <Skeleton className="h-40" />
          )}
        </Card>
      </div>
    </>
  );
}
