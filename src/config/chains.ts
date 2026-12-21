import {
  arbitrum,
  arbitrumSepolia,
  base,
  baseSepolia,
  hardhat,
  mainnet,
  optimism,
  optimismSepolia,
  polygon,
  sepolia,
} from 'wagmi/chains';
import { defineChain, type Chain } from 'viem';
import { env } from './env';

const KNOWN: Record<number, Chain> = {
  [sepolia.id]: sepolia,
  [mainnet.id]: mainnet,
  [hardhat.id]: hardhat,
  [arbitrum.id]: arbitrum,
  [arbitrumSepolia.id]: arbitrumSepolia,
  [base.id]: base,
  [baseSepolia.id]: baseSepolia,
  [optimism.id]: optimism,
  [optimismSepolia.id]: optimismSepolia,
  [polygon.id]: polygon,
};

function customChain(): Chain {
  const rpcUrl = env.rpcUrl || env.rpcFallbackUrl || 'http://127.0.0.1:8545';
  const explorerUrl = env.explorerBaseUrl || undefined;
  return defineChain({
    id: env.chainId,
    name: env.chainName || `EVM chain ${env.chainId}`,
    nativeCurrency: {
      name: env.nativeCurrencyName,
      symbol: env.nativeCurrencySymbol,
      decimals: env.nativeCurrencyDecimals,
    },
    rpcUrls: { default: { http: [rpcUrl] } },
    blockExplorers: explorerUrl
      ? { default: { name: `${env.chainName || 'Chain'} explorer`, url: explorerUrl } }
      : undefined,
  });
}

/** The configured target, including arbitrary EVM-compatible production L2s. */
export const activeChain: Chain = KNOWN[env.chainId] ?? customChain();

/**
 * The chain the app targets, plus the ones a wallet is likely to arrive on.
 *
 * Only the target used to be configured, which left wagmi unable to represent a
 * wallet being anywhere else. `useChainId` then reported the configured default
 * rather than the truth, so a wallet sitting on mainnet looked correct: the
 * wrong-network warning never appeared, the SIWE button was offered, and the
 * signature failed with "Chain not configured" — wagmi being asked to move to a
 * chain it had never been told about.
 *
 * That is reachable only over WalletConnect, where the session brings whatever
 * chain the wallet already had. An injected provider is usually on the right one
 * because the person switched it themselves, which is why this hid.
 *
 * Listing mainnet does not make it a place the app works. Writes call
 * `ensureChain` first, reads are pinned to `activeChain`'s own transport, and
 * verification refuses while the network is wrong. It is here so the mismatch
 * can be seen and corrected instead of throwing.
 */
export const supportedChains: readonly [Chain, ...Chain[]] =
  activeChain.id === mainnet.id
    ? [mainnet]
    : activeChain.id === arbitrum.id
      ? [activeChain, mainnet, base, optimism, polygon]
      : [activeChain, mainnet];

/**
 * Chains a visitor can bring funds from on the Add funds page (LI.FI bridge).
 *
 * Listed in `supportedChains` on Arbitrum One so the wallet can be switched to
 * them for the one transaction that leaves from there. As with mainnet above,
 * the app reads and writes only on `activeChain`: writes call `ensureChain`
 * first, and reads are pinned to its own transport.
 */
export const bridgeSourceChains: readonly Chain[] =
  activeChain.id === arbitrum.id ? [mainnet, base, optimism, polygon] : [];

/**
 * The block explorer for the active chain: an explicit `VITE_EXPLORER_BASE_URL`
 * when set, otherwise the chain's own default (Arbiscan on Arbitrum One).
 */
export function explorerBaseUrl(): string {
  return (env.explorerBaseUrl || activeChain.blockExplorers?.default.url || '').replace(/\/$/, '');
}

export function explorerTxUrl(hash: string): string {
  return `${explorerBaseUrl()}/tx/${hash}`;
}

export function explorerAddressUrl(address: string): string {
  return `${explorerBaseUrl()}/address/${address}`;
}
