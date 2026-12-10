import { Construction } from 'lucide-react';

/** Temporary page used until each screen is built (Phase 0 scaffold). */
export default function PlaceholderPage({ title, phase }: { title: string; phase: number }) {
  return (
    <section>
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      <div className="card mt-6 flex flex-col items-center gap-3 bg-stripes px-6 py-16 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-surface-2">
          <Construction className="h-5 w-5 text-accent" />
        </span>
        <p className="text-ink-muted">
          This screen is coming in <span className="text-ink">Phase {phase}</span>.
        </p>
      </div>
    </section>
  );
}
