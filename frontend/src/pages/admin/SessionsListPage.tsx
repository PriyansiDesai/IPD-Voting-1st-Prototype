import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Gavel } from 'lucide-react';
import { Badge, Card, LoadError, PageHeader, Skeleton, Table, Tabs, type Column } from '../../components/ui';
import { SessionStatusBadge } from '../../components/voting/SessionStatusBadge';
import { useApi } from '../../hooks/useApi';
import { admin } from '../../services/api';
import type { AdminSessionSummary } from '../../types/api';
import { SESSION_TYPE_LABEL, formatDate, percent } from '../../utils/format';

type Filter = 'all' | 'open' | 'upcoming' | 'closed';
const MATCH: Record<Filter, (s: AdminSessionSummary) => boolean> = {
  all: () => true,
  open: (s) => s.status === 'ACTIVE',
  upcoming: (s) => ['UPCOMING', 'APPROVED', 'DRAFT'].includes(s.status),
  closed: (s) => s.status === 'COMPLETED',
};

const COLUMNS: Column<AdminSessionSummary>[] = [
  {
    key: 'title',
    header: 'Session',
    render: (s) => (
      <div>
        <Link to={`/admin/sessions/${s.session_id}`} className="font-medium hover:text-accent" onClick={(e) => e.stopPropagation()}>
          {s.title}
        </Link>
        <p className="text-xs text-ink-faint">
          {s.session_id} · {SESSION_TYPE_LABEL[s.session_type]}
        </p>
        {/* On phones the status column is hidden, so the chips sit under the title */}
        <div className="mt-2 flex flex-wrap gap-1.5 sm:hidden">
          <SessionStatusBadge status={s.status} />
          {s.certified_at && <Badge tone="success">Certified</Badge>}
          {s.legal_hold && <Badge tone="info" icon={<Gavel />}>Hold</Badge>}
        </div>
      </div>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    hideOnMobile: true,
    render: (s) => (
      <div className="flex flex-wrap gap-1.5">
        <SessionStatusBadge status={s.status} />
        {s.certified_at && <Badge tone="success">Certified</Badge>}
        {s.legal_hold && <Badge tone="info" icon={<Gavel />}>Hold</Badge>}
      </div>
    ),
  },
  { key: 'window', header: 'Voting window', hideOnMobile: true, render: (s) => <span className="text-ink-muted">{formatDate(s.start_time)}</span> },
  {
    key: 'turnout',
    header: 'Turnout',
    align: 'right',
    render: (s) => (
      <div className="ml-auto w-16 sm:w-28">
        <p className="tabular">
          <span className="hidden sm:inline">
            {s.ballots}/{s.eligible_voters} <span className="text-ink-faint">· </span>
          </span>
          {percent(s.turnout)}
        </p>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full rounded-full bg-accent" style={{ width: percent(s.turnout) }} />
        </div>
      </div>
    ),
  },
];

/** Find a session. Clicking a row opens its management page. */
export default function SessionsListPage() {
  const navigate = useNavigate();
  const overview = useApi(() => admin.getOverview(), []);
  const [filter, setFilter] = useState<Filter>('all');
  const sessions = overview.data?.sessions ?? [];
  const count = (f: Filter) => sessions.filter(MATCH[f]).length;

  return (
    <>
      <PageHeader title="Sessions" description="Every voting session. Select one to manage it." />
      <Tabs
        className="mb-5"
        label="Filter sessions"
        idPrefix="admin-sessions"
        value={filter}
        onChange={(f) => setFilter(f as Filter)}
        items={[
          { id: 'all', label: 'All', count: sessions.length },
          { id: 'open', label: 'Open', count: count('open') },
          { id: 'upcoming', label: 'Upcoming', count: count('upcoming') },
          { id: 'closed', label: 'Closed', count: count('closed') },
        ]}
      />
      <Card role="tabpanel" id={`admin-sessions-panel-${filter}`} aria-labelledby={`admin-sessions-tab-${filter}`}>
        {overview.error && !overview.data ? (
          <LoadError error={overview.error} onRetry={overview.reload} className="border-0" />
        ) : overview.data ? (
          <Table
            caption="Voting sessions"
            columns={COLUMNS}
            rows={sessions.filter(MATCH[filter])}
            rowKey={(s) => s.session_id}
            onRowClick={(s) => navigate(`/admin/sessions/${s.session_id}`)}
            empty="No sessions in this group."
          />
        ) : (
          <div className="space-y-3">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
