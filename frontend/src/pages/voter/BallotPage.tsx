import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowRight, BarChart3, CalendarClock, CheckCircle2, Clock, FileSearch, Lock, ReceiptText } from 'lucide-react';
import { Badge, Button, EmptyState, Modal, PageHeader, Skeleton, buttonClasses } from '../../components/ui';
import { ChoiceGroup } from '../../components/voting/ChoiceGroup';
import { SessionStatusBadge } from '../../components/voting/SessionStatusBadge';
import { useApi } from '../../hooks/useApi';
import { demo, getMyReceipt, getSession } from '../../services/api';
import { SESSION_TYPE_LABEL, formatDateTime, formatDuration } from '../../utils/format';

export type CastingState = { choiceId: string; choiceLabel: string; idempotencyKey: string };

/** One question, its choices, and a confirmation step. Nothing else. */
export default function BallotPage() {
  const { sessionId = '' } = useParams();
  const navigate = useNavigate();
  const session = useApi(() => getSession(sessionId), [sessionId], { live: false });
  const receipt = useApi(() => getMyReceipt(sessionId), [sessionId], { live: false });
  const [choiceId, setChoiceId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const now = demo.now();

  const back = { to: '/sessions', label: 'My sessions' };

  if (session.error) {
    return (
      <>
        <PageHeader title="Session not found" back={back} />
        <EmptyState icon={<FileSearch />} title="We couldn’t find this session" description="It may not exist, or you may not be eligible to vote in it." />
      </>
    );
  }

  const s = session.data;
  if (!s) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-10 w-80 max-w-full" />
        <Skeleton className="h-5 w-[28rem] max-w-full" />
        <div className="grid gap-3 pt-6 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      </div>
    );
  }

  const choice = s.choices.find((c) => c.id === choiceId);
  const closesIn = formatDuration(Date.parse(s.end_time) - now.getTime());

  const header = (
    <PageHeader
      back={back}
      eyebrow={
        <>
          <SessionStatusBadge status={s.status} />
          <Badge tone="outline">{SESSION_TYPE_LABEL[s.session_type]}</Badge>
          {s.status === 'ACTIVE' && (
            <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
              <Clock className="h-3.5 w-3.5" /> Closes in {closesIn}
            </span>
          )}
        </>
      }
      title={s.title}
      description={s.question}
    />
  );

  // Already voted
  if (s.has_voted) {
    return (
      <>
        {header}
        <EmptyState
          icon={<CheckCircle2 />}
          title="You’ve already voted in this session"
          description="Each voter can vote once, and votes can’t be changed. Your receipt shows where your vote is recorded."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {receipt.data && (
                <Link to={`/receipt/${receipt.data.receipt_id}`} className={buttonClasses({ size: 'md' })}>
                  <ReceiptText className="h-4 w-4" /> View my receipt
                </Link>
              )}
              {s.status === 'COMPLETED' && (
                <Link to={`/sessions/${s.session_id}/results`} className={buttonClasses({ variant: 'secondary' })}>
                  <BarChart3 className="h-4 w-4" /> Results
                </Link>
              )}
            </div>
          }
        />
      </>
    );
  }

  // Not open
  if (s.status !== 'ACTIVE') {
    const upcoming = s.status !== 'COMPLETED';
    return (
      <>
        {header}
        <EmptyState
          icon={upcoming ? <CalendarClock /> : <Lock />}
          title={upcoming ? 'Voting hasn’t opened yet' : 'Voting has closed'}
          description={upcoming ? `This session opens on ${formatDateTime(s.start_time)}.` : `This session closed on ${formatDateTime(s.end_time)}.`}
          action={
            !upcoming && (
              <Link to={`/sessions/${s.session_id}/results`} className={buttonClasses()}>
                <BarChart3 className="h-4 w-4" /> View results
              </Link>
            )
          }
        />
      </>
    );
  }

  function confirm() {
    if (!choice) return;
    const state: CastingState = { choiceId: choice.id, choiceLabel: choice.label, idempotencyKey: crypto.randomUUID() };
    navigate(`/sessions/${s!.session_id}/casting`, { state });
  }

  return (
    <>
      {header}

      <h2 className="mb-4 text-sm font-medium text-ink-muted">
        {s.session_type === 'candidate_election' ? `Choose one of ${s.choices.length} candidates` : 'Choose one option'}
      </h2>
      <ChoiceGroup sessionType={s.session_type} choices={s.choices} value={choiceId} onChange={setChoiceId} label={s.question} />

      {/* Review bar */}
      <div className="sticky bottom-4 z-10 mt-8">
        <div className="card flex flex-wrap items-center justify-between gap-3 border-ink-faint/40 bg-surface-2/95 p-4 shadow-2xl backdrop-blur">
          <p className="text-sm" aria-live="polite">
            {choice ? (
              <>
                Your choice: <span className="font-semibold">{choice.label}</span>
              </>
            ) : (
              <span className="text-ink-muted">Select a choice to continue</span>
            )}
          </p>
          <Button disabled={!choice} onClick={() => setConfirming(true)}>
            Review vote <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Confirm your vote"
        description={
          <>
            You’re voting for <span className="font-semibold text-ink">{choice?.label}</span> in {s.title}. Once recorded, your vote can’t be changed.
          </>
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Go back
            </Button>
            <Button onClick={confirm}>Cast my vote</Button>
          </>
        }
      >
        <p className="flex items-start gap-2 rounded-2xl bg-surface-2 p-3 text-xs text-ink-muted">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
          Your ballot is encrypted before it is stored. Your receipt proves your vote was recorded without revealing your choice.
        </p>
      </Modal>
    </>
  );
}
