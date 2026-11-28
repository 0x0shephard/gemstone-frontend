import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { OperationsAccessGate } from '@/components/operations/OperationsAccessGate';
import { Card } from '@/components/ui/Card';
import { ErrorState, Skeleton } from '@/components/ui/States';
import { Tabs } from '@/components/ui/Tabs';
import {
  loadAnalytics,
  type AnalyticsDays,
  type AnalyticsView,
} from '@/services/offchain/analytics';

/**
 * Website traffic (PostHog) and account and claim counts (database) for admins.
 *
 * PostHog only sees visitors who accepted the analytics banner, so its numbers
 * are a lower bound; the database figures are complete.
 */
export default function AnalyticsPage() {
  return (
    <OperationsAccessGate capability="admin.read">
      <Analytics />
    </OperationsAccessGate>
  );
}

const PERIODS: Array<{ key: `${AnalyticsDays}`; label: string }> = [
  { key: '7', label: 'Last 7 days' },
  { key: '30', label: 'Last 30 days' },
  { key: '90', label: 'Last 90 days' },
];

const STEP_LABELS: Record<string, string> = {
  claim_viewed: 'Opened the claim page',
  claim_email_verified: 'Verified their email',
  claim_wallet_verified: 'Verified a wallet',
  claim_completed: 'Claimed a stone',
};

const number = (value: unknown) =>
  typeof value === 'number' ? value.toLocaleString() : value == null ? '—' : String(value);

