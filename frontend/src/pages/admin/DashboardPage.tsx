import { Link } from 'react-router-dom';
import { Atom, BadgeCheck, CheckCircle2, Clock, Gavel, Inbox, ListChecks, ScrollText, ShieldAlert, Vote } from 'lucide-react';
import { KpiCard } from '../../components/admin/KpiCard';
import { Badge, Card, CardHeader, EmptyState, LoadError, PageHeader, Skeleton, buttonClasses } from '../../components/ui';
import { Gauge } from '../../components/charts';
import { useApi } from '../../hooks/useApi';
import { admin, demo } from '../../services/api';
import type { AdminOverview } from '../../types/api';
import { formatDateTime, formatDuration, percent } from '../../utils/format';

type Attention = { key: string; icon: JSX.Element; title: string; detail: string; to: string; tone: 'accent' | 'alert' | 'info' };

function attentionItems(o: AdminOverview): Attention[] {
  const items: Attention[] = [];
  for (const s of o.sessions) {
    if (s.status === 'COMPLETED' && !s.certified_at) {
      items.push({ key: `cert-${s.session_id}`, icon: <BadgeCheck />, title: `Certify ${s.title}`, detail: 'Closed and counted, waiting for certification', to: `/admin/sessions/${s.session_id}`, tone: 'accent' });
    }
    if (s.legal_hold) {
      items.push({ key: `hold-${s.session_id}`, icon: <Gavel />, title: `${s.title} is on legal hold`, detail: 'Its data won’t be deleted by the retention policy', to: `/admin/sessions/${s.session_id}`, tone: 'info' });
    }
  }
  if (o.bb84.aborted_runs > 0) {
    items.push({ key: 'bb84', icon: <ShieldAlert />, title: `${o.bb84.aborted_runs} key exchanges aborted`, detail: 'Voters were asked to retry; review the pattern', to: '/admin/security', tone: 'alert' });
  }
  return items;
}

const TONE = { accent: 'bg-accent/15 text-accent', alert: 'bg-alert-soft text-alert', info: 'bg-info/15 text-[#6B9BFF]' } as const;

/** Admin home: the few things that need attention. Details live on their own pages. */
export default function DashboardPage() {
  const overview = useApi(() => admin.getOverview(), []);
  const o = overview.data;
  const live = o?.sessions.find((s) => s.status === 'ACTIVE');
  const liveDetail = useApi(() => (live ? admin.getSession(live.session_id) : Promise.resolve(null)), [live?.session_id]);
  const now = demo.now();
  const leader = liveDetail.data?.results.tally[0];
  const items = o ? attentionItems(o) : [];

  if (overview.error && !o) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <LoadError error={overview.error} onRetry={overview.reload} />
      </>
    );
  }

  return (
    <>
      <PageHeader title="Dashboard" description={`${formatDateTime(now.toISOString(), { year: true })} · ${o ? `${o.totals.active_sessions} session${o.totals.active_sessions === 1 ? '' : 's'} open` : 'loading…'}`} />

      {/* Headline numbers */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <KpiCard label="Ballots recorded" icon={<Vote />} value={o?.totals.ballots.toLocaleString()} hint="All sessions" to="/admin/sessions" />
        <KpiCard label="Open sessions" icon={<ListChecks />} value={o?.totals.active_sessions} hint={live ? `Closes in ${formatDuration(Date.parse(live.end_time) - now.getTime())}` : 'None open'} to="/admin/sessions" />
        <KpiCard label="Average turnout" icon={<CheckCircle2 />} value={o ? (o.totals.avg_turnout_completed * 100).toFixed(0) : undefined} unit="%" hint="Closed sessions" />
        <KpiCard label="Secure key exchanges" icon={<Atom />} value={o ? (o.bb84.secure_rate * 100).toFixed(1) : undefined} unit="%" hint={o ? `${o.bb84.runs.toLocaleString()} BB84 runs` : undefined} to="/admin/security" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-5">
        {/* The live session */}
        <Card className="lg:col-span-3">
          <CardHeader title="Live now" />
          {!o ? (
            <Skeleton className="h-40" />
          ) : !live ? (
            <EmptyState icon={<Inbox />} title="No session is open" className="py-8" />
          ) : (
            <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
              <Gauge value={live.turnout * 100} ariaLabel={`Turnout ${percent(live.turnout)}`} className="w-44 shrink-0 self-center" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="accent" dot="pulse">Open</Badge>
                  <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
                    <Clock className="h-3.5 w-3.5" /> closes in {formatDuration(Date.parse(live.end_time) - now.getTime())}
                  </span>
                </div>
                <h2 className="mt-2 text-xl font-semibold tracking-tight">{live.title}</h2>
                <p className="mt-1 text-sm text-ink-muted">
                  <span className="text-ink tabular">{percent(live.turnout)}</span> turnout · {live.ballots} of {live.eligible_voters} voted
                </p>
                <p className="mt-1 text-sm text-ink-muted">
                  Leading: {leader ? <span className="text-ink">{leader.choice.label} ({leader.votes})</span> : '…'}
                </p>
                <Link to={`/admin/sessions/${live.session_id}`} className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'mt-4' })}>
                  Manage session
                </Link>
              </div>
            </div>
          )}
        </Card>

        {/* Needs attention */}
        <Card className="lg:col-span-2">
          <CardHeader title="Needs attention" />
          {!o ? (
            <Skeleton className="h-40" />
          ) : items.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-muted">All clear.</p>
          ) : (
            <ul className="space-y-2">
              {items.map((it) => (
                <li key={it.key}>
                  <Link to={it.to} className="flex items-start gap-3 rounded-2xl p-2.5 transition-colors hover:bg-surface-2">
                    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full [&_svg]:h-4 [&_svg]:w-4 ${TONE[it.tone]}`}>{it.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{it.title}</span>
                      <span className="block text-xs text-ink-muted">{it.detail}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Recent activity */}
      <Card className="mt-4">
        <CardHeader
          title="Recent admin activity"
          action={
            <Link to="/admin/audit" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
              <ScrollText className="h-4 w-4" /> Full audit log
            </Link>
          }
        />
        {!o ? (
          <Skeleton className="h-32" />
        ) : (
          <ul className="divide-y divide-line/70">
            {o.recent_events.slice(0, 5).map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
                <span>
                  <span className="font-medium">{e.action.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</span>
                  <span className="text-ink-muted"> · {e.session_id}</span>
                </span>
                <span className="text-xs text-ink-faint">{formatDateTime(e.timestamp)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
