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

export interface ValueBand {
  /** Lowest and highest value actually present in the band. */
  low: number;
  high: number;
  count: number;
  percent: number;
}

/** Band edges as multiples of the average stone. */
const BAND_EDGES = [0.7, 1, 2, 4, Infinity];

/** The chance of each value range, cheapest first. Empty until every value is known. */
export function valueBands(values: ReadonlyArray<number | undefined>): ValueBand[] {
  const stats = poolStats(values);
  if (!stats) return [];
  const known = values as readonly number[];
  const mean = known.reduce((sum, value) => sum + value, 0) / known.length;
  return BAND_EDGES.flatMap((edge, index) => {
    const floor = index === 0 ? -Infinity : BAND_EDGES[index - 1] * mean;
    const inBand = known.filter((value) => value > floor && value <= edge * mean);
    if (inBand.length === 0) return [];
    return [
      {
        low: Math.min(...inBand),
        high: Math.max(...inBand),
        count: inBand.length,
        percent: Number(((inBand.length / known.length) * 100).toFixed(1)),
      },
    ];
  });
}

/** "just now", "5 minutes ago", "2 days ago" */
export function openedAgo(openedAt: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(openedAt).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  const [count, unit] =
    minutes < 60
      ? [minutes, 'minute']
      : minutes < 1440
        ? [Math.floor(minutes / 60), 'hour']
        : [Math.floor(minutes / 1440), 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}
