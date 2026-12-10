import { useRef, type KeyboardEvent } from 'react';
import { Check, MinusCircle, ThumbsDown, ThumbsUp } from 'lucide-react';
import type { Choice, SessionType } from '../../types/api';
import { cn } from '../../utils/cn';
import { initials } from '../../utils/format';

type Props = {
  sessionType: SessionType;
  choices: Choice[];
  value: string | null;
  onChange: (id: string) => void;
  label: string;
  disabled?: boolean;
};

const YES_NO_ICON: Record<string, typeof ThumbsUp> = { Yes: ThumbsUp, No: ThumbsDown, Abstain: MinusCircle };

/**
 * Ballot choices as an accessible radio group (arrow keys move and select, like native radios).
 * Layout follows the ballot type: candidate grid, large Yes/No tiles, or a lettered option list.
 */
export function ChoiceGroup({ sessionType, choices, value, onChange, label, disabled }: Props) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const focusIndex = Math.max(0, choices.findIndex((c) => c.id === value));

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    const next = (i + keys[e.key] + choices.length) % choices.length;
    onChange(choices[next].id);
    refs.current[next]?.focus();
  }

  const layout =
    sessionType === 'candidate_election'
      ? 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3'
      : sessionType === 'yes_no'
        ? cn('grid gap-3', choices.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')
        : 'grid gap-3';

  return (
    <div role="radiogroup" aria-label={label} className={layout}>
      {choices.map((c, i) => {
        const selected = c.id === value;
        const Icon = YES_NO_ICON[c.label];
        return (
          <button
            key={c.id}
            ref={(el) => (refs.current[i] = el)}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={i === focusIndex ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(c.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              'group relative flex items-center gap-4 rounded-tile border bg-surface text-left transition-all disabled:opacity-50',
              selected ? 'border-accent bg-accent/[0.06] ring-1 ring-accent' : 'border-line hover:border-ink-faint hover:bg-surface-2',
              sessionType === 'yes_no' ? 'flex-col justify-center px-6 py-8 text-center' : 'px-4 py-4',
            )}
          >
            {/* Leading marker */}
            {sessionType === 'candidate_election' && (
              <span
                className={cn(
                  'grid h-12 w-12 shrink-0 place-items-center rounded-full text-sm font-semibold transition-colors',
                  selected ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-muted group-hover:text-ink',
                )}
              >
                {initials(c.label)}
              </span>
            )}
            {sessionType === 'yes_no' && Icon && (
              <Icon className={cn('h-8 w-8 transition-colors', selected ? 'text-accent' : 'text-ink-muted')} aria-hidden />
            )}
            {sessionType === 'single_choice' && (
              <span
                className={cn(
                  'grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-semibold',
                  selected ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-muted',
                )}
              >
                {String.fromCharCode(65 + i)}
              </span>
            )}

            <span className={cn('min-w-0 flex-1', sessionType === 'yes_no' ? 'text-xl font-semibold' : 'font-medium')}>{c.label}</span>

            {/* Selection indicator */}
            {sessionType !== 'yes_no' && (
              <span
                className={cn(
                  'grid h-6 w-6 shrink-0 place-items-center rounded-full border transition-colors',
                  selected ? 'border-accent bg-accent text-accent-ink' : 'border-line',
                )}
                aria-hidden
              >
                {selected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
              </span>
            )}
            {sessionType === 'yes_no' && selected && (
              <span className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full bg-accent text-accent-ink" aria-hidden>
                <Check className="h-3.5 w-3.5" strokeWidth={3} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
