import { describe, expect, it } from 'vitest';
import { analyticsPeriod, analyticsQueries, rowsOf } from './analyticsQueries';

describe('analytics queries', () => {
  it('only accepts the offered periods', () => {
    expect(analyticsPeriod(7)).toBe(7);
    expect(analyticsPeriod('90')).toBe(90);
    expect(analyticsPeriod('1; DROP TABLE events')).toBe(30);
    expect(analyticsPeriod(undefined)).toBe(30);
  });

  it('scopes every query to the period and leaves out test traffic', () => {
    for (const query of Object.values(analyticsQueries(7))) {
      expect(query).toContain('INTERVAL 7 DAY');
      expect(query).toContain("!= 'claude_check'");
    }
  });

  it('counts only promotional claim steps in the funnel', () => {
    const { funnel } = analyticsQueries(30);
    expect(funnel).toContain("properties.flow = 'promo'");
    expect(funnel).toContain("'claim_completed'");
  });

  it('maps PostHog columns onto rows', () => {
    expect(rowsOf({ columns: ['day', 'visitors'], results: [['2026-11-28', 3]] })).toEqual([
      { day: '2026-11-28', visitors: 3 },
    ]);
    expect(rowsOf({})).toEqual([]);
  });
});
