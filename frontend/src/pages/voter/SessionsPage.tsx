import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, CalendarClock, CircleCheckBig, Inbox, Vote } from 'lucide-react';
import { Badge, EmptyState, LoadError, PageHeader, Skeleton, Tabs, buttonClasses } from '../../components/ui';
import { SessionCard } from '../../components/voting/SessionCard';
import { useApi } from '../../hooks/useApi';
import { demo, getMe, getSessions } from '../../services/api';
import type { Session } from '../../types/api';
import { SESSION_TYPE_LABEL, formatDuration, greeting } from '../../utils/format';

type TabId = 'open' | 'upcoming' | 'closed';

const EMPTY: Record<TabId, { title: string; description: string; icon: JSX.Element }> = {
  open: { title: 'Nothing open right now', description: 'When a session you can vote in opens, it will appear here.', icon: <Inbox /> },
  upcoming: { title: 'No upcoming sessions', description: 'You’ll see sessions here before they open.', icon: <CalendarClock /> },
  closed: { title: 'No closed sessions yet', description: 'Results of past sessions will appear here.', icon: <CircleCheckBig /> },
};

/** Home for voters: what needs my vote now, then everything else by state. */
export default function SessionsPage() {
  const me = useApi(() => getMe(), []);
  const sessions = useApi(() => getSessions(), []);
  const now = demo.now();
  const [tab, setTab] = useState<TabId | null>(null);

  const all = sessions.data ?? [];
  // Open sessions still needing this voter's vote get the highlight card at the top,
  // so the Open tab only lists the rest (no session shown twice).
  const waiting = all.filter((s) => s.status === 'ACTIVE' && !s.has_voted);
  const groups: Record<TabId, Session[]> = {
    open: all.filter((s) => s.status === 'ACTIVE' && s.has_voted),
    upcoming: all.filter((s) => s.status === 'UPCOMING' || s.status === 'APPROVED').sort((a, b) => a.start_time.localeCompare(b.start_time)),
    closed: all.filter((s) => s.status === 'COMPLETED').sort((a, b) => b.end_time.localeCompare(a.end_time)),
  };
  const emptyOpen = waiting.length
    ? { ...EMPTY.open, title: 'Nothing else is open', description: 'Your waiting vote is shown above.' }
    : EMPTY.open;

  // Default tab: wherever there's something to see.
  useEffect(() => {
    if (tab || !sessions.data) return;
    setTab(groups.open.length ? 'open' : groups.upcoming.length ? 'upcoming' : groups.closed.length ? 'closed' : 'open');
  }, [sessions.data, tab, groups.open.length, groups.upcoming.length, groups.closed.length]);

  const current = tab ?? 'open';
  const firstName = me.data?.name.split(' ')[0];

  return (
    <>
      <PageHeader
        title={firstName ? `${greeting(now)}, ${firstName}` : 'My sessions'}
        description={
          sessions.data
            ? waiting.length
              ? `${waiting.length === 1 ? 'One session is' : `${waiting.length} sessions are`} waiting for your vote.`
              : 'You’re up to date — no votes waiting.'
            : 'Loading your sessions…'
        }
      />

      {/* Needs your vote */}
      {waiting.map((s) => (
        <section key={s.session_id} aria-labelledby={`waiting-${s.session_id}`} className="relative mb-8 overflow-hidden rounded-card bg-accent p-6 text-accent-ink sm:p-8">
          <div className="absolute -right-10 -top-10 h-48 w-48 rounded-full bg-black/5" aria-hidden />
          <div className="relative flex flex-wrap items-end justify-between gap-6">
            <div className="max-w-xl">
              <p className="inline-flex items-center gap-2 text-sm font-medium">
                <Vote className="h-4 w-4" /> Your vote is waiting · {SESSION_TYPE_LABEL[s.session_type]}
              </p>
              <h2 id={`waiting-${s.session_id}`} className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">
                {s.title}
              </h2>
              <p className="mt-1 text-accent-ink/75">{s.question}</p>
              <p className="mt-4 text-sm font-medium">Closes in {formatDuration(Date.parse(s.end_time) - now.getTime())}</p>
            </div>
            <Link to={`/sessions/${s.session_id}`} className={buttonClasses({ size: 'lg', className: 'bg-bg text-ink hover:bg-surface' })}>
              Vote now <ArrowUpRight className="h-4 w-4" />
            </Link>
          </div>
        </section>
      ))}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Tabs
          label="Filter sessions"
          idPrefix="sessions"
          value={current}
          onChange={(id) => setTab(id as TabId)}
          items={[
            { id: 'open', label: 'Open', count: groups.open.length },
            { id: 'upcoming', label: 'Upcoming', count: groups.upcoming.length },
            { id: 'closed', label: 'Closed', count: groups.closed.length },
          ]}
        />
        {sessions.data && (
          <Badge tone="outline" className="hidden sm:inline-flex">
            {all.length} session{all.length === 1 ? '' : 's'} you can take part in
          </Badge>
        )}
      </div>

      <div role="tabpanel" id={`sessions-panel-${current}`} aria-labelledby={`sessions-tab-${current}`}>
        {sessions.error && !sessions.data ? (
          <LoadError error={sessions.error} onRetry={sessions.reload} />
        ) : !sessions.data ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-52" />
            <Skeleton className="h-52" />
          </div>
        ) : groups[current].length === 0 ? (
          <EmptyState {...(current === 'open' ? emptyOpen : EMPTY[current])} />
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {groups[current].map((s) => (
              <SessionCard key={s.session_id} session={s} now={now} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
