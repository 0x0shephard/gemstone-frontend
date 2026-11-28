/**
 * HogQL for the admin Analytics page, kept free of `npm:` imports so vitest
 * can check it.
 *
 * Every query covers the last `days` days and leaves out test traffic tagged
 * `utm_source=claude_check`. `days` is validated to a short allowlist before it
 * is interpolated, so no caller-supplied text ever reaches the query.
 */

export const ANALYTICS_PERIODS = [7, 30, 90] as const;
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number];

export function analyticsPeriod(raw: unknown): AnalyticsPeriod {
  const value = Number(raw);
  return (ANALYTICS_PERIODS as readonly number[]).includes(value) ? (value as AnalyticsPeriod) : 30;
}

export const CLAIM_STEPS = [
  'claim_viewed',
  'claim_email_verified',
  'claim_wallet_verified',
  'claim_completed',
] as const;

function scope(days: AnalyticsPeriod): string {
  return `timestamp >= now() - INTERVAL ${days} DAY AND ifNull(properties.landing_utm_source, '') != 'claude_check'`;
}

/** Where a visitor came from: their ad tag if they had one, else the referring site. */
const SOURCE = `multiIf(
  ifNull(properties.landing_utm_source, '') != '', properties.landing_utm_source,
  ifNull(properties.$referring_domain, '') IN ('', '$direct'), 'Direct',
  properties.$referring_domain
)`;

export function analyticsQueries(days: AnalyticsPeriod): Record<string, string> {
  const where = scope(days);
  return {
    totals: `SELECT
        count() AS pageviews,
        count(DISTINCT person_id) AS visitors,
        count(DISTINCT properties.$session_id) AS sessions
      FROM events WHERE event = '$pageview' AND ${where}`,
    daily: `SELECT toDate(timestamp) AS day, count() AS pageviews, count(DISTINCT person_id) AS visitors
      FROM events WHERE event = '$pageview' AND ${where}
      GROUP BY day ORDER BY day`,
    pages: `SELECT properties.$pathname AS path, count() AS pageviews, count(DISTINCT person_id) AS visitors
      FROM events WHERE event = '$pageview' AND ${where}
      GROUP BY path ORDER BY pageviews DESC LIMIT 10`,
    sources: `SELECT ${SOURCE} AS source, count(DISTINCT person_id) AS visitors
      FROM events WHERE event = '$pageview' AND ${where}
      GROUP BY source ORDER BY visitors DESC LIMIT 10`,
    countries: `SELECT ifNull(properties.$geoip_country_name, 'Unknown') AS country, count(DISTINCT person_id) AS visitors
      FROM events WHERE event = '$pageview' AND ${where}
      GROUP BY country ORDER BY visitors DESC LIMIT 10`,
    funnel: `SELECT event, count(DISTINCT person_id) AS people
      FROM events
      WHERE event IN (${CLAIM_STEPS.map((step) => `'${step}'`).join(', ')})
        AND properties.flow = 'promo' AND ${where}
      GROUP BY event`,
  };
}

/** PostHog answers `{ columns, results }`; turn each row into an object. */
export function rowsOf(response: {
  columns?: unknown;
  results?: unknown;
}): Record<string, unknown>[] {
  const columns = Array.isArray(response.columns) ? (response.columns as string[]) : [];
  const results = Array.isArray(response.results) ? (response.results as unknown[][]) : [];
  return results.map((row) =>
    Object.fromEntries(columns.map((column, index) => [column, row[index]])),
  );
}
