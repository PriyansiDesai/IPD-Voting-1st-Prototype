import { Atom } from 'lucide-react';

/** QuantumVote wordmark. `markOnly` shows just the round atom icon (collapsed sidebar). */
export default function Logo({ size = 'md', markOnly = false }: { size?: 'md' | 'lg'; markOnly?: boolean }) {
  const big = size === 'lg';
  return (
    <span className="inline-flex select-none items-center gap-2">
      <span className={`grid shrink-0 place-items-center rounded-full bg-accent text-accent-ink ${big ? 'h-10 w-10' : 'h-8 w-8'}`}>
        <Atom className={big ? 'h-6 w-6' : 'h-5 w-5'} strokeWidth={2.25} aria-hidden />
      </span>
      {markOnly ? (
        <span className="sr-only">QuantumVote</span>
      ) : (
        <span className={`whitespace-nowrap font-semibold tracking-tight ${big ? 'text-2xl' : 'text-lg'}`}>
          Quantum<span className="text-accent">Vote</span>
        </span>
      )}
    </span>
  );
}
