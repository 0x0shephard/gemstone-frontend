import { invokeEdgeFunction } from './invoke';

export type PackPoolStatus = 'drawing' | 'open' | 'finished' | 'cancelled';

export interface PackPool {
  id: string;
  title: string;
  message: string | null;
  status: PackPoolStatus;
  /** In the order committed on-chain. */
  stones: Array<{ tokenId: string; gemId: string; opened: boolean; openedAt: string | null }>;
  packs: number;
  opened: number;
  /** Numbers of the packs already opened. Missing from an older server. */
  openedPacks?: number[];
  createdAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  proof: {
    chainId: number;
    nft: string;
    drawContract: string;
    commitment: string;
    secretHash: string;
    requestTxHash: string | null;
    drawId: string | null;
    seed: string | null;
    drawnAt: string | null;
    /** Published only once no pack is left to open. */
    secret: string | null;
    packHashes: string[] | null;
  };
}

export interface PackAdminView {
  operatorWallet: string;
  /** False until the draw contract's address is set on the server. */
  configured: boolean;
  pools: PackPool[];
  claims: Array<{
    poolId: string;
    tokenId: string;
    email: string;
    wallet: string;
    openedAt: string;
  }>;
}

export type DrawState = 'not_requested' | 'waiting' | 'open' | 'cancelled';

export async function listPackPools(): Promise<PackPool[]> {
  const { pools } = await invokeEdgeFunction<{ pools: PackPool[] }>('v1-packs', {
    action: 'pools',
  });
  return pools;
}

export function listPacksForAdmin(): Promise<PackAdminView> {
  return invokeEdgeFunction<PackAdminView>('v1-packs', { action: 'admin_list' });
}

/** Seals a pool. The codes come back once, pack 1 first, and never again. */
export function sealPackPool(input: {
  title: string;
  message?: string;
  tokenIds: string[];
  depositedFrom: string;
}): Promise<{
  poolId?: string;
  codes?: string[];
  refused?: Array<{ tokenId: string; reason: string }>;
}> {
  return invokeEdgeFunction('v1-packs', { action: 'admin_seal', ...input });
}

/** Requests the Chainlink number, or picks up its answer. Safe to repeat. */
export function drawPackPool(poolId: string): Promise<{ state: DrawState }> {
  return invokeEdgeFunction('v1-packs', { action: 'admin_draw', poolId });
}

/** Voids the unopened packs and frees their stones. The reason is public. */
export function cancelPackPool(poolId: string, reason: string): Promise<{ freed: number }> {
  return invokeEdgeFunction('v1-packs', { action: 'admin_cancel', poolId, reason });
}
