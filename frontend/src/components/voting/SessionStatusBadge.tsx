import { Badge } from '../ui';
import type { SessionStatus } from '../../types/api';

const MAP: Record<SessionStatus, { label: string; tone: 'accent' | 'info' | 'neutral' | 'outline'; pulse?: boolean }> = {
  ACTIVE: { label: 'Open', tone: 'accent', pulse: true },
  UPCOMING: { label: 'Upcoming', tone: 'info' },
  APPROVED: { label: 'Approved', tone: 'outline' },
  DRAFT: { label: 'Draft', tone: 'outline' },
  COMPLETED: { label: 'Closed', tone: 'neutral' },
};

export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  const m = MAP[status];
  return (
    <Badge tone={m.tone} dot={m.pulse ? 'pulse' : true}>
      {m.label}
    </Badge>
  );
}
