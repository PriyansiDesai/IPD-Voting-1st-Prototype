import { useState } from 'react';
import { Presentation, RotateCcw, X } from 'lucide-react';
import { PillSelect, useToast } from '../ui';
import { demo } from '../../services/api';
import { useDemoStore, type DemoSpeed } from '../../stores/demoStore';
import type { CryptoMode } from '../../types/api';
import { cn } from '../../utils/cn';

/**
 * Floating presenter controls (decision F3: admins, or anyone with ?demo=1).
 * Changes how the next vote's pipeline behaves; nothing here exists in the real system.
 */
export function PresenterPanel({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const { eavesdrop, cryptoMode, speed, set } = useDemoStore();
  const toast = useToast();

  return (
    <div className={cn('fixed bottom-4 left-4 z-40', className)}>
      {open ? (
        <div className="w-72 rounded-card border border-line bg-surface-2 p-4 shadow-2xl">
          <div className="mb-4 flex items-center justify-between">
            <p className="text-sm font-semibold">Presenter controls</p>
            <button onClick={() => setOpen(false)} className="text-ink-muted hover:text-ink" aria-label="Close presenter controls">
              <X className="h-4 w-4" />
            </button>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 py-2 text-sm">
            <span>
              Eavesdropper
              <span className="block text-xs text-ink-faint">Next key exchange is intercepted</span>
            </span>
            <span className="relative inline-flex">
              <input
                type="checkbox"
                role="switch"
                checked={eavesdrop}
                onChange={(e) => set({ eavesdrop: e.target.checked })}
                className="peer sr-only"
              />
              <span className="h-6 w-11 rounded-full bg-surface-3 transition-colors peer-checked:bg-alert peer-focus-visible:ring-2 peer-focus-visible:ring-accent" />
              <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform peer-checked:translate-x-5" />
            </span>
          </label>

          <div className="flex items-center justify-between gap-3 py-2 text-sm">
            <span>Encryption</span>
            <PillSelect
              label="Encryption mode"
              value={cryptoMode}
              onChange={(v) => set({ cryptoMode: v as CryptoMode })}
              options={[
                { value: 'bb84_fernet', label: 'BB84 + Fernet' },
                { value: 'mlkem_aes256gcm', label: 'ML-KEM + AES-GCM' },
              ]}
            />
          </div>

          <div className="flex items-center justify-between gap-3 py-2 text-sm">
            <span>Animation speed</span>
            <PillSelect
              label="Animation speed"
              value={speed}
              onChange={(v) => set({ speed: v as DemoSpeed })}
              options={[
                { value: 'slow', label: 'Slow' },
                { value: 'normal', label: 'Normal' },
                { value: 'fast', label: 'Fast' },
              ]}
            />
          </div>

          <div className="mt-3 border-t border-line pt-3">
            {confirmReset ? (
              <div className="flex items-center gap-2">
                <span className="flex-1 text-xs text-ink-muted">Remove all votes and changes made in this browser?</span>
                <button className="rounded-full px-3 py-1.5 text-xs text-ink-muted hover:text-ink" onClick={() => setConfirmReset(false)}>
                  Cancel
                </button>
                <button
                  className="rounded-full bg-alert px-3 py-1.5 text-xs font-medium text-white"
                  onClick={() => {
                    demo.reset();
                    setConfirmReset(false);
                    toast({ title: 'Demo data reset', description: 'The seeded history has been restored.', tone: 'info' });
                  }}
                >
                  Reset
                </button>
              </div>
            ) : (
              <button
                className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-line py-2 text-xs font-medium text-ink-muted transition-colors hover:bg-surface-3 hover:text-ink"
                onClick={() => setConfirmReset(true)}
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset demo data
              </button>
            )}
          </div>
        </div>
      ) : (
        <button
          onClick={() => setOpen(true)}
          aria-label={`Presenter controls${eavesdrop ? ' (eavesdropper on)' : ''}`}
          className={cn(
            'inline-flex items-center gap-2 rounded-full border p-3 text-sm font-medium shadow-xl transition-colors sm:px-4 sm:py-2.5',
            eavesdrop ? 'border-alert/60 bg-alert text-white sm:bg-alert-soft sm:text-alert' : 'border-line bg-surface-2 text-ink hover:bg-surface-3',
          )}
        >
          <Presentation className="h-4 w-4" />
          <span className="hidden sm:inline">Presenter{eavesdrop ? ' · eavesdropper on' : ''}</span>
        </button>
      )}
    </div>
  );
}
