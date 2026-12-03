/**
 * Auction Rewards (winner referral programme): the reward ladder and code
 * format. Pure, so vitest can check them.
 *
 * Louis's proposal (Digital-Carat-Auction-Rewards.pdf, 30 Nov 2026). A winner
 * receives referral codes for each qualifying auction win, by cumulative win
 * count. A buyer who wins an auction with a code gets its value back as a
 * rebate, and the code's owner earns the same value as credit. Both are paid
 * by Digital Carat after settlement; nothing here moves money.
 */

/** Defaults pending Louis's confirmation; change here only. */
export const REWARDS_POLICY = {
  /** Days a code stays usable after it is issued. */
  codeValidityDays: 90,
} as const;

/**
 * Codes issued for the `winNumber`-th win of one wallet. Follows the PDF's
 * table, which puts the $20 tier at win 51 (its own note flags a spoken "21").
 */
export function codesForWin(winNumber: number): { count: number; valueUsd: 10 | 20 } {
  if (!Number.isInteger(winNumber) || winNumber < 1) throw new Error('Win numbers start at 1');
  if (winNumber <= 10) return { count: winNumber, valueUsd: 10 };
  if (winNumber <= 50) return { count: 20, valueUsd: 10 };
  if (winNumber <= 100) return { count: 20, valueUsd: 20 };
  return { count: 40, valueUsd: 20 };
}

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A shareable code such as DC-7KQ2MX: no 0/O, 1/I/L or U look-alikes. */
export function generateReferralCode(
  random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
): string {
  const out: string[] = [];
  while (out.length < 6) {
    for (const byte of random(12)) {
      // Rejection sampling keeps every character equally likely.
      if (byte >= 240 || out.length === 6) continue;
      out.push(ALPHABET[byte % ALPHABET.length]);
    }
  }
  return `DC-${out.join('')}`;
}

/** Normalises what a buyer typed; null unless it is a well-formed code. */
export function normalizeReferralCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const compact = raw.replace(/[\s-]+/g, '').toUpperCase();
  const body = compact.startsWith('DC') ? compact.slice(2) : compact;
  return /^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$/.test(body) ? `DC-${body}` : null;
}
