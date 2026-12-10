import { useState } from 'react';
import { Badge, Card, LoadError, PageHeader, PillSelect, Skeleton, Table, type Column } from '../../components/ui';
import { useApi } from '../../hooks/useApi';
import { admin } from '../../services/api';
import type { AuditEvent } from '../../types/api';
import { formatDateTime } from '../../utils/format';

const ACTION_LABEL: Record<string, { label: string; tone: 'neutral' | 'success' | 'info' | 'accent' }> = {
  STATUS_CHANGE: { label: 'Status change', tone: 'neutral' },
  CERTIFY_SESSION: { label: 'Certified', tone: 'success' },
  LEGAL_HOLD_PLACED: { label: 'Legal hold placed', tone: 'info' },
  LEGAL_HOLD_REMOVED: { label: 'Legal hold removed', tone: 'info' },
};

/** Review every administrative action. Voter identities are never recorded here. */
export default function AuditLogPage() {
  const log = useApi(() => admin.getAuditLog(), []);
  const overview = useApi(() => admin.getOverview(), [], { live: false });
  const titles = new Map((overview.data?.sessions ?? []).map((s) => [s.session_id, s.title]));
  const SESSION_BY_ID = { get: (id: string) => (titles.has(id) ? { title: titles.get(id)! } : undefined) };

  const COLUMNS: Column<AuditEvent>[] = [
    { key: 'ts', header: 'When', render: (e) => <span className="whitespace-nowrap text-ink-muted">{formatDateTime(e.timestamp, { year: true })}</span> },
    {
      key: 'action',
      header: 'Action',
      render: (e) => {
        const a = ACTION_LABEL[e.action] ?? { label: e.action, tone: 'accent' as const };
        return <Badge tone={a.tone}>{a.label}</Badge>;
      },
    },
    { key: 'session', header: 'Session', hideOnMobile: true, render: (e) => (e.session_id ? SESSION_BY_ID.get(e.session_id)?.title ?? e.session_id : '—') },
    { key: 'details', header: 'Details', render: (e) => <span className="text-ink-muted">{e.details}</span> },
  ];
  const [session, setSession] = useState('all');
  const [action, setAction] = useState('all');
  const events = (log.data ?? []).filter((e) => (session === 'all' || e.session_id === session) && (action === 'all' || e.action === action));
  const sessionIds = [...new Set((log.data ?? []).map((e) => e.session_id).filter(Boolean))] as string[];

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every administrative action, newest first. Deliberately contains no voter identities or ballot data."
        actions={
          <>
            <PillSelect
              label="Filter by session"
              value={session}
              onChange={setSession}
              options={[{ value: 'all', label: 'All sessions' }, ...sessionIds.sort().map((id) => ({ value: id, label: SESSION_BY_ID.get(id)?.title ?? id }))]}
            />
            <PillSelect
              label="Filter by action"
              value={action}
              onChange={setAction}
              options={[{ value: 'all', label: 'All actions' }, ...Object.entries(ACTION_LABEL).map(([value, a]) => ({ value, label: a.label }))]}
            />
          </>
        }
      />
      <Card>
        {log.error && !log.data ? (
          <LoadError error={log.error} onRetry={log.reload} className="border-0" />
        ) : log.data ? (
          <Table caption="Audit events" columns={COLUMNS} rows={events} rowKey={(e) => String(e.id)} empty="No events match these filters." />
        ) : (
          <Skeleton className="h-64" />
        )}
      </Card>
    </>
  );
}
