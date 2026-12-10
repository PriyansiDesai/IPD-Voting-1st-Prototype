import { useRef, type KeyboardEvent } from 'react';
import { cn } from '../../utils/cn';

export type TabItem = { id: string; label: string; count?: number };

type TabsProps = {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  /** Accessible name for the tab list. */
  label: string;
  /** id prefix used to link tabs to panels: tab = `${idPrefix}-tab-${id}`, panel = `${idPrefix}-panel-${id}`. */
  idPrefix?: string;
  size?: 'sm' | 'md';
  className?: string;
};

/** Segmented pill tabs with arrow-key navigation (WAI-ARIA tabs pattern). */
export function Tabs({ items, value, onChange, label, idPrefix = 'tabs', size = 'md', className }: TabsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = items.length - 1;
    let next = -1;
    if (e.key === 'ArrowRight') next = index === last ? 0 : index + 1;
    else if (e.key === 'ArrowLeft') next = index === 0 ? last : index - 1;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    if (next < 0) return;
    e.preventDefault();
    onChange(items[next].id);
    refs.current[next]?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        'max-w-full gap-1 overflow-x-auto rounded-full border border-line bg-surface p-1',
        // Page-level tabs share the full width on phones instead of being clipped.
        size === 'md' ? 'flex w-full sm:inline-flex sm:w-auto' : 'inline-flex',
        className,
      )}
    >
      {items.map((item, i) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => (refs.current[i] = el)}
            role="tab"
            type="button"
            id={`${idPrefix}-tab-${item.id}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${item.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium transition-colors',
              size === 'sm' ? 'px-3 py-1 text-xs' : 'flex-1 px-2.5 py-1.5 text-[13px] sm:flex-none sm:px-4 sm:text-sm',
              selected ? 'bg-accent text-accent-ink' : 'text-ink-muted hover:text-ink',
            )}
          >
            {item.label}
            {item.count !== undefined && (
              <span className={cn('rounded-full px-1.5 text-[11px] tabular', selected ? 'bg-black/15' : 'bg-surface-2')}>
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
