import { Link, useParams } from 'react-router-dom';
import { Check, Copy, Download, EyeOff, FileSearch, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, DetailList, EmptyState, PageHeader, Skeleton, buttonClasses } from '../../components/ui';
import { useApi } from '../../hooks/useApi';
import { getReceipt } from '../../services/api';
import { CRYPTO_LABEL, formatDateTime, shortHash } from '../../utils/format';

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard unavailable */
        }
      }}
      className="ml-2 inline-grid h-7 w-7 place-items-center rounded-full bg-surface-2 align-middle text-ink-muted hover:text-ink"
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      title={copied ? 'Copied' : 'Copy'}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

/** Proof that the vote was recorded — never the choice itself. */
export default function ReceiptPage() {
  const { voteId = '' } = useParams();
  const receipt = useApi(() => getReceipt(voteId), [voteId], { live: false });
  const back = { to: '/sessions', label: 'My sessions' };

  if (receipt.error) {
    return (
      <>
        <PageHeader title="Receipt" back={back} />
        <EmptyState icon={<FileSearch />} title="Receipt not found" description="This receipt doesn’t exist or belongs to someone else." />
      </>
    );
  }

  const r = receipt.data;

  function download() {
    if (!r) return;
    const blob = new Blob([JSON.stringify({ receipt_id: r.receipt_id, session_id: r.session_id, timestamp: r.timestamp, block_index: r.block_index, block_hash: r.block_hash, crypto_mode: r.crypto_mode }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `quantumvote-receipt-${r.receipt_id.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader back={back} title="Your vote receipt" description={r ? r.session_title : ' '} />

      <Card padded={false} className="overflow-hidden">
        <div className="flex items-center gap-4 border-b border-line bg-success/10 p-6">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-success text-bg">
            <ShieldCheck className="h-6 w-6" />
          </span>
          {r ? (
            <div>
              <p className="text-lg font-semibold">Vote recorded</p>
              <p className="text-sm text-ink-muted">{formatDateTime(r.timestamp, { year: true })}</p>
            </div>
          ) : (
            <div className="space-y-2">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-4 w-48" />
            </div>
          )}
          {r && (
            <Badge tone="outline" className="ml-auto hidden sm:inline-flex">
              Block #{r.block_index}
            </Badge>
          )}
        </div>
        <div className="px-6 py-2">
          {r ? (
            <DetailList
              items={[
                { label: 'Receipt ID', value: <>{r.receipt_id}<CopyButton value={r.receipt_id} label="receipt ID" /></>, mono: true },
                { label: 'Session', value: r.session_title },
                { label: 'Ledger block', value: `#${r.block_index}` },
                { label: 'Block hash', value: <>{shortHash(r.block_hash, 14, 8)}<CopyButton value={r.block_hash} label="block hash" /></>, mono: true },
                { label: 'Protection', value: CRYPTO_LABEL[r.crypto_mode].short },
              ]}
            />
          ) : (
            <div className="space-y-3 py-4">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-5" />
              ))}
            </div>
          )}
        </div>
      </Card>

      <p className="mt-4 flex items-start gap-2 text-sm text-ink-muted">
        <EyeOff className="mt-0.5 h-4 w-4 shrink-0" />
        This receipt proves your encrypted ballot is on the ledger. It doesn’t contain your choice, so it’s safe to keep or share.
      </p>

      <div className="mt-8 flex flex-wrap gap-2">
        {r && (
          <Link to={`/verify?receipt=${r.receipt_id}`} className={buttonClasses()}>
            <ShieldCheck className="h-4 w-4" /> Verify on the ledger
          </Link>
        )}
        <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={download} disabled={!r}>
          Download
        </Button>
        <Link to="/sessions" className={buttonClasses({ variant: 'ghost' })}>
          Back to my sessions
        </Link>
      </div>
    </div>
  );
}
