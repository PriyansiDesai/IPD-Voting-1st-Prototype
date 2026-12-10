import { Card, CardHeader, LoadError, PageHeader, Skeleton, Table, type Column } from '../../components/ui';
import { LineArea, RingScore } from '../../components/charts';
import { KpiCard } from '../../components/admin/KpiCard';
import { useApi } from '../../hooks/useApi';
import { admin } from '../../services/api';
import type { Bb84Run } from '../../types/api';
import { formatDateTime, percent } from '../../utils/format';

const ABORT_COLUMNS: Column<Bb84Run>[] = [
  { key: 'ts', header: 'When', render: (r) => formatDateTime(r.ts, { year: true }) },
  { key: 's', header: 'Session', render: (r) => r.session_id },
  { key: 'q', header: 'Error rate', align: 'right', render: (r) => <span className="text-alert">{percent(r.qber, 1)}</span> },
];

/** Is the quantum key exchange healthy? Health first, trend second, incidents last. */
export default function SecurityPage() {
  const data = useApi(() => admin.getBb84Runs(120), []);
  const d = data.data;
  const st = d?.stats;
  const headroom = st ? Math.max(0, 1 - st.avg_qber / st.qber_threshold) : 0;
  const aborts = d ? [...d.runs].filter((r) => !r.secure).reverse() : [];

  if (data.error && !d) {
    return (
      <>
        <PageHeader title="Key exchange" />
        <LoadError error={data.error} onRetry={data.reload} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Key exchange"
        description="Health of the simulated BB84 quantum key exchange. An error rate above 11% means the exchange may have been intercepted, so it is aborted and the voter retries."
      />

      {/* Row 1 — the numbers */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <KpiCard label="Secure exchanges" value={st ? (st.secure_rate * 100).toFixed(1) : undefined} unit="%" hint="Key established, ballot encrypted" />
        <KpiCard label="Key exchanges" value={st?.runs.toLocaleString()} hint="All sessions" />
        <KpiCard label="Aborted" value={st?.aborted_runs.toLocaleString()} hint="Possible interception" />
        <KpiCard label="Average error rate" value={st ? (st.avg_qber * 100).toFixed(2) : undefined} unit="%" hint="Secure exchanges · limit 11%" />
      </div>

      {/* Row 2 — health and trend */}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Health" />
          {st ? (
            <RingScore
              score={(st.secure_rate * 100).toFixed(0)}
              ariaLabel={`${percent(st.secure_rate, 1)} of key exchanges secure`}
              rings={[
                { label: 'Secure exchanges', value: st.secure_rate * 100, tone: 'accent' },
                { label: 'Error-rate headroom', value: headroom * 100, tone: 'white' },
              ]}
            />
          ) : (
            <Skeleton className="h-44" />
          )}
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Error rate per exchange" subtitle="Last 120 exchanges · spikes above 11% were aborted" />
          {d ? (
            <LineArea
              data={d.runs.map((r) => ({ label: formatDateTime(r.ts).replace(' UTC', ''), value: Math.round(r.qber * 1000) / 10 }))}
              formatValue={(v) => `${v}%`}
              height={170}
              maxTicks={4}
              ariaLabel="Error rate per key exchange"
            />
          ) : (
            <Skeleton className="h-44" />
          )}
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Aborted exchanges" subtitle="No ballot was encrypted or stored for these" />
        {d ? <Table caption="Aborted key exchanges" columns={ABORT_COLUMNS} rows={aborts.slice(0, 10)} rowKey={(r) => r.ts + r.session_id} empty="No aborted exchanges in this window." /> : <Skeleton className="h-32" />}
      </Card>
    </>
  );
}
