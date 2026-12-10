import { FlaskConical } from 'lucide-react';

/** Always-visible reminder that the app runs on simulated data (docs/MASTER_PLAN.md §14.8.3). */
export default function PrototypePill() {
  return (
    <span className="pill border border-line bg-surface-2 text-ink-muted" title="No backend is connected; all data is simulated in the browser.">
      <FlaskConical className="h-3.5 w-3.5 text-accent" />
      <span className="hidden sm:inline">Prototype — simulated data</span>
      <span className="sm:hidden">Prototype</span>
    </span>
  );
}
