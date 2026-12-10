import { Link } from 'react-router-dom';
import { ArrowUpRight, CalendarClock, CheckCircle2, Clock } from 'lucide-react';
import { Badge, buttonClasses } from '../ui';
import { SessionStatusBadge } from './SessionStatusBadge';
import type { Session } from '../../types/api';
import { SESSION_TYPE_LABEL, formatDate, formatDateTime, formatDuration } from '../../utils/format';

/** One session in the "My sessions" list: what it is, when, and the one action that makes sense now. */
export function SessionCard({ session: s, now }: { session: Session; now: Date }) {
  const start = Date.parse(s.start_time);
  const end = Date.parse(s.end_time);
  const t = now.getTime();

  let when: string;
  let action: { to: string; label: string; primary: boolean } | null = null;

  if (s.status === 'ACTIVE') {
    when = `Closes in ${formatDuration(end - t)}`;
    action = s.has_voted
      ? { to: `/sessions/${s.session_id}`, label: 'View my vote', primary: false }
      : { to: `/sessions/${s.session_id}`, label: 'Vote now', primary: true };
  } else if (s.status === 'COMPLETED') {
    when = `Closed ${formatDate(s.end_time)}`;
    action = { to: `/sessions/${s.session_id}/results`, label: 'View results', primary: false };
  } else {
    when = start > t ? `Opens in ${formatDuration(start - t)} · ${formatDateTime(s.start_time)}` : formatDateTime(s.start_time);
  }

  return (
    <article className="card flex flex-col p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <SessionStatusBadge status={s.status} />
        <Badge tone="outline">{SESSION_TYPE_LABEL[s.session_type]}</Badge>
        {s.has_voted && (
          <Badge tone="success" icon={<CheckCircle2 />} className="ml-auto">
            Voted
          </Badge>
        )}
      </div>

      <h3 className="mt-4 text-lg font-semibold tracking-tight">{s.title}</h3>
      <p className="mt-1 line-clamp-2 text-sm text-ink-muted">{s.question}</p>

      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-6">
        <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
          {s.status === 'UPCOMING' ? <CalendarClock className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
          {when}
        </span>
        {action && (
          <Link to={action.to} className={buttonClasses({ variant: action.primary ? 'primary' : 'secondary', size: 'sm' })}>
            {action.label}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
    </article>
  );
}
