import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, ReceiptText, RotateCcw, ShieldAlert } from 'lucide-react';
import { Button, Card, buttonClasses } from '../../components/ui';
import { PipelineStepper, PIPELINE_STEPS, type StepState } from '../../components/voting/PipelineStepper';
import { castVote } from '../../services/api';
import { isApiError } from '../../services/errors';
import { SPEED_FACTOR, useDemoStore } from '../../stores/demoStore';
import type { CastVoteResult, PipelineTrace } from '../../types/api';
import { cn } from '../../utils/cn';
import { percent } from '../../utils/format';
import type { CastingState } from './BallotPage';

// Base time each step is shown for (ms), scaled by the presenter speed setting.
const STEP_MS = [700, 1000, 1500, 900, 1000];
// The vote request must have finished before this step can complete.
const NEEDS_RESULT_FROM = 2;

type Outcome =
  | { kind: 'running' }
  | { kind: 'success'; result: CastVoteResult }
  | { kind: 'aborted'; trace: PipelineTrace; message: string }
  | { kind: 'error'; message: string; duplicate: boolean };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Shows the vote travelling through the pipeline while POST /vote runs. */
export default function CastingPage() {
  const { sessionId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as CastingState | null;
  const speed = SPEED_FACTOR[useDemoStore((s) => s.speed)];
  const [technical, setTechnical] = useState(false);
  const [steps, setSteps] = useState<StepState[]>(PIPELINE_STEPS.map(() => 'pending'));
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'running' });
  const [attempt, setAttempt] = useState(0);
  const request = useRef<{ attempt: number; promise: Promise<CastVoteResult> } | null>(null);

  useEffect(() => {
    if (!state) return;
    let cancelled = false;
    // One request per attempt, even when React runs effects twice in development.
    if (!request.current || request.current.attempt !== attempt) {
      const key = attempt === 0 ? state.idempotencyKey : crypto.randomUUID();
      request.current = { attempt, promise: castVote(sessionId, state.choiceId, { idempotencyKey: key }) };
    }
    const promise = request.current.promise;
    const settled = promise.then(
      (result) => ({ ok: true as const, result }),
      (error: unknown) => ({ ok: false as const, error }),
    );

    (async () => {
      const set = (i: number, st: StepState) => !cancelled && setSteps((prev) => prev.map((p, j) => (j === i ? st : p)));
      setSteps(PIPELINE_STEPS.map(() => 'pending'));
      setOutcome({ kind: 'running' });

      for (let i = 0; i < PIPELINE_STEPS.length; i++) {
        if (cancelled) return;
        set(i, 'running');
        await sleep(STEP_MS[i] * speed);
        if (i >= NEEDS_RESULT_FROM || i === 0) {
          const r = await settled;
          if (cancelled) return;
          if (!r.ok) {
            const e = r.error;
            if (isApiError(e) && e.code === 'crypto_failure' && e.trace) {
              // The key exchange step is where an eavesdropper is caught.
              if (i < NEEDS_RESULT_FROM) {
                set(i, 'done');
                continue; // keep animating up to the secure step, then fail there
              }
              set(i, 'failed');
              setOutcome({ kind: 'aborted', trace: e.trace, message: e.message });
              return;
            }
            set(i, 'failed');
            setOutcome({ kind: 'error', message: (e as Error).message, duplicate: isApiError(e) && e.code === 'duplicate_vote' });
            return;
          }
          if (i === PIPELINE_STEPS.length - 1) {
            set(i, 'done');
            setOutcome({ kind: 'success', result: r.result });
            return;
          }
        }
        set(i, 'done');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [attempt, sessionId, state, speed]);

  if (!state) return <Navigate to={`/sessions/${sessionId}`} replace />;

  const trace = outcome.kind === 'success' ? outcome.result.trace : outcome.kind === 'aborted' ? outcome.trace : undefined;
  const qber = outcome.kind === 'aborted' ? outcome.trace.bb84?.qber : undefined;

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-ink-muted">Your choice: {state.choiceLabel}</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight" aria-live="polite">
            {outcome.kind === 'running' && 'Casting your vote…'}
            {outcome.kind === 'success' && 'Your vote is recorded'}
            {outcome.kind === 'aborted' && 'We stopped your vote to keep it safe'}
            {outcome.kind === 'error' && 'Your vote wasn’t recorded'}
          </h1>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm text-ink-muted">
          <span className="relative inline-flex">
            <input type="checkbox" role="switch" checked={technical} onChange={(e) => setTechnical(e.target.checked)} className="peer sr-only" />
            <span className="h-6 w-11 rounded-full bg-surface-3 transition-colors peer-checked:bg-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent" />
            <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform peer-checked:translate-x-5" />
          </span>
          Show technical details
        </label>
      </div>

      <Card className={cn('transition-colors', outcome.kind === 'aborted' && 'border-alert/50')}>
        <PipelineStepper
          states={steps}
          trace={trace}
          technical={technical}
          failureNote={
            outcome.kind === 'aborted'
              ? `Interference detected: ${qber !== undefined ? `${percent(qber, 1)} errors, ` : ''}above the 11% safety limit.`
              : outcome.kind === 'error'
                ? outcome.message
                : undefined
          }
        />
      </Card>

      {/* Outcome */}
      {outcome.kind === 'success' && (
        <Card className="mt-4 flex flex-col gap-4 border-success/40 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-start gap-4">
            <CheckCircle2 className="h-8 w-8 shrink-0 text-success" />
            <div className="min-w-0">
              <p className="font-medium">Recorded in block #{outcome.result.receipt.block_index}</p>
              <p className="text-sm text-ink-muted">Keep your receipt to check your vote later. It doesn’t reveal how you voted.</p>
            </div>
          </div>
          <Link to={`/receipt/${outcome.result.receipt.receipt_id}`} className={buttonClasses({ className: 'w-full sm:w-auto' })}>
            <ReceiptText className="h-4 w-4" /> View receipt
          </Link>
        </Card>
      )}

      {outcome.kind === 'aborted' && (
        <Card className="mt-4 border-alert/40">
          <div className="flex items-start gap-4">
            <ShieldAlert className="h-8 w-8 shrink-0 text-alert" />
            <div>
              <p className="font-medium">Possible eavesdropper on the key exchange</p>
              <p className="mt-1 text-sm text-ink-muted">
                The quantum key exchange saw too many errors, which is what happens when someone intercepts it. To protect your ballot,
                nothing was encrypted or recorded. You can safely try again.
              </p>
            </div>
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => navigate(`/sessions/${sessionId}`)}>
              Back to ballot
            </Button>
            <Button icon={<RotateCcw className="h-4 w-4" />} onClick={() => setAttempt((a) => a + 1)}>
              Try again
            </Button>
          </div>
        </Card>
      )}

      {outcome.kind === 'error' && (
        <Card className="mt-4">
          <p className="text-sm text-ink-muted">{outcome.duplicate ? 'You’ve already voted in this session.' : 'Something went wrong. No vote was recorded.'}</p>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Link to={`/sessions/${sessionId}`} className={buttonClasses({ variant: outcome.duplicate ? 'primary' : 'secondary' })}>
              {outcome.duplicate ? 'View my vote' : 'Back to ballot'}
            </Link>
            {!outcome.duplicate && (
              <Button icon={<RotateCcw className="h-4 w-4" />} onClick={() => setAttempt((a) => a + 1)}>
                Try again
              </Button>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
