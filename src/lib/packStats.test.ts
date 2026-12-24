import { describe, expect, it } from 'vitest';
import { oddsLabel, poolStats } from './packStats';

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
});
