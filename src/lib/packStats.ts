export interface PoolStats {
  total: number;
  mean: number;
  lowest: number;
  highest: number;
  above: number;
  below: number;
}

const cents = (value: number) => Math.round(value * 100) / 100;

/** Totals for the stones still in unopened packs. Null until every value is known. */
export function poolStats(values: ReadonlyArray<number | undefined>): PoolStats | null {
  const known = values.filter((value): value is number => typeof value === 'number');
  if (known.length === 0 || known.length !== values.length) return null;
  const total = known.reduce((sum, value) => sum + value, 0);
  const mean = total / known.length;
  return {
    total: cents(total),
    mean: cents(mean),
    lowest: Math.min(...known),
    highest: Math.max(...known),
    above: known.filter((value) => value > mean).length,
    below: known.filter((value) => value < mean).length,
  };
}

/** "1 in 6 (16.7%)" */
export function oddsLabel(remaining: number): string {
  if (remaining <= 0) return '—';
  const percent = Number((100 / remaining).toFixed(1));
  return `1 in ${remaining} (${percent}%)`;
}
