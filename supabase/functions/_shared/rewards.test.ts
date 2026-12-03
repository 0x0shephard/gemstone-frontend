import { describe, expect, it } from 'vitest';
import { codesForWin, generateReferralCode, normalizeReferralCode } from './rewards';

describe('reward ladder', () => {
  it('follows the proposal table', () => {
    expect(codesForWin(1)).toEqual({ count: 1, valueUsd: 10 });
    expect(codesForWin(10)).toEqual({ count: 10, valueUsd: 10 });
    expect(codesForWin(11)).toEqual({ count: 20, valueUsd: 10 });
    expect(codesForWin(50)).toEqual({ count: 20, valueUsd: 10 });
    expect(codesForWin(51)).toEqual({ count: 20, valueUsd: 20 });
    expect(codesForWin(100)).toEqual({ count: 20, valueUsd: 20 });
    expect(codesForWin(101)).toEqual({ count: 40, valueUsd: 20 });
  });

  it('gives 55 codes over the first ten wins, as the proposal says', () => {
    let total = 0;
    for (let win = 1; win <= 10; win += 1) total += codesForWin(win).count;
    expect(total).toBe(55);
  });

  it('refuses a win number below one', () => {
    expect(() => codesForWin(0)).toThrow();
  });
});

describe('referral codes', () => {
  it('generates codes in the DC-XXXXXX format that normalise to themselves', () => {
    for (let i = 0; i < 50; i += 1) {
      const code = generateReferralCode();
      expect(code).toMatch(/^DC-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$/);
      expect(normalizeReferralCode(code)).toBe(code);
    }
  });

  it('accepts what people type and refuses look-alikes', () => {
    expect(normalizeReferralCode(' dc-7kq2mx ')).toBe('DC-7KQ2MX');
    expect(normalizeReferralCode('7KQ2MX')).toBe('DC-7KQ2MX');
    expect(normalizeReferralCode('DC-7KQ2M0')).toBeNull();
    expect(normalizeReferralCode('DC-7KQ')).toBeNull();
    expect(normalizeReferralCode(42)).toBeNull();
  });
});
