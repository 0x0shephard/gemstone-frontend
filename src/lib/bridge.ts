import { parseUnits, type Address, type Hex } from 'viem';
import { arbitrum, base, mainnet, optimism, polygon } from 'wagmi/chains';

/**
 * Add funds: bring ETH or USDC to Arbitrum One from another chain, through
 * LI.FI's public API (https://li.quest). LI.FI picks the bridge and returns a
 * transaction for the visitor's own wallet to sign; Digital Carat never holds
 * the funds and takes no fee.
 */

export const LIFI_API = 'https://li.quest/v1';
export const NATIVE = '0x0000000000000000000000000000000000000000' as Address;

export interface BridgeToken {
  symbol: string;
  address: Address;
  decimals: number;
}

/** What can be sent from each source chain. Native USDC only, no bridged variants. */
export const SOURCE_TOKENS: Record<number, BridgeToken[]> = {
  [mainnet.id]: [
    { symbol: 'ETH', address: NATIVE, decimals: 18 },
    { symbol: 'USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
  ],
  [base.id]: [
    { symbol: 'ETH', address: NATIVE, decimals: 18 },
    { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
  ],
  [optimism.id]: [
    { symbol: 'ETH', address: NATIVE, decimals: 18 },
    { symbol: 'USDC', address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', decimals: 6 },
  ],
  [polygon.id]: [
    { symbol: 'POL', address: NATIVE, decimals: 18 },
    { symbol: 'USDC', address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', decimals: 6 },
  ],
};

/** What arrives on Arbitrum One: ETH pays gas and bids; USDC pays bids. */
export const DESTINATION_TOKENS: BridgeToken[] = [
  { symbol: 'ETH', address: NATIVE, decimals: 18 },
  { symbol: 'USDC', address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', decimals: 6 },
];

/** An amount typed by a person, in token units; null unless it is a positive number. */
export function parseBridgeAmount(typed: string, decimals: number): bigint | null {
  const clean = typed.trim().replace(',', '.');
  if (!/^\d*\.?\d+$/.test(clean)) return null;
  const [, fraction = ''] = clean.split('.');
  if (fraction.length > decimals) return null;
  const value = parseUnits(clean, decimals);
  return value > 0n ? value : null;
}

export interface QuoteRequest {
  fromChain: number;
  fromToken: Address;
  toToken: Address;
  fromAmount: bigint;
  fromAddress: Address;
  toAddress: Address;
}

export function quoteUrl(request: QuoteRequest): string {
  const params = new URLSearchParams({
    fromChain: String(request.fromChain),
    toChain: String(arbitrum.id),
    fromToken: request.fromToken,
    toToken: request.toToken,
    fromAmount: request.fromAmount.toString(),
    fromAddress: request.fromAddress,
    toAddress: request.toAddress,
    slippage: '0.005',
    integrator: 'digitalcarat',
  });
  return `${LIFI_API}/quote?${params.toString()}`;
}

export interface BridgeQuote {
  tool: string;
  toAmount: bigint;
  toAmountMin: bigint;
  /** Spender to approve before an ERC-20 leaves; absent for native tokens. */
  approvalAddress?: Address;
  durationSeconds: number;
  /** Bridge fees plus source-chain gas, in USD, as LI.FI estimates them. */
  costsUsd: number;
  transaction: { to: Address; data: Hex; value: bigint; gas?: bigint; chainId: number };
}

type RawCost = { amountUSD?: string };

/** Reads LI.FI's quote response; throws with LI.FI's own message when there is no route. */
export function parseQuote(raw: unknown): BridgeQuote {
  const body = raw as {
    message?: string;
    toolDetails?: { name?: string };
    tool?: string;
    estimate?: {
      toAmount?: string;
      toAmountMin?: string;
      approvalAddress?: string;
      executionDuration?: number;
      feeCosts?: RawCost[];
      gasCosts?: RawCost[];
    };
    transactionRequest?: {
      to?: string;
      data?: string;
      value?: string;
      gasLimit?: string;
      chainId?: number;
    };
  };
  const estimate = body.estimate;
  const tx = body.transactionRequest;
  if (!estimate?.toAmount || !tx?.to || !tx.data) {
    throw new Error(body.message || 'No route found for this amount. Try a larger amount.');
  }
  const sum = (costs?: RawCost[]) =>
    (costs ?? []).reduce((total, cost) => total + (Number(cost.amountUSD) || 0), 0);
  return {
    tool: body.toolDetails?.name ?? body.tool ?? 'LI.FI',
    toAmount: BigInt(estimate.toAmount),
    toAmountMin: BigInt(estimate.toAmountMin ?? estimate.toAmount),
    approvalAddress:
      estimate.approvalAddress && estimate.approvalAddress !== NATIVE
        ? (estimate.approvalAddress as Address)
        : undefined,
    durationSeconds: estimate.executionDuration ?? 0,
    costsUsd: sum(estimate.feeCosts) + sum(estimate.gasCosts),
    transaction: {
      to: tx.to as Address,
      data: tx.data as Hex,
      value: tx.value ? BigInt(tx.value) : 0n,
      gas: tx.gasLimit ? BigInt(tx.gasLimit) : undefined,
      chainId: tx.chainId ?? 0,
    },
  };
}

export type TransferState = 'pending' | 'done' | 'failed';

/** Maps LI.FI's /status answer; the receiving hash is the Arbitrum transaction. */
export function parseStatus(raw: unknown): { state: TransferState; receivingTx?: Hex } {
  const body = raw as { status?: string; receiving?: { txHash?: string } };
  const state: TransferState =
    body.status === 'DONE'
      ? 'done'
      : body.status === 'FAILED' || body.status === 'INVALID'
        ? 'failed'
        : 'pending';
  return { state, receivingTx: body.receiving?.txHash as Hex | undefined };
}

export function statusUrl(txHash: Hex, fromChain: number): string {
  const params = new URLSearchParams({
    txHash,
    fromChain: String(fromChain),
    toChain: String(arbitrum.id),
  });
  return `${LIFI_API}/status?${params.toString()}`;
}
