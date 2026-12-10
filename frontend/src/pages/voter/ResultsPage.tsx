import { Link, useParams } from 'react-router-dom';
import { Crown, FileSearch, Hourglass, Vote } from 'lucide-react';
import { Badge, Card, CardHeader, EmptyState, PageHeader, Skeleton, StatNumber, buttonClasses } from '../../components/ui';
import { Gauge, LineArea, StripedBarChart } from '../../components/charts';
import { useApi } from '../../hooks/useApi';
import { getResults } from '../../services/api';
import { isApiError } from '../../services/errors';
import { percent } from '../../utils/format';

/** Final results of a closed session (decision F4: voters only see them after closing). */
export default function ResultsPage() {
  const { sessionId = '' } = useParams();
  const results = useApi(() => getResults(sessionId), [sessionId]);
  const back = { to: '/sessions', label: 'My sessions' };

  if (results.error) {
    const notYet = isApiError(results.error) && results.error.code === 'results_not_available';
    return (
      <>
        <PageHeader title="Results" back={back} />
        <EmptyState
          icon={notYet ? <Hourglass /> : <FileSearch />}
          title={notYet ? 'Results aren’t available yet' : 'Session not found'}
          description={notYet ? 'Results are published when voting closes, so they can’t influence anyone still voting.' : 'This session doesn’t exist or isn’t one of yours.'}
          action={
            notYet && (
              <Link to={`/sessions/${sessionId}`} className={buttonClasses({ variant: 'secondary' })}>
                <Vote className="h-4 w-4" /> Go to the ballot
              </Link>
            )
          }
        />
      </>
    );
  }

  const r = results.data;
  if (!r) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-10 w-80 max-w-full" />
        <div className="grid gap-4 pt-4 lg:grid-cols-3">
          <Skeleton className="h-64 lg:col-span-2" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  const winners = r.tally.filter((t) => r.winner_ids.includes(t.choice.id));
  const tie = winners.length > 1;
  const many = r.tally.length > 5;

  return (
    <>
      <PageHeader back={back} eyebrow={<Badge tone="neutral" dot>Final results</Badge>} title={r.title} description={`${r.total_ballots.toLocaleString()} ballots counted`} />

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Row 1 — the answer: who/what won, and how many took part */}
        <Card className="flex flex-col justify-between lg:col-span-2">
          <CardHeader title={tie ? 'Result: tie' : 'Result'} />
          {winners.length > 0 ? (
            <div className="flex items-center gap-5">
              <span className="grid h-16 w-16 shrink-0 place-items-center rounded-full bg-accent text-accent-ink">
                <Crown className="h-7 w-7" />
              </span>
              <div>
                <p className="text-3xl font-semibold tracking-tight">{winners.map((w) => w.choice.label).join(' & ')}</p>
                <p className="mt-1 text-ink-muted">
                  {winners[0].votes.toLocaleString()} votes · {percent(winners[0].share, 1)} of ballots
                  {r.tally[winners.length] && ` · ${(winners[0].votes - r.tally[winners.length].votes).toLocaleString()} ahead of ${r.tally[winners.length].choice.label}`}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-ink-muted">No ballots were cast.</p>
          )}
        </Card>

        <Card>
          <CardHeader title="Turnout" />
          <div className="flex items-center justify-between gap-4">
            <div>
              <StatNumber value={(r.turnout * 100).toFixed(0)} unit="%" />
              <p className="mt-1 text-sm text-ink-muted">
                {r.total_ballots.toLocaleString()} of {r.eligible_voters.toLocaleString()}
              </p>
            </div>
            <Gauge value={r.turnout * 100} ariaLabel={`Turnout ${percent(r.turnout)}`} className="w-36 shrink-0" />
          </div>
        </Card>

        {/* Row 2 — the full count */}
        <Card className="lg:col-span-3">
          <CardHeader title={`All ${many ? 'candidates' : 'options'}`} subtitle="Sorted by votes" />
          <StripedBarChart
            data={r.tally.map((t, i) => ({ label: t.choice.label, value: t.votes, tone: i < winners.length ? 'accent' : 'white' }))}
            orientation={many ? 'horizontal' : 'vertical'}
            height={200}
            ariaLabel={`Votes per ${many ? 'candidate' : 'option'}`}
            className={many ? 'lg:columns-2 lg:gap-10 [&_ul]:block [&_li]:mb-2.5 [&_li]:break-inside-avoid' : undefined}
          />
        </Card>

        {/* Row 3 — when people voted */}
        <Card className="lg:col-span-3">
          <CardHeader title="When people voted" subtitle="Votes per hour (UTC)" />
          <LineArea data={r.votes_over_time} ariaLabel="Votes per hour" height={180} maxTicks={8} />
        </Card>
      </div>
    </>
  );
}
