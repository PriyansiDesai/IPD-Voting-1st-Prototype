import { Atom } from 'lucide-react';

export default function Logo({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const big = size === 'lg';
  return (
    <span className="inline-flex items-center gap-2 select-none">
      <span
        className={`grid place-items-center rounded-full bg-accent text-accent-ink ${
          big ? 'h-10 w-10' : 'h-8 w-8'
        }`}
      >
        <Atom className={big ? 'h-6 w-6' : 'h-5 w-5'} strokeWidth={2.25} />
      </span>
      <span className={`font-semibold tracking-tight ${big ? 'text-2xl' : 'text-lg'}`}>
        Quantum<span className="text-accent">Vote</span>
      </span>
    </span>
  );
}
