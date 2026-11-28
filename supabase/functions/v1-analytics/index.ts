import { adminClient, requireUser } from '../_shared/auth.ts';
import { safeErrorMessage } from '../_shared/errors.ts';
import { json, preflight } from '../_shared/cors.ts';
import { requireProtocolDeployment } from '../_shared/deployment.ts';
import { MissingCapabilityError, operationalMembership } from '../_shared/operations.ts';
import { analyticsPeriod, analyticsQueries, rowsOf } from '../_shared/analyticsQueries.ts';

/**
 * Admin Analytics page: website traffic from PostHog plus account and claim
 * counts from the database, for the last 7, 30 or 90 days.
 *
 * PostHog is read with a personal API key (scope Query: Read) held only as an
 * Edge secret, so it never reaches the browser:
 *   POSTHOG_PERSONAL_API_KEY, POSTHOG_PROJECT_ID, POSTHOG_API_HOST (EU default).
 * Without them the database half still answers and `posthog.configured` is false.
 */

type Admin = ReturnType<typeof adminClient>;

async function hogql(query: string): Promise<Record<string, unknown>[]> {
  const host = (Deno.env.get('POSTHOG_API_HOST')?.trim() || 'https://eu.posthog.com').replace(
    /\/$/,
    '',
  );
  const project = Deno.env.get('POSTHOG_PROJECT_ID')?.trim();
  const response = await fetch(`${host}/api/projects/${project}/query/`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${Deno.env.get('POSTHOG_PERSONAL_API_KEY')?.trim()}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query } }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `PostHog answered ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`,
    );
  }
  return rowsOf((await response.json()) as { columns?: unknown; results?: unknown });
}

async function count(
  build: (admin: Admin) => PromiseLike<{ count: number | null; error: unknown }>,
  admin: Admin,
): Promise<number | null> {
  const { count: value, error } = await build(admin);
  return error ? null : (value ?? 0);
}

Deno.serve(async (request) => {
  const early = preflight(request);
  if (early) return early;
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const admin = adminClient();
    const deployment = await requireProtocolDeployment(admin, request);
    const user = await requireUser(request);
    await operationalMembership(admin, user.id, 'admin.read');
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const days = analyticsPeriod(body.days);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();

    const head = { count: 'exact' as const, head: true };
    const [accounts, newAccounts, verifiedWallets, claims, newClaims, submissions] =
      await Promise.all([
        count((db) => db.from('profiles').select('id', head), admin),
        count((db) => db.from('profiles').select('id', head).gte('created_at', since), admin),
        count(
          (db) =>
            db
              .from('wallet_links')
              .select('profile_id', head)
              .eq('is_primary', true)
              .not('verified_at', 'is', null),
          admin,
        ),
        count(
          (db) => db.from('promo_claims').select('id', head).eq('deployment_id', deployment.id),
          admin,
        ),
        count(
          (db) =>
            db
              .from('promo_claims')
              .select('id', head)
              .eq('deployment_id', deployment.id)
              .gte('created_at', since),
          admin,
        ),
        count(
          (db) =>
            db
              .from('seller_submissions')
              .select('id', head)
              .eq('deployment_id', deployment.id)
              .gte('created_at', since),
          admin,
        ),
      ]);
    const database = { accounts, newAccounts, verifiedWallets, claims, newClaims, submissions };

    const configured = Boolean(
      Deno.env.get('POSTHOG_PERSONAL_API_KEY')?.trim() &&
      Deno.env.get('POSTHOG_PROJECT_ID')?.trim(),
    );
    if (!configured) return json({ days, database, posthog: { configured: false } });

    const queries = analyticsQueries(days);
    const names = Object.keys(queries);
    const settled = await Promise.allSettled(names.map((name) => hogql(queries[name])));
    const posthog: Record<string, unknown> = { configured: true };
    const errors: string[] = [];
    settled.forEach((outcome, index) => {
      if (outcome.status === 'fulfilled') posthog[names[index]] = outcome.value;
      else errors.push(`${names[index]}: ${safeErrorMessage(outcome.reason, 'query failed')}`);
    });
    if (errors.length > 0) posthog.errors = errors;

    return json({ days, database, posthog });
  } catch (error) {
    if (error instanceof MissingCapabilityError) return json({ error: 'Not found' }, 404);
    const message = safeErrorMessage(error, 'Analytics could not be loaded');
    return json({ error: message }, /session|authorization/i.test(message) ? 401 : 400);
  }
});
