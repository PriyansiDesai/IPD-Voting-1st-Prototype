import { AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from './Button';
import { EmptyState } from './EmptyState';

/** Shown when a page's data couldn't be loaded. Offers a retry instead of an endless spinner. */
export function LoadError({ error, onRetry, className }: { error: unknown; onRetry: () => void; className?: string }) {
  return (
    <EmptyState
      tone="alert"
      icon={<AlertTriangle />}
      title="Couldn’t load this"
      description={error instanceof Error ? error.message : 'Something went wrong.'}
      action={
        <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} onClick={onRetry}>
          Try again
        </Button>
      }
      className={className}
    />
  );
}
