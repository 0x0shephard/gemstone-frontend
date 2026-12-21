import { describe, expect, it } from 'vitest';
import {
  DESTINATION_TOKENS,
  NATIVE,
  SOURCE_TOKENS,
  parseBridgeAmount,
  parseQuote,
  parseStatus,
  quoteUrl,
} from './bridge';

describe('add funds (LI.FI)', () => {
  it('reads typed amounts exactly, refusing junk and excess precision', () => {
    expect(parseBridgeAmount('0.05', 18)).toBe(50_000_000_000_000_000n);
    expect(parseBridgeAmount('25,5', 6)).toBe(25_500_000n);
    expect(parseBridgeAmount('0', 18)).toBeNull();
    expect(parseBridgeAmount('abc', 18)).toBeNull();
    expect(parseBridgeAmount('1.1234567', 6)).toBeNull();
  });

  it('always quotes towards Arbitrum One, to the visitor’s own wallet', () => {
    const url = new URL(
      quoteUrl({
        fromChain: 8453,
        fromToken: NATIVE,
        toToken: DESTINATION_TOKENS[1].address,
        fromAmount: 10n ** 16n,
        fromAddress: '0x1111111111111111111111111111111111111111',
        toAddress: '0x1111111111111111111111111111111111111111',
      }),
    );
    expect(url.searchParams.get('toChain')).toBe('42161');
    expect(url.searchParams.get('toToken')).toBe('0xaf88d065e77c8cC2239327C5EDb3A432268e5831');
    expect(url.searchParams.get('fromAmount')).toBe('10000000000000000');
    expect(url.searchParams.get('fee')).toBeNull();
  });

  it('parses a quote and drops the approval step for native tokens', () => {
    const quote = parseQuote({
      toolDetails: { name: 'Across' },
      estimate: {
        toAmount: '9990000000000000',
        toAmountMin: '9940000000000000',
        approvalAddress: NATIVE,
        executionDuration: 60,
        feeCosts: [{ amountUSD: '0.50' }],
        gasCosts: [{ amountUSD: '0.25' }],
      },
      transactionRequest: {
        to: '0x2222222222222222222222222222222222222222',
        data: '0xabcd',
        value: '0x2386f26fc10000',
        chainId: 8453,
      },
    });
    expect(quote.tool).toBe('Across');
    expect(quote.approvalAddress).toBeUndefined();
    expect(quote.transaction.value).toBe(10n ** 16n);
    expect(quote.costsUsd).toBeCloseTo(0.75);
  });

  it('surfaces LI.FI’s message when there is no route', () => {
    expect(() => parseQuote({ message: 'No available quotes for the requested transfer' })).toThrow(
      'No available quotes',
    );
  });

  it('maps transfer status', () => {
    expect(parseStatus({ status: 'DONE', receiving: { txHash: '0xab' } })).toEqual({
      state: 'done',
      receivingTx: '0xab',
    });
    expect(parseStatus({ status: 'FAILED' }).state).toBe('failed');
    expect(parseStatus({ status: 'NOT_FOUND' }).state).toBe('pending');
  });

  it('offers USDC from every source chain', () => {
    for (const tokens of Object.values(SOURCE_TOKENS)) {
      expect(tokens.some((token) => token.symbol === 'USDC')).toBe(true);
    }
  });
});
