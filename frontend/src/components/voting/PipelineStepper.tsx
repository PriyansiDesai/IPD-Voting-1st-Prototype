import type { ReactNode } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import type { PipelineTrace } from '../../types/api';
import { cn } from '../../utils/cn';
import { percent, shortHash } from '../../utils/format';

export type StepState = 'pending' | 'running' | 'done' | 'failed';

export const PIPELINE_STEPS = [
  { id: 'check', label: 'Checking you can vote', technical: 'Eligibility, voting window and one-vote rule' },
  { id: 'encode', label: 'Preparing your ballot', technical: 'Quantum vote encoding (M3)' },
  { id: 'secure', label: 'Securing your vote', technical: 'Key establishment' },
  { id: 'encrypt', label: 'Encrypting your ballot', technical: 'Ballot encryption' },
  { id: 'record', label: 'Recording it on the ledger', technical: 'Hash-linked ledger' },
] as const;

function StepIcon({ state, n }: { state: StepState; n: number }) {
  return (
    <span
      className={cn(
        'relative z-10 grid h-9 w-9 shrink-0 place-items-center rounded-full border text-sm font-semibold transition-colors duration-300',
        state === 'done' && 'border-success bg-success text-bg',
        state === 'running' && 'border-accent bg-accent/10 text-accent',
        state === 'failed' && 'border-alert bg-alert text-white',
        state === 'pending' && 'border-line bg-surface text-ink-faint',
      )}
    >
      {state === 'done' ? <Check className="h-4 w-4" strokeWidth={3} /> : state === 'failed' ? <X className="h-4 w-4" strokeWidth={3} /> : state === 'running' ? <Loader2 className="h-4 w-4 animate-spin" /> : n}
    </span>
  );
}

function Detail({ children }: { children: ReactNode }) {
  return <div className="mt-3 rounded-2xl border border-line bg-surface-2/60 p-4 text-sm">{children}</div>;
}

/** Label/value pair: stacked on phones (so values never break mid-number), side by side from sm up. */
function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-1.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4 sm:py-1">
      <span className="text-xs text-ink-muted sm:text-sm">{k}</span>
      <span className="min-w-0 break-words font-mono text-[13px] sm:text-right">{v}</span>
    </div>
  );
}

/** Technical detail for one step, from the trace (only shown when the toggle is on). */
function StepDetail({ id, trace }: { id: string; trace?: PipelineTrace }) {
  if (!trace) return null;
  if (id === 'encode') {
    const e = trace.encoding;
    if (e.choice_index < 0) return null;
    return (
      <Detail>
        <Row k="Choice" v={`#${e.choice_index} of ${e.choice_count} (sorted by id)`} />
        <Row k="Encoded bits" v={<span className="text-accent">{e.encoded_bits}</span>} />
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label={`${e.num_qubits} qubits`}>
          {e.encoded_bits.split('').map((b, i) => (
            <span key={i} className={cn('rounded-lg px-2 py-1 font-mono text-xs', b === '1' ? 'bg-accent text-accent-ink' : 'bg-surface-3 text-ink-muted')}>
              q{i} |{b}⟩
            </span>
          ))}
        </div>
      </Detail>
    );
  }
  if (id === 'secure' && trace.bb84) {
    const b = trace.bb84;
    const ratio = Math.min(1, b.qber / 0.3);
    return (
      <Detail>
        <div className="mb-3">
          <div className="mb-1.5 flex justify-between text-xs text-ink-muted">
            <span>Error rate {percent(b.qber, 1)}</span>
            <span>limit {percent(b.qber_threshold, 0)}</span>
          </div>
          <div className="relative h-2.5 overflow-hidden rounded-full bg-surface-3 bg-stripes">
            <div className={cn('h-full rounded-full transition-[width] duration-700', b.secure ? 'bg-success' : 'bg-alert')} style={{ width: `${ratio * 100}%` }} />
            <span className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `${(b.qber_threshold / 0.3) * 100}%` }} aria-hidden />
          </div>
        </div>
        <Row k="Protocol" v="BB84 (simulated)" />
        <Row k="Qubits sent → sifted" v={`${b.qubits_sent.toLocaleString()} → ${b.sifted_bits.toLocaleString()}`} />
        <Row k="Errors in sample" v={`${b.error_count} / ${b.sample_size}`} />
        <Row k="Bases (sender)" v={b.alice_bases_preview.slice(0, 16)} />
        <Row k="Bases (receiver)" v={b.bob_bases_preview.slice(0, 16)} />
        <Row k="Final key" v={b.secure ? `${b.final_key_length} bits` : <span className="text-alert">aborted</span>} />
      </Detail>
    );
  }
  if (id === 'secure' && trace.mlkem) {
    return (
      <Detail>
        <Row k="Protocol" v={`${trace.mlkem.kem_alg} encapsulation`} />
        <Row k="Election key id" v={shortHash(trace.mlkem.key_id)} />
        <Row k="KEM ciphertext" v={`${trace.mlkem.kem_ciphertext_bytes} bytes`} />
      </Detail>
    );
  }
  if (id === 'encrypt' && trace.encryption) {
    return (
      <Detail>
        <Row k="Algorithm" v={trace.encryption.algorithm} />
        <Row k="Ciphertext" v={`${trace.encryption.ciphertext_preview.slice(0, 32)}…`} />
        <Row k="Size" v={`${trace.encryption.payload_bytes} bytes`} />
      </Detail>
    );
  }
  if (id === 'record' && trace.block) {
    return (
      <Detail>
        <Row k="Block" v={`#${trace.block.index}`} />
        <Row k="Previous hash" v={shortHash(trace.block.prev_hash)} />
        <Row k="Block hash" v={<span className="text-accent">{shortHash(trace.block.hash)}</span>} />
      </Detail>
    );
  }
  return null;
}

type Props = {
  states: StepState[];
  trace?: PipelineTrace;
  technical: boolean;
  /** Message under a failed step. */
  failureNote?: string;
};

/** Vertical list of the five pipeline steps with a connecting line. */
export function PipelineStepper({ states, trace, technical, failureNote }: Props) {
  return (
    <ol className="relative">
      {PIPELINE_STEPS.map((step, i) => {
        const state = states[i];
        const last = i === PIPELINE_STEPS.length - 1;
        const showDetail = technical && (state === 'done' || state === 'failed');
        return (
          <li key={step.id} className="relative flex gap-4 pb-7 last:pb-0" aria-current={state === 'running' ? 'step' : undefined}>
            {!last && (
              <span
                aria-hidden
                className={cn('absolute left-[17px] top-9 bottom-0 w-0.5 transition-colors duration-500', state === 'done' ? 'bg-success' : 'bg-line')}
              />
            )}
            <StepIcon state={state} n={i + 1} />
            <div className="min-w-0 flex-1 pt-1.5">
              <p className={cn('font-medium transition-colors', state === 'pending' ? 'text-ink-faint' : state === 'failed' ? 'text-alert' : 'text-ink')}>
                {step.label}
                {state === 'running' && <span className="sr-only"> (in progress)</span>}
              </p>
              {technical && <p className="text-xs text-ink-faint">{step.technical}</p>}
              {state === 'failed' && failureNote && <p className="mt-1 text-sm text-alert">{failureNote}</p>}
              {showDetail && <StepDetail id={step.id} trace={trace} />}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
