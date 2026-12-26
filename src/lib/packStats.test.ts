import { describe, expect, it } from 'vitest';
import { oddsLabel, openedAgo, poolStats, valueBands } from './packStats';

describe('pack pool figures', () => {
  it('matches the worked example in the Discovery Packs proposal', () => {
    expect(poolStats([40, 90, 90, 90, 95, 95, 110, 120, 130, 140])).toEqual({
      total: 1000,
      mean: 100,
      lowest: 40,
      highest: 140,
      above: 4,
      below: 6,
    });
  });

  it('rounds money to cents', () => {
    expect(poolStats([10, 10, 11])).toMatchObject({ total: 31, mean: 10.33 });
  });

  it('shows no average while a value is missing', () => {
    expect(poolStats([])).toBeNull();
    expect(poolStats([40, undefined])).toBeNull();
  });

  it('states the odds of each stone', () => {
    expect(oddsLabel(6)).toBe('1 in 6 (16.7%)');
    expect(oddsLabel(5)).toBe('1 in 5 (20%)');
    expect(oddsLabel(0)).toBe('—');
  });

  it('groups the remaining stones into value bands that add up to 100%', () => {
    expect(valueBands([40, 90, 90, 90, 95, 95, 110, 120, 130, 140])).toEqual([
      { low: 40, high: 40, count: 1, percent: 10 },
      { low: 90, high: 95, count: 5, percent: 50 },
      { low: 110, high: 140, count: 4, percent: 40 },
    ]);
    expect(valueBands([20, 20, 20])).toEqual([{ low: 20, high: 20, count: 3, percent: 100 }]);
    // One very valuable stone: nothing is dropped at the top.
    expect(valueBands([10, 10, 10, 10, 10, 1000]).map((band) => band.count)).toEqual([5, 1]);
    expect(valueBands([20, undefined])).toEqual([]);
  });

  it('says how long ago a pack was opened', () => {
    const now = Date.parse('2026-12-24T12:00:00Z');
    expect(openedAgo('2026-12-24T11:59:40Z', now)).toBe('just now');
    expect(openedAgo('2026-12-24T11:59:00Z', now)).toBe('1 minute ago');
    expect(openedAgo('2026-12-24T09:00:00Z', now)).toBe('3 hours ago');
    expect(openedAgo('2026-12-22T09:00:00Z', now)).toBe('2 days ago');
  });
});