function Analytics() {
  const [period, setPeriod] = useState<`${AnalyticsDays}`>('30');
  const query = useQuery({
    queryKey: ['operations', 'analytics', period],
    queryFn: () => loadAnalytics(Number(period) as AnalyticsDays),
    staleTime: 5 * 60_000,
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-[24px] font-medium tracking-[-0.03em] text-ink">
            Analytics
          </h2>
          <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
            Website traffic comes from PostHog and counts only visitors who accepted the analytics
            banner, so treat it as a minimum. Accounts, wallets and claims come from our database
            and are complete.
          </p>
        </div>
        <Tabs value={period} onChange={setPeriod} tabs={PERIODS} />
      </header>

      {query.isLoading ? (
        <Skeleton className="h-[520px]" />
      ) : query.isError || !query.data ? (
        <ErrorState
          message={
            query.error instanceof Error ? query.error.message : 'Analytics could not be loaded.'
          }
        />
      ) : (
        <Report view={query.data} />
      )}
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: unknown; hint?: string }) {
  return (
    <Card className="p-4">
      <div className="text-[11px] uppercase tracking-[0.12em] text-ink-dim">{label}</div>
      <div className="mt-1.5 font-display text-[26px] font-medium text-ink">{number(value)}</div>
      {hint && <div className="mt-0.5 text-[11.5px] text-ink-muted">{hint}</div>}
    </Card>
  );
}

function Report({ view }: { view: AnalyticsView }) {
  const { database: db, posthog } = view;
  const totals = posthog.totals?.[0];

  return (
    <div className="space-y-6">
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Visitors" value={totals?.visitors} hint="accepted the banner" />
        <Tile label="Page views" value={totals?.pageviews} />
        <Tile
          label="New accounts"
          value={db.newAccounts}
          hint={`${number(db.accounts)} in total`}
        />
        <Tile label="Promo claims" value={db.newClaims} hint={`${number(db.claims)} in total`} />
        <Tile label="Sessions" value={totals?.sessions} />
        <Tile label="Verified wallets" value={db.verifiedWallets} hint="all time" />
        <Tile label="Seller submissions" value={db.submissions} />
      </section>

      {!posthog.configured ? (
        <Card className="p-5 text-[13px] text-ink-muted">
          PostHog is not connected yet. Set the Edge secrets POSTHOG_PERSONAL_API_KEY and
          POSTHOG_PROJECT_ID to show website traffic here.
        </Card>
      ) : (
        <>
          {posthog.errors && posthog.errors.length > 0 && (
            <p role="alert" className="text-[12px] text-amber">
              Some figures could not be loaded: {posthog.errors.join('; ')}
            </p>
          )}
          <DailyChart rows={posthog.daily ?? []} />
          <div className="grid gap-5 lg:grid-cols-2">
            <Funnel rows={posthog.funnel ?? []} />
            <Table
              title="Where visitors came from"
              hint="Ad tag (utm_source) if present, otherwise the referring site"
              rows={(posthog.sources ?? []).map((row) => [row.source ?? 'Unknown', row.visitors])}
              heading={['Source', 'Visitors']}
            />
            <Table
              title="Top pages"
              rows={(posthog.pages ?? []).map((row) => [row.path ?? '—', row.pageviews])}
              heading={['Page', 'Views']}
            />
            <Table
              title="Countries"
              rows={(posthog.countries ?? []).map((row) => [
                row.country ?? 'Unknown',
                row.visitors,
              ])}
              heading={['Country', 'Visitors']}
            />
          </div>
        </>
      )}
    </div>
  );
}

function DailyChart({
  rows,
}: {
  rows: Array<{ day: string; pageviews: number; visitors: number }>;
}) {
  const max = Math.max(1, ...rows.map((row) => row.visitors));
  return (
    <Card className="p-5">
      <h3 className="text-[14px] font-semibold text-ink">Visitors per day</h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-[12.5px] text-ink-muted">No visits recorded in this period yet.</p>
      ) : (
        <div className="mt-4 flex h-40 items-end gap-1" role="img" aria-label="Visitors per day">
          {rows.map((row) => (
            <div
              key={row.day}
              className="group relative flex-1 rounded-t-[2px] bg-emerald/70 hover:bg-emerald"
              style={{ height: `${Math.max(3, (row.visitors / max) * 100)}%` }}
              title={`${row.day}: ${row.visitors} visitors, ${row.pageviews} page views`}
            />
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <div className="mt-1.5 flex justify-between text-[10.5px] text-ink-dim">
          <span>{rows[0].day}</span>
          <span>{rows[rows.length - 1].day}</span>
        </div>
      )}
    </Card>
  );
}

function Funnel({ rows }: { rows: Array<{ event: string; people: number }> }) {
  const counts = Object.fromEntries(rows.map((row) => [row.event, row.people]));
  const top = Math.max(1, counts.claim_viewed ?? 0);
  return (
    <Card className="p-5">
      <h3 className="text-[14px] font-semibold text-ink">FIRST100 claim funnel</h3>
      <p className="mt-0.5 text-[11.5px] text-ink-muted">People reaching each step (promo codes)</p>
      <div className="mt-4 space-y-3">
        {Object.entries(STEP_LABELS).map(([event, label]) => {
          const people = counts[event] ?? 0;
          return (
            <div key={event}>
              <div className="flex justify-between text-[12.5px]">
                <span className="text-ink-soft">{label}</span>
                <span className="font-mono text-ink">{people}</span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-line/[0.08]">
                <div
                  className="h-2 rounded-full bg-atelier"
                  style={{ width: `${Math.min(100, (people / top) * 100)}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function Table({
  title,
  hint,
  heading,
  rows,
}: {
  title: string;
  hint?: string;
  heading: [string, string];
  rows: Array<[string, number]>;
}) {
  return (
    <Card className="p-5">
      <h3 className="text-[14px] font-semibold text-ink">{title}</h3>
      {hint && <p className="mt-0.5 text-[11.5px] text-ink-muted">{hint}</p>}
      {rows.length === 0 ? (
        <p className="mt-3 text-[12.5px] text-ink-muted">Nothing recorded in this period yet.</p>
      ) : (
        <table className="mt-3 w-full text-left text-[12.5px]">
          <thead className="text-ink-dim">
            <tr>
              <th className="py-1 font-medium">{heading[0]}</th>
              <th className="py-1 text-right font-medium">{heading[1]}</th>
            </tr>
          </thead>
          <tbody className="text-ink-soft">
            {rows.map(([label, value]) => (
              <tr key={label} className="border-t border-line/[0.06]">
                <td className="max-w-0 truncate py-1.5 pr-3">{label}</td>
                <td className="py-1.5 text-right font-mono">{number(value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
