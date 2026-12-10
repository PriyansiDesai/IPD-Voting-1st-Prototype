import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BadgeCheck, Blocks, FileSearch, Gavel, Lock, Play } from 'lucide-react';
import { Badge, Button, Card, CardHeader, DetailList, EmptyState, Modal, PageHeader, Skeleton, Tabs } from '../../components/ui';
import { Gauge, LineArea, StripedBarChart } from '../../components/charts';
import { SessionStatusBadge } from '../../components/voting/SessionStatusBadge';
import { useAction } from '../../hooks/useAction';
import { useApi } from '../../hooks/useApi';
import { admin, demo } from '../../services/api';
import { SESSION_TYPE_LABEL, formatDateTime, formatDuration, percent } from '../../utils/format';

type Tab = 'results' | 'turnout' | 'audit';

/** Run one session: lifecycle actions at the top, then results / turnout / audit in tabs. */
export default function SessionDetailPage() {
  const { sessionId = '' } = useParams();
  const data = useApi(() => admin.getSession(sessionId), [sessionId]);
  const { busy, run } = useAction();
  const [tab, setTab] = useState<Tab>('results');
  const [closing, setClosing] = useState(false);
  const [certifying, setCertifying] = useState(false);
  const [reason, setReason] = useState('');
  const now = demo.now();
  const back = { to: '/admin/sessions', label: 'Sessions' };

  if (data.error) {
    return (
      <>
        <PageHeader title="Session not found" back={back} />
        <EmptyState icon={<FileSearch />} title="We couldn’t find this session" />
      </>
    );
  }
  const d = data.data;
  if (!d) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-10 w-80 max-w-full" />
        <div className="grid gap-4 pt-4 sm:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  }

  const s = d.summary;
  const r = d.results;
  const early = s.status === 'ACTIVE' && now.getTime() < Date.parse(s.end_time);
  const beforeStart = now.getTime() < Date.parse(s.start_time);
  const tallyLabel = s.status === 'COMPLETED' ? 'Results' : s.status === 'ACTIVE' ? 'Live tally' : 'Tally';
  const many = r.tally.length > 5;

  const actions = (
    <>
      {s.status === 'ACTIVE' && (
        <Button variant="danger" icon={<Lock className="h-4 w-4" />} onClick={() => setClosing(true)}>
          Close voting
        </Button>
      )}
      {(s.status === 'UPCOMING' || s.status === 'APPROVED') && (
        <span className="inline-flex flex-col items-start gap-1">
          <Button
            variant="secondary"
            icon={<Play className="h-4 w-4" />}
            loading={busy === 'open'}
            disabled={beforeStart}
            aria-describedby={beforeStart ? 'open-hint' : undefined}
            onClick={() => run('open', 'Voting opened', () => admin.setStatus(s.session_id, 'ACTIVE'))}
          >
            Open voting
          </Button>
          {beforeStart && (
            <span id="open-hint" className="px-1 text-xs text-ink-faint">
              Can open from {formatDateTime(s.start_time)}
            </span>
          )}
        </span>
      )}
      {s.status === 'COMPLETED' && !s.certified_at && (
        <Button icon={<BadgeCheck className="h-4 w-4" />} onClick={() => setCertifying(true)}>
          Certify results
        </Button>
      )}
      <Button
        variant="secondary"
        icon={<Gavel className="h-4 w-4" />}
        loading={busy === 'hold'}
        onClick={() => run('hold', s.legal_hold ? 'Legal hold removed' : 'Legal hold placed', () => admin.setLegalHold(s.session_id, !s.legal_hold))}
      >
        {s.legal_hold ? 'Remove legal hold' : 'Legal hold'}
      </Button>
    </>
  );

  return (
    <>
      <PageHeader
        back={back}
        eyebrow={
          <>
            <SessionStatusBadge status={s.status} />
            <Badge tone="outline">{SESSION_TYPE_LABEL[s.session_type]}</Badge>
            {s.certified_at && <Badge tone="success" icon={<BadgeCheck />}>Certified</Badge>}
            {s.legal_hold && <Badge tone="info" icon={<Gavel />}>Legal hold</Badge>}
          </>
        }
        title={s.title}
        description={s.question}
        actions={actions}
      />

      {/* Key facts */}
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { k: 'Ballots', v: s.ballots.toLocaleString() },
          { k: 'Eligible voters', v: s.eligible_voters.toLocaleString() },
          { k: 'Turnout', v: percent(s.turnout) },
          {
            k: s.status === 'ACTIVE' ? 'Closes in' : s.status === 'COMPLETED' ? 'Closed' : 'Opens',
            v: s.status === 'ACTIVE' ? formatDuration(Date.parse(s.end_time) - now.getTime()) : formatDateTime(s.status === 'COMPLETED' ? (s.closed_at ?? s.end_time) : s.start_time),
          },
        ].map((f) => (
          <div key={f.k} className="rounded-2xl border border-line bg-surface px-4 py-3">
            <p className="text-xs text-ink-muted">{f.k}</p>
            <p className="mt-1 text-lg font-medium tabular">{f.v}</p>
          </div>
        ))}
      </div>

      <Tabs
        className="mb-5"
        label="Session sections"
        idPrefix="session"
        value={tab}
        onChange={(t) => setTab(t as Tab)}
        items={[
          { id: 'results', label: tallyLabel },
          { id: 'turnout', label: 'Turnout' },
          { id: 'audit', label: 'Audit trail', count: d.audit.length },
        ]}
      />

      <div role="tabpanel" id={`session-panel-${tab}`} aria-labelledby={`session-tab-${tab}`}>
        {tab === 'results' && (
          <div className="grid gap-4">
            <Card>
              <CardHeader
                title={s.status === 'COMPLETED' ? 'Final count' : tallyLabel}
                subtitle={s.status === 'ACTIVE' ? 'Only administrators see this while voting is open' : undefined}
                action={
                  <Link to={`/admin/ledger?session=${s.session_id}`} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
                    <Blocks className="h-4 w-4" /> Ledger
                  </Link>
                }
              />
              {r.total_ballots === 0 ? (
                <p className="py-8 text-center text-sm text-ink-muted">No ballots yet.</p>
              ) : (
                <StripedBarChart
                  data={r.tally.map((t, i) => ({ label: t.choice.label, value: t.votes, tone: i === 0 ? 'accent' : 'white' }))}
                  orientation={many ? 'horizontal' : 'vertical'}
                  height={200}
                  ariaLabel="Votes per choice"
                  className={many ? 'lg:columns-2 lg:gap-10 [&_ul]:block [&_li]:mb-2.5 [&_li]:break-inside-avoid' : undefined}
                />
              )}
            </Card>
            {r.total_ballots > 0 && (
              <Card>
                <CardHeader title="Votes per hour" subtitle="UTC" />
                <LineArea data={r.votes_over_time} ariaLabel="Votes per hour" height={170} maxTicks={8} />
              </Card>
            )}
          </div>
        )}

        {tab === 'turnout' && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader title="Overall" />
              <Gauge value={s.turnout * 100} ariaLabel={`Turnout ${percent(s.turnout)}`} className="mx-auto max-w-[15rem]" />
              <p className="mt-2 text-center text-sm text-ink-muted">
                {s.ballots} of {s.eligible_voters} eligible voters
              </p>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader title="By department" subtitle="Share of eligible voters who have voted" />
              <StripedBarChart
                orientation="horizontal"
                max={100}
                formatValue={(v) => `${Math.round(v)}%`}
                ariaLabel="Turnout by department"
                data={r.turnout_by_department.map((d) => ({ label: d.department, value: d.eligible ? (d.voted / d.eligible) * 100 : 0, tone: 'white' as const }))}
              />
            </Card>
          </div>
        )}

        {tab === 'audit' && (
          <Card>
            <CardHeader title="Audit trail" subtitle="Admin actions for this session. Voter identities are never logged." />
            {d.audit.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-muted">No events yet.</p>
            ) : (
              <ol className="divide-y divide-line/70">
                {d.audit.map((e) => (
                  <li key={e.id} className="py-3 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium">{e.action.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</span>
                      <span className="text-xs text-ink-faint">{formatDateTime(e.timestamp, { year: true })}</span>
                    </div>
                    <p className="mt-0.5 text-ink-muted">{e.details}</p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        )}
      </div>

      {/* Close voting */}
      <Modal
        open={closing}
        onClose={() => setClosing(false)}
        title={early ? 'Close voting early?' : 'Close voting?'}
        description={
          early
            ? `Voting is scheduled to stay open for another ${formatDuration(Date.parse(s.end_time) - now.getTime())}. Early closure needs a recorded reason, and in production a second administrator’s approval.`
            : 'No more ballots will be accepted.'
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setClosing(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busy === 'close'}
              disabled={early && !reason.trim()}
              onClick={async () => {
                if (await run('close', 'Voting closed', () => admin.setStatus(s.session_id, 'COMPLETED', reason))) setClosing(false);
              }}
            >
              Close voting
            </Button>
          </>
        }
      >
        {early && (
          <label className="block text-sm">
            <span className="font-medium">Reason</span>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              placeholder="e.g. All eligible voters have been confirmed as voted"
              className="mt-2 w-full rounded-2xl border border-line bg-surface-2 p-3 text-sm placeholder:text-ink-faint focus-visible:ring-2 focus-visible:ring-accent"
            />
          </label>
        )}
      </Modal>

      {/* Certify */}
      <Modal
        open={certifying}
        onClose={() => setCertifying(false)}
        title="Certify these results?"
        description="Certification confirms the count is final and starts the retention clock (voter links deleted after 30 days, ballots after a year, unless on legal hold)."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCertifying(false)}>
              Cancel
            </Button>
            <Button
              loading={busy === 'certify'}
              onClick={async () => {
                if (await run('certify', 'Results certified', () => admin.certify(s.session_id))) setCertifying(false);
              }}
            >
              Certify
            </Button>
          </>
        }
      >
        <DetailList
          items={[
            { label: 'Ballots', value: r.total_ballots.toLocaleString() },
            { label: 'Leading', value: r.tally[0] ? `${r.tally[0].choice.label} (${r.tally[0].votes})` : '—' },
          ]}
        />
      </Modal>

    </>
  );
}
