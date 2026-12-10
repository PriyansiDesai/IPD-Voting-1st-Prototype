import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck, Skull, XCircle } from 'lucide-react';
import { Button, Card, LoadError, Modal, PageHeader, PillSelect, Skeleton } from '../../components/ui';
import { useAction } from '../../hooks/useAction';
import { useApi } from '../../hooks/useApi';
import { admin } from '../../services/api';
import { cn } from '../../utils/cn';
import { formatDateTime, shortHash } from '../../utils/format';

const PAGE = 15;

/** Prove the record hasn't been changed: chain status first, blocks below. */
export default function LedgerPage() {
  const [params, setParams] = useSearchParams();
  const overview = useApi(() => admin.getOverview(), [], { live: false });
  const sessions = (overview.data?.sessions ?? []).filter((s) => s.ballots > 0);
  const sessionId = params.get('session') ?? 'SESS-004';
  const ledger = useApi(() => admin.getLedger(sessionId), [sessionId]);
  const { busy, run } = useAction();
  const [shown, setShown] = useState(PAGE);
  const [tamperOpen, setTamperOpen] = useState(false);

  const l = ledger.data;
  const blocks = l ? [...l.blocks].reverse() : [];
  const title = sessions.find((s) => s.session_id === sessionId)?.title ?? sessionId;
  const target = l ? Math.max(1, l.blocks.length - 6) : 1;

  return (
    <>
      <PageHeader
        title="Ledger"
        description="Every ballot is a block that carries the fingerprint (hash) of the block before it. Change one and every later link breaks."
        actions={
          <PillSelect
            label="Session"
            value={sessionId}
            onChange={(v) => {
              setParams({ session: v });
              setShown(PAGE);
            }}
            options={(sessions.length ? sessions : [{ session_id: sessionId, title: sessionId }]).map((s) => ({ value: s.session_id, label: s.title }))}
          />
        }
      />

      {/* Status first */}
      {ledger.error && !l ? (
        <LoadError error={ledger.error} onRetry={ledger.reload} />
      ) : !l ? (
        <Skeleton className="h-28" />
      ) : (
        <Card className={cn('flex flex-wrap items-center gap-5', l.chain_valid ? 'border-success/40' : 'border-alert/50')}>
          <span className={cn('grid h-14 w-14 shrink-0 place-items-center rounded-full', l.chain_valid ? 'bg-success text-bg' : 'bg-alert text-white')}>
            {l.chain_valid ? <ShieldCheck className="h-7 w-7" /> : <ShieldAlert className="h-7 w-7" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xl font-semibold tracking-tight">
              {l.chain_valid ? 'Chain intact' : `Tampering detected at block #${l.first_invalid_index}`}
            </p>
            <p className="text-sm text-ink-muted">
              {title} · {l.blocks.length.toLocaleString()} blocks ({(l.blocks.length - 1).toLocaleString()} ballots + genesis)
              {!l.chain_valid && ` · ${l.blocks.length - (l.first_invalid_index ?? 0)} blocks can no longer be trusted`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={<RefreshCw className={cn('h-4 w-4', ledger.loading && 'animate-spin')} />} onClick={ledger.reload}>
              Re-check
            </Button>
            <Button variant="ghost" icon={<Skull className="h-4 w-4" />} onClick={() => setTamperOpen(true)}>
              Tamper demo
            </Button>
          </div>
        </Card>
      )}

      {/* Blocks, newest first */}
      <Card className="mt-4" padded={false}>
        <div className="grid grid-cols-[4.5rem_1fr_auto] gap-3 border-b border-line px-5 py-3 text-xs font-medium text-ink-muted sm:grid-cols-[4.5rem_10rem_1fr_1fr_auto]">
          <span>Block</span>
          <span className="hidden sm:block">Recorded</span>
          <span className="hidden sm:block">Previous hash</span>
          <span>Hash</span>
          <span className="sr-only">Valid</span>
        </div>
        {!l ? (
          <div className="space-y-2 p-5">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : (
          <ol>
            {blocks.slice(0, shown).map((b) => (
              <li
                key={b.index}
                className={cn(
                  'grid grid-cols-[4.5rem_1fr_auto] items-center gap-3 border-b border-line/60 px-5 py-2.5 font-mono text-[13px] last:border-0 sm:grid-cols-[4.5rem_10rem_1fr_1fr_auto]',
                  !b.valid && 'bg-alert-soft',
                )}
              >
                <span className="font-sans font-medium">#{b.index}</span>
                <span className="hidden font-sans text-xs text-ink-muted sm:block">{b.index === 0 ? 'genesis' : formatDateTime(b.timestamp)}</span>
                <span className="hidden truncate text-ink-faint sm:block">{shortHash(b.prev_hash, 8, 4)}</span>
                <span className={cn('truncate', b.valid ? 'text-ink' : 'text-alert')}>{shortHash(b.hash, 8, 4)}</span>
                {b.valid ? <CheckCircle2 className="h-4 w-4 text-success" aria-label="valid" /> : <XCircle className="h-4 w-4 text-alert" aria-label="invalid" />}
              </li>
            ))}
          </ol>
        )}
        {l && shown < blocks.length && (
          <div className="border-t border-line p-4 text-center">
            <Button variant="ghost" size="sm" onClick={() => setShown((n) => n + PAGE * 2)}>
              Show older blocks ({blocks.length - shown} more)
            </Button>
          </div>
        )}
      </Card>

      <Modal
        open={tamperOpen}
        onClose={() => setTamperOpen(false)}
        title="Run the tamper demo?"
        description={`This simulates an attacker editing the stored ballot in block #${target} of ${title} without updating the hashes. The ledger check will flag that block and every block after it. Use “Reset demo data” on /dev/data to undo.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setTamperOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busy === 'tamper'}
              onClick={async () => {
                if (await run('tamper', `Block #${target} altered`, () => admin.tamperBlock(sessionId, target))) setTamperOpen(false);
              }}
            >
              Alter block #{target}
            </Button>
          </>
        }
      />
    </>
  );
}
