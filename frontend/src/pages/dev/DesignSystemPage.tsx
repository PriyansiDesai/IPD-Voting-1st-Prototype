import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowUpRight, BarChart3, CheckCircle2, Download, ShieldAlert, Vote } from 'lucide-react';
import Logo from '../../components/brand/Logo';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  DeltaChip,
  IconButton,
  Modal,
  PillSelect,
  Skeleton,
  StatNumber,
  Table,
  Tabs,
  useToast,
  type Column,
} from '../../components/ui';
import { Gauge, Heatmap, LineArea, RingScore, Sparkline, StripedBarChart, type HeatCell, type LinePoint } from '../../components/charts';

/* ── Sample data (static; the real app gets data from services/api.ts) ───────────────────── */

const TALLY = [
  { label: 'Aarav Sharma', value: 72 },
  { label: 'Diya Patel', value: 58 },
  { label: 'Rohan Verma', value: 31 },
  { label: 'Priya Singh', value: 19 },
];

const MANY = [
  'Aarav Sharma', 'Diya Patel', 'Rohan Verma', 'Priya Singh', 'Kabir Mehta', 'Ananya Rao', 'Vihaan Gupta', 'Ishita Sen',
].map((label, i) => ({ label, value: [96, 81, 64, 52, 37, 29, 18, 9][i], tone: i === 0 ? ('accent' as const) : ('white' as const) }));

// Votes per hour across the 12-hour SESS-004 window (01:00–13:00 UTC).
const HOURLY: LinePoint[] = [4, 7, 6, 11, 18, 26, 31, 24, 15, 12, 14, 9, 3].map((v, i) => ({
  label: `${String(1 + i).padStart(2, '0')}:00`,
  value: v,
}));
const CUMULATIVE: LinePoint[] = HOURLY.reduce<LinePoint[]>((acc, p) => {
  acc.push({ label: p.label, value: (acc[acc.length - 1]?.value ?? 0) + p.value });
  return acc;
}, []);

// October 2026: votes per day across all sessions.
const DAYS: HeatCell[] = Array.from({ length: 35 }, (_, i) => {
  const day = i - 2; // month starts on a Thursday → 3 leading blanks (i = 0..2)
  if (day < 1 || day > 31) return { key: `pad-${i}`, label: '', value: 0, muted: true, title: 'Outside October' };
  const v = [0, 180, 0, 0, 0, 0, 0, 96, 54, 0, 0, 0, 0, 0, 61, 39, 0, 0, 0, 0, 0, 120, 88, 0, 0, 0, 0, 0, 73, 41, 12][day - 1];
  return { key: `d${day}`, label: String(day), value: v, current: day === 1, title: `Oct ${day}: ${v} votes` };
});

type SessionRow = { id: string; title: string; type: string; status: 'ACTIVE' | 'UPCOMING' | 'COMPLETED'; turnout: number; trend: number[] };
const SESSIONS: SessionRow[] = [
  { id: 'SESS-004', title: 'Department Head Election', type: 'Candidate election', status: 'ACTIVE', turnout: 45, trend: [2, 5, 9, 16, 27, 38, 45] },
  { id: 'SESS-003', title: 'Hybrid Work Policy', type: 'Yes / No', status: 'COMPLETED', turnout: 86, trend: [10, 31, 52, 70, 79, 84, 86] },
  { id: 'SESS-002', title: 'Project Alpha Approval', type: 'Yes / No', status: 'COMPLETED', turnout: 78, trend: [8, 22, 41, 60, 71, 76, 78] },
  { id: 'SESS-005', title: 'Research Grant Funding', type: 'Single choice', status: 'UPCOMING', turnout: 0, trend: [0, 0] },
];

const STATUS_BADGE: Record<SessionRow['status'], ReactNode> = {
  ACTIVE: <Badge tone="accent" dot="pulse">Active</Badge>,
  UPCOMING: <Badge tone="info" dot>Upcoming</Badge>,
  COMPLETED: <Badge tone="neutral" dot>Completed</Badge>,
};

