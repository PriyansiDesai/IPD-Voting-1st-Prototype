import { ChevronDown } from 'lucide-react';
import { cn } from '../../utils/cn';

type Option = { value: string; label: string };

type PillSelectProps = {
  /** Accessible name (visually hidden). */
  label: string;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
};

/** Compact pill dropdown for card headers ("Monthly ⌄"). Native <select> for full keyboard/screen-reader support. */
export function PillSelect({ label, options, value, onChange, className }: PillSelectProps) {
  return (
    <label className={cn('relative inline-flex', className)}>
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 cursor-pointer appearance-none rounded-full border border-line bg-surface-2 pl-3.5 pr-8 text-xs font-medium text-ink outline-none transition-colors hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-accent"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} className="bg-surface text-ink">
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" aria-hidden />
    </label>
  );
}
