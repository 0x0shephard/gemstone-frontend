import { invokeEdgeFunction } from './invoke';

export type AnalyticsDays = 7 | 30 | 90;

type Row<T> = T[];

export interface AnalyticsView {
  days: AnalyticsDays;
  database: {
    accounts: number | null;
    newAccounts: number | null;
    verifiedWallets: number | null;
    claims: number | null;
    newClaims: number | null;
    submissions: number | null;
  };
  posthog: {
    configured: boolean;
    totals?: Row<{ pageviews: number; visitors: number; sessions: number }>;
    daily?: Row<{ day: string; pageviews: number; visitors: number }>;
    pages?: Row<{ path: string | null; pageviews: number; visitors: number }>;
    sources?: Row<{ source: string | null; visitors: number }>;
    countries?: Row<{ country: string | null; visitors: number }>;
    funnel?: Row<{ event: string; people: number }>;
    errors?: string[];
  };
}

export function loadAnalytics(days: AnalyticsDays): Promise<AnalyticsView> {
  return invokeEdgeFunction<AnalyticsView>('v1-analytics', { days }, 60_000);
}