const COLUMNS: Column<SessionRow>[] = [
  {
    key: 'title',
    header: 'Session',
    render: (r) => (
      <div>
        <p className="font-medium">{r.title}</p>
        <p className="text-xs text-ink-faint">{r.id}</p>
      </div>
    ),
  },
  { key: 'type', header: 'Type', render: (r) => <span className="text-ink-muted">{r.type}</span>, hideOnMobile: true },
  { key: 'status', header: 'Status', render: (r) => STATUS_BADGE[r.status] },
  { key: 'trend', header: 'Trend', render: (r) => <Sparkline values={r.trend} tone="accent" />, hideOnMobile: true },
  { key: 'turnout', header: 'Turnout', align: 'right', render: (r) => `${r.turnout}%` },
];

/* ── Page ──────────────────────────────────────────────────────────────────────────────── */

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="mt-14 first:mt-0">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {description && <p className="mt-1 text-sm text-ink-muted">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Swatch({ name, className, hex }: { name: string; className: string; hex: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className={`h-10 w-10 shrink-0 rounded-xl border border-line ${className}`} />
      <div className="min-w-0">
        <p className="text-sm font-medium">{name}</p>
        <p className="text-xs text-ink-faint">{hex}</p>
      </div>
    </div>
  );
}

export default function DesignSystemPage() {
  const toast = useToast();
  const [barMode, setBarMode] = useState('vertical');
  const [range, setRange] = useState('hourly');
  const [tab, setTab] = useState('active');
  const [modalOpen, setModalOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
          <Logo />
          <Badge tone="outline" className="hidden sm:inline-flex">Design system</Badge>
          <Link to="/login" className="ml-auto inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
            <ArrowLeft className="h-4 w-4" /> Back to app
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <h1 className="text-4xl font-light tracking-tight">
          QuantumVote <span className="text-accent">components</span>
        </h1>
        <p className="mt-2 max-w-2xl text-ink-muted">
          Every building block used by the voter and admin screens, shown with sample data. Phase A1 of the master plan.
        </p>

        {/* ── Dashboard preview ─────────────────────────────────────────── */}
        <Section title="Dashboard preview" description="How the pieces combine — modelled on the inspo screenshots.">
          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <CardHeader
                title="Live tally · Department Head Election"
                action={
                  <div className="flex items-center gap-2">
                    <PillSelect
                      label="Bar layout"
                      value={barMode}
                      onChange={setBarMode}
                      options={[
                        { value: 'vertical', label: 'Top 4' },
                        { value: 'horizontal', label: 'All candidates' },
                      ]}
                    />
                    <IconButton label="Open session" icon={<BarChart3 />} size="sm" />
                  </div>
                }
              />
              {barMode === 'vertical' ? (
                <StripedBarChart data={TALLY} ariaLabel="Votes per candidate, top four" height={200} />
              ) : (
                <StripedBarChart data={MANY} orientation="horizontal" ariaLabel="Votes per candidate" />
              )}
            </Card>

            <Card className="lg:col-span-5">
              <CardHeader title="Turnout" action={<IconButton label="Turnout details" icon={<ArrowUpRight />} size="sm" />} />
              <StatNumber value="45" unit="/100%" delta={<DeltaChip value={4} />} />
              <p className="mt-1 text-sm text-ink-muted">180 of 400 eligible voters</p>
              <Gauge value={45} caption="Polls close at 13:00 UTC" ariaLabel="Turnout 45 percent" className="mx-auto mt-2 max-w-xs" />
            </Card>

            <Card className="lg:col-span-8">
              <CardHeader
                title="Votes over time"
                action={
                  <Tabs
                    label="Chart range"
                    size="sm"
                    value={range}
                    onChange={setRange}
                    items={[
                      { id: 'hourly', label: 'Per hour' },
                      { id: 'total', label: 'Cumulative' },
                    ]}
                  />
                }
              />
              <StatNumber
                size="md"
                value={range === 'hourly' ? '31' : '180'}
                unit={range === 'hourly' ? 'votes at peak (07:00)' : 'votes so far'}
                delta={<DeltaChip value={12.4} />}
              />
              <LineArea
                className="mt-6"
                data={range === 'hourly' ? HOURLY : CUMULATIVE}
                highlight={range === 'hourly' ? { from: 4, to: 7 } : undefined}
                ariaLabel={range === 'hourly' ? 'Votes per hour' : 'Cumulative votes'}
              />
            </Card>

            <Card className="lg:col-span-4">
              <CardHeader title="Key exchange health" subtitle="BB84 runs today" action={<IconButton label="Open BB84 log" icon={<ArrowUpRight />} size="sm" />} />
              <RingScore
                score={98}
                ariaLabel="Key exchange health score 98"
                rings={[
                  { label: 'Secure key exchanges', value: 98, tone: 'accent' },
                  { label: 'Error-rate headroom', value: 81, tone: 'white' },
                  { label: 'Ledger integrity', value: 100, tone: 'success' },
                ]}
              />
            </Card>

            <Card className="lg:col-span-5">
              <CardHeader title="Voting activity" subtitle="October 2026 · all sessions" action={<PillSelect label="Heatmap view" value="days" onChange={() => {}} options={[{ value: 'days', label: 'Heatmap' }]} />} />
              <Heatmap cells={DAYS} columnLabels={['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']} ariaLabel="Votes per day in October 2026" />
            </Card>

            <Card className="lg:col-span-7">
              <CardHeader title="Sessions" action={<Button size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />}>Export</Button>} />
              <Table columns={COLUMNS} rows={SESSIONS} rowKey={(r) => r.id} caption="Voting sessions" onRowClick={(r) => toast({ title: r.title, description: `${r.id} · would open the session page`, tone: 'info' })} />
            </Card>

            <Card className="lg:col-span-12" padded={false}>
              <ul className="grid divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                {SESSIONS.slice(0, 3).map((s) => (
                  <li key={s.id} className="flex items-center gap-3 p-4 sm:p-5">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-2">
                      <Vote className="h-5 w-5 text-accent" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{s.title}</p>
                      <p className="text-xs text-ink-muted tabular">
                        {s.turnout}% turnout <DeltaChip value={s.status === 'ACTIVE' ? 7 : 0.4} className="ml-1 scale-90" />
                      </p>
                    </div>
                    <Sparkline values={s.trend} />
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </Section>

        {/* ── Colours ───────────────────────────────────────────────────── */}
        <Section title="Colour" description="Yellow is the primary accent. Orange is reserved for alerts, errors and BB84 aborts.">
          <Card>
            <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-5">
              <Swatch name="Background" className="bg-bg" hex="#0A0A0A" />
              <Swatch name="Surface" className="bg-surface" hex="#161616" />
              <Swatch name="Surface 2" className="bg-surface-2" hex="#1F1F1F" />
              <Swatch name="Stripes" className="bg-surface-2 bg-stripes" hex="pattern" />
              <Swatch name="Text" className="bg-ink" hex="#F5F5F5" />
              <Swatch name="Accent" className="bg-accent" hex="#FFD02B" />
              <Swatch name="Alert" className="bg-alert" hex="#F2491B" />
              <Swatch name="Success" className="bg-success" hex="#3DDC84" />
              <Swatch name="Info" className="bg-info" hex="#1E6BFF" />
              <Swatch name="Muted text" className="bg-ink-muted" hex="#8A8A8A" />
            </div>
          </Card>
        </Section>

        {/* ── Controls ──────────────────────────────────────────────────── */}
        <Section title="Buttons & controls">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Buttons" />
              <div className="flex flex-wrap items-center gap-3">
                <Button>Cast vote</Button>
                <Button variant="secondary">Review</Button>
                <Button variant="ghost">Cancel</Button>
                <Button variant="danger" icon={<ShieldAlert className="h-4 w-4" />}>Close early</Button>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <Button size="sm">Small</Button>
                <Button size="md">Medium</Button>
                <Button size="lg">Large</Button>
                <Button
                  loading={loading}
                  onClick={() => {
                    setLoading(true);
                    window.setTimeout(() => setLoading(false), 1500);
                  }}
                >
                  {loading ? 'Securing…' : 'Click to load'}
                </Button>
                <Button disabled>Disabled</Button>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <IconButton label="Open" icon={<ArrowUpRight />} />
                <IconButton label="Open (accent)" icon={<ArrowUpRight />} tone="accent" />
                <IconButton label="Chart" icon={<BarChart3 />} size="sm" />
              </div>
            </Card>

            <Card>
              <CardHeader title="Tabs & select" />
              <Tabs
                label="Session filter"
                value={tab}
                onChange={setTab}
                items={[
                  { id: 'active', label: 'Active', count: 1 },
                  { id: 'upcoming', label: 'Upcoming', count: 4 },
                  { id: 'completed', label: 'Completed', count: 3 },
                ]}
              />
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <PillSelect
                  label="Period"
                  value="monthly"
                  onChange={() => {}}
                  options={[
                    { value: 'monthly', label: 'Monthly' },
                    { value: 'weekly', label: 'Weekly' },
                  ]}
                />
                <span className="text-sm text-ink-muted">← native select, styled as a pill</span>
              </div>
            </Card>

            <Card>
              <CardHeader title="Badges" />
              <div className="flex flex-wrap gap-2">
                <Badge tone="accent" dot="pulse">Active</Badge>
                <Badge tone="info" dot>Upcoming</Badge>
                <Badge tone="neutral" dot>Completed</Badge>
                <Badge tone="outline">Draft</Badge>
                <Badge tone="success" icon={<CheckCircle2 />}>Verified</Badge>
                <Badge tone="success" icon={<CheckCircle2 />}>Voted</Badge>
                <Badge tone="alert" icon={<ShieldAlert />}>Key exchange aborted</Badge>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <DeltaChip value={2.35} />
                <DeltaChip value={-0.92} />
                <DeltaChip value={-1.4} invert />
                <span className="text-xs text-ink-faint">← inverted: a falling error rate is good</span>
              </div>
            </Card>

            <Card>
              <CardHeader title="Numbers" />
              <div className="grid gap-6 sm:grid-cols-2">
                <StatNumber label="Votes cast" value="1,284" delta={<DeltaChip value={12.4} />} />
                <StatNumber label="Avg error rate" value="2.1" unit="%" size="md" delta={<DeltaChip value={-0.3} invert />} />
              </div>
            </Card>
          </div>
        </Section>

        {/* ── Feedback ──────────────────────────────────────────────────── */}
        <Section title="Feedback & loading">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Modal & toasts" />
              <div className="flex flex-wrap gap-3">
                <Button onClick={() => setModalOpen(true)}>Open confirm dialog</Button>
                <Button variant="secondary" onClick={() => toast({ title: 'Vote recorded', description: 'Receipt saved to block #213.', tone: 'success' })}>
                  Success toast
                </Button>
                <Button variant="secondary" onClick={() => toast({ title: 'Key exchange aborted', description: 'Error rate 24.8% is above the 11% limit. Your vote was not recorded.', tone: 'alert' })}>
                  Alert toast
                </Button>
              </div>
            </Card>
            <Card>
              <CardHeader title="Skeletons" />
              <div className="flex items-center gap-4">
                <Skeleton className="h-12 w-12 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
              <Skeleton className="mt-4 h-24 w-full" />
            </Card>
          </div>
        </Section>

        <Section title="Empty card">
          <Card striped className="grid place-items-center py-14 text-center">
            <p className="text-ink-muted">Striped cards are used for empty and placeholder states.</p>
          </Card>
        </Section>
      </main>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Confirm your vote"
        description="You're voting for Diya Patel in Department Head Election. Once recorded, a vote can't be changed."
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>
              Go back
            </Button>
            <Button
              onClick={() => {
                setModalOpen(false);
                toast({ title: 'Vote submitted', tone: 'success' });
              }}
            >
              Cast vote
            </Button>
          </>
        }
      />
    </div>
  );
}
