import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Link2, SearchX, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button, Card, DetailList, PageHeader } from '../../components/ui';
import { verifyReceipt } from '../../services/api';
import type { ReceiptVerification } from '../../types/api';
import { formatDateTime, shortHash } from '../../utils/format';

/** Check a receipt against the ledger: is the vote there, and is the chain intact? */
export default function VerifyPage() {
  const [params, setParams] = useSearchParams();
  const initial = params.get('receipt') ?? '';
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReceiptVerification | null>(null);

  async function run(id: string) {
    if (!id.trim()) return;
    setBusy(true);
    setResult(null);
    try {
      setResult(await verifyReceipt(id));
      setParams({ receipt: id.trim() }, { replace: true });
    } finally {
      setBusy(false);
    }
  }

  // Coming from a receipt: verify straight away.
  useEffect(() => {
    if (initial) run(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    run(value);
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Verify a vote"
        description="Paste a receipt ID to check that the vote is recorded on the ledger and that nothing on the chain has been altered."
      />

      <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Receipt ID</span>
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="e.g. 3f2c9a1e-…"
            className="h-12 w-full rounded-full border border-line bg-surface px-5 font-mono text-sm placeholder:font-sans placeholder:text-ink-faint focus-visible:ring-2 focus-visible:ring-accent"
          />
        </label>
        <Button type="submit" size="lg" loading={busy} disabled={!value.trim()}>
          Verify
        </Button>
      </form>

      <div aria-live="polite" className="mt-6">
        {result && !result.found && (
          <Card className="flex items-start gap-4">
            <SearchX className="h-7 w-7 shrink-0 text-ink-muted" />
            <div>
              <p className="font-medium">No vote found for this receipt</p>
              <p className="mt-1 text-sm text-ink-muted">Check the ID for typos. Receipt IDs look like 8-4-4-4-12 characters.</p>
            </div>
          </Card>
        )}

        {result?.found && (
          <Card padded={false} className={result.chain_valid ? 'border-success/40' : 'border-alert/50'}>
            <div className="flex items-start gap-4 p-6">
              {result.chain_valid ? <ShieldCheck className="h-8 w-8 shrink-0 text-success" /> : <ShieldAlert className="h-8 w-8 shrink-0 text-alert" />}
              <div>
                <p className="text-lg font-semibold">{result.chain_valid ? 'Vote verified' : 'Vote found, but the ledger has been altered'}</p>
                <p className="mt-1 text-sm text-ink-muted">
                  {result.chain_valid
                    ? `Recorded in block #${result.block_index} of ${result.session_title}. Every block’s hash checks out, so the record hasn’t been changed.`
                    : 'At least one block in this session’s ledger no longer matches its hash. The election office has been alerted.'}
                </p>
              </div>
            </div>
            <div className="border-t border-line px-6 py-2">
              <DetailList
                items={[
                  { label: 'Session', value: result.session_title },
                  { label: 'Recorded', value: result.timestamp ? formatDateTime(result.timestamp, { year: true }) : '—' },
                  { label: 'Block', value: `#${result.block_index}` },
                  { label: 'Block hash', value: result.block_hash ? shortHash(result.block_hash, 14, 8) : '—', mono: true },
                ]}
              />
            </div>
          </Card>
        )}
      </div>

      <Card striped className="mt-10">
        <div className="flex items-start gap-4">
          <Link2 className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
          <div className="text-sm text-ink-muted">
            <p className="font-medium text-ink">How verification works</p>
            <p className="mt-1">
              Each block stores an encrypted ballot and the fingerprint (hash) of the block before it. Changing any past ballot changes its fingerprint and
              breaks every link after it, so tampering is visible. Verification never decrypts or shows anyone’s choice.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}
