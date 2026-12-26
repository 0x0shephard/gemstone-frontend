import { bytesToHex, getAddress, isAddress, keccak256, parseAbi, type Address } from 'npm:viem@2';
import { adminClient, audit, requireUser } from '../_shared/auth.ts';
import { safeErrorMessage } from '../_shared/errors.ts';
import { json, preflight } from '../_shared/cors.ts';
import {
  assertOperatorChain,
  dgeNftAbi,
  dgeNftAddress,
  operatorChain,
  writeAndConfirm,
  type OperatorChain,
} from '../_shared/chain.ts';
import { formatGiftCode, generateGiftCode } from '../_shared/gift.ts';
import { claimGiftTransferLease, releaseGiftTransferLease } from '../_shared/giftTransferLease.ts';
import { requireProtocolDeployment } from '../_shared/deployment.ts';
import { assertNoLegacySepoliaFallback } from '../_shared/legacySepoliaEnv.ts';
import { MissingCapabilityError, operationalMembership } from '../_shared/operations.ts';
import { OperatorBusyError } from '../_shared/redemptionOperator.ts';
import { kitCodeHash, normalizePromoCode } from '../_shared/promo.ts';
import {
  MAX_PACKS,
  MIN_PACKS,
  packCommitment,
  packOrder,
  packPoolRevealed,
  packPoolStatus,
  packSecretHash,
  parsePackTokenIds,
  type Hex,
} from '../_shared/packs.ts';

/**
 * Discovery packs: a pool of stones sealed into packs by Chainlink VRF.
 *
 *   pools         public  every pool: its stones, what is opened, and the proof
 *   admin_list    admins  the same, plus who opened which stone
 *   admin_seal    admins  reserve stones, create one secret code per pack
 *   admin_draw    admins  request the random number, or pick up its answer
 *   admin_cancel  admins  void unopened packs and free their stones
 *
 * Packs are opened through `v1-promo` (inspect and claim), like collector kits.
 * There is no way to pay for a pack: selling stays off until counsel approves.
 *
 * Nothing here returns which pack holds which stone, not even to admins, until
 * no pack is left to open.
 */

const ADMIN_CAPABILITY = 'admin.correct';
/** The Chainlink fee is about 0.00001 ETH; refuse to send anything far above it. */
const MAX_DRAW_FEE_WEI = 500_000_000_000_000n;

const packDrawAbi = parseAbi([
  'function requestDraw(bytes32 commitment, uint16 packCount) payable returns (uint256 drawId)',
  'function drawIdOf(bytes32 commitment) view returns (uint256)',
  'function getDraw(uint256 drawId) view returns ((bytes32 commitment,uint256 requestId,uint256 seed,address sealer,uint64 requestedAt,uint64 fulfilledAt,uint16 packCount))',
  'function quote(uint256 gasPriceWei) view returns (uint256)',
]);

type Admin = ReturnType<typeof adminClient>;

interface PoolRow {
  id: string;
  title: string;
  message: string | null;
  status: 'drawing' | 'open' | 'cancelled';
  token_ids: string[];
  gem_ids: string[];
  draw_contract: string;
  commitment: string;
  secret_hash: string;
  secret: string;
  request_tx_hash: string | null;
  draw_id: string | null;
  seed: string | null;
  drawn_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
}

const POOL_FIELDS =
  'id,title,message,status,token_ids,gem_ids,draw_contract,commitment,secret_hash,secret,' +
  'request_tx_hash,draw_id,seed,drawn_at,cancelled_at,cancel_reason,created_at';

function packDrawAddress(): Address | null {
  const value = Deno.env.get('PACK_DRAW_ADDRESS')?.trim();
  return value && isAddress(value) ? getAddress(value) : null;
}

/** Public shape of the pools. The secret and code hashes are added only once revealed. */
async function poolViews(admin: Admin, deploymentId: string, chainId: number) {
  const { data, error } = await admin
    .from('pack_pools')
    .select(POOL_FIELDS)
    .eq('deployment_id', deploymentId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  const pools = (data ?? []) as unknown as PoolRow[];
  if (pools.length === 0) return { views: [], claims: [] };

  const { data: packRows, error: packError } = await admin
    .from('promo_campaigns')
    .select('id,pack_pool_id,pack_number,code_hash')
    .eq('deployment_id', deploymentId)
    .eq('kind', 'pack')
    .order('pack_number');
  if (packError) throw packError;
  const packs = (packRows ?? []) as Array<{
    id: string;
    pack_pool_id: string;
    pack_number: number;
    code_hash: string;
  }>;
  const packById = new Map(packs.map((pack) => [pack.id, pack]));

  const { data: claimRows, error: claimError } = await admin
    .from('promo_claims')
    .select('campaign_id,token_id::text,email,wallet,created_at,promo_campaigns!inner(kind)')
    .eq('deployment_id', deploymentId)
    .eq('promo_campaigns.kind', 'pack')
    .order('created_at', { ascending: false });
  if (claimError) throw claimError;
  const claims = (
    (claimRows ?? []) as unknown as Array<{
      campaign_id: string;
      token_id: string;
      email: string;
      wallet: string;
      created_at: string;
    }>
  ).map((claim) => ({
    poolId: packById.get(claim.campaign_id)?.pack_pool_id ?? '',
    packNumber: packById.get(claim.campaign_id)?.pack_number ?? 0,
    tokenId: String(claim.token_id),
    email: claim.email,
    wallet: claim.wallet,
    openedAt: claim.created_at,
  }));

  const views = pools.map((pool) => {
    // When each stone was opened is public; who opened it is not.
    const openedAt = new Map(
      claims
        .filter((claim) => claim.poolId === pool.id)
        .map((claim) => [claim.tokenId, claim.openedAt]),
    );
    const status = packPoolStatus(pool.status, pool.token_ids.length, openedAt.size);
    const revealed = packPoolRevealed(status);
    return {
      id: pool.id,
      title: pool.title,
      message: pool.message,
      status,
      stones: pool.token_ids.map((tokenId, index) => ({
        tokenId,
        gemId: pool.gem_ids[index],
        opened: openedAt.has(tokenId),
        openedAt: openedAt.get(tokenId) ?? null,
      })),
      packs: pool.token_ids.length,
      opened: openedAt.size,
      openedPacks: claims
        .filter((claim) => claim.poolId === pool.id)
        .map((claim) => claim.packNumber)
        .sort((a, b) => a - b),
      createdAt: pool.created_at,
      cancelledAt: pool.cancelled_at,
      cancelReason: pool.cancel_reason,
      proof: {
        chainId,
        nft: dgeNftAddress(),
        drawContract: getAddress(pool.draw_contract),
        commitment: pool.commitment,
        secretHash: pool.secret_hash,
        requestTxHash: pool.request_tx_hash,
        drawId: pool.draw_id,
        seed: pool.seed,
        drawnAt: pool.drawn_at,
        secret: revealed ? pool.secret : null,
        packHashes: revealed
          ? packs.filter((pack) => pack.pack_pool_id === pool.id).map((pack) => pack.code_hash)
          : null,
      },
    };
  });
  return { views, claims };
}

/** Why a stone cannot go in a pool, or its gem number when it can. */
async function checkStones(admin: Admin, deploymentId: string, tokenIds: string[]) {
  const chain = operatorChain();
  await assertOperatorChain(chain);
  const operator = getAddress(chain.account.address);
  const nft = dgeNftAddress();
  const reads = (await chain.publicClient.multicall({
    allowFailure: true,
    contracts: tokenIds.flatMap((tokenId) =>
      (['ownerOf', 'transferLocked', 'tokenGem'] as const).map((functionName) => ({
        address: nft,
        abi: dgeNftAbi,
        functionName,
        args: [BigInt(tokenId)],
      })),
    ),
  } as never)) as Array<{ status: 'success' | 'failure'; result?: unknown }>;

  const [{ data: gifts, error: giftError }, { data: pooled, error: poolError }] = await Promise.all(
    [
      admin
        .from('gift_cards')
        .select('token_id::text')
        .eq('deployment_id', deploymentId)
        .in('token_id', tokenIds)
        .in('status', ['pending_escrow', 'active', 'claim_pending', 'cancel_pending']),
      admin
        .from('promo_pool')
        .select('token_id::text')
        .eq('deployment_id', deploymentId)
        .in('token_id', tokenIds),
    ],
  );
  if (giftError) throw giftError;
  if (poolError) throw poolError;
  const gifted = new Set((gifts ?? []).map((row) => String(row.token_id)));
  const taken = new Set((pooled ?? []).map((row) => String(row.token_id)));

  const gemIds: string[] = [];
  const refused: Array<{ tokenId: string; reason: string }> = [];
  tokenIds.forEach((tokenId, index) => {
    const [owner, locked, gem] = reads.slice(index * 3, index * 3 + 3);
    const gemId = gem?.status === 'success' ? String(gem.result) : '0';
    gemIds.push(gemId);
    const reason =
      owner?.status !== 'success' || locked?.status !== 'success' || gemId === '0'
        ? 'could not be read on-chain'
        : getAddress(owner.result as string) !== operator
          ? 'not yet in the operator escrow wallet'
          : locked.result
            ? 'locked by a redemption'
            : gifted.has(tokenId)
              ? 'already held for a gift card'
              : taken.has(tokenId)
                ? 'already in a promotion, kit or pack'
                : null;
    if (reason) refused.push({ tokenId, reason });
  });
  return { chain, nft, gemIds, refused };
}

/** Reads the draw for a pool, and settles the pool once Chainlink has answered. */
async function settleIfAnswered(admin: Admin, chain: OperatorChain, pool: PoolRow) {
  const address = getAddress(pool.draw_contract);
  const drawId = (await chain.publicClient.readContract({
    address,
    abi: packDrawAbi,
    functionName: 'drawIdOf',
    args: [pool.commitment as Hex],
  })) as bigint;
  if (drawId === 0n) return 'not_requested' as const;

  const draw = (await chain.publicClient.readContract({
    address,
    abi: packDrawAbi,
    functionName: 'getDraw',
    args: [drawId],
  })) as { commitment: Hex; seed: bigint; fulfilledAt: bigint; packCount: number };
  if (draw.fulfilledAt === 0n) return 'waiting' as const;
  if (
    draw.commitment.toLowerCase() !== pool.commitment ||
    Number(draw.packCount) !== pool.token_ids.length
  ) {
    throw new Error('The on-chain draw does not match this pool');
  }

  const { error } = await admin.rpc('settle_pack_pool', {
    p_pool_id: pool.id,
    p_draw_id: drawId.toString(),
    p_seed: draw.seed.toString(),
    p_order: packOrder((data) => keccak256(data), draw.seed, pool.secret, pool.token_ids.length),
  });
  if (error) throw error;
  return 'open' as const;
}

Deno.serve(async (request) => {
  const early = preflight(request);
  if (early) return early;
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const admin = adminClient();
    const deployment = await requireProtocolDeployment(admin, request);
    const body = (await request.json()) as Record<string, unknown>;
    const action = String(body.action ?? 'pools');
    const chainId = Number(Deno.env.get('CHAIN_ID'));

    if (action === 'pools') {
      const { views } = await poolViews(admin, deployment.id, chainId);
      return json({ pools: views });
    }

    const user = await requireUser(request);
    const membership = await operationalMembership(admin, user.id, ADMIN_CAPABILITY);

    if (action === 'admin_list') {
      const { views, claims } = await poolViews(admin, deployment.id, chainId);
      return json({
        operatorWallet: getAddress(operatorChain().account.address),
        configured: packDrawAddress() !== null,
        pools: views,
        claims,
      });
    }

    if (action === 'admin_seal') {
      const drawContract = packDrawAddress();
      if (!drawContract) {
        return json(
          { error: 'The draw contract is not set up yet (PACK_DRAW_ADDRESS is missing)' },
          503,
        );
      }
      const title = String(body.title ?? '').trim();
      if (!title || title.length > 120) {
        return json({ error: 'A title of up to 120 characters is required' }, 400);
      }
      const message = String(body.message ?? '').trim() || null;
      if (message && message.length > 500) {
        return json({ error: 'The message is limited to 500 characters' }, 400);
      }
      const depositedFrom = String(body.depositedFrom ?? '');
      if (!isAddress(depositedFrom)) {
        return json({ error: 'The depositing wallet is not an address' }, 400);
      }
      const tokenIds = parsePackTokenIds(body.tokenIds);
      if (!tokenIds) {
        return json(
          { error: `A pool needs ${MIN_PACKS} to ${MAX_PACKS} different stones, one per pack` },
          400,
        );
      }

      assertNoLegacySepoliaFallback();
      const { nft, gemIds, refused } = await checkStones(admin, deployment.id, tokenIds);
      if (refused.length > 0) return json({ refused });

      const codes = tokenIds.map(() => generateGiftCode());
      const packHashes = await Promise.all(
        codes.map((code) => kitCodeHash(normalizePromoCode(code)!)),
      );
      const secret = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
      const hash = (data: Hex) => keccak256(data);
      const secretHash = packSecretHash(hash, secret);
      const commitment = packCommitment(hash, {
        chainId,
        drawContract,
        nft,
        tokenIds,
        packHashes,
        secretHash,
      });
      const { data: poolId, error } = await admin.rpc('create_pack_pool', {
        p_deployment_id: deployment.id,
        p_title: title,
        p_message: message,
        p_token_ids: tokenIds,
        p_gem_ids: gemIds,
        p_deposited_from: getAddress(depositedFrom).toLowerCase(),
        p_pack_hashes: packHashes,
        p_draw_contract: drawContract.toLowerCase(),
        p_commitment: commitment,
        p_secret_hash: secretHash,
        p_secret: secret,
        p_created_by: user.id,
      });
      if (error) {
        if (error.code === '23505') {
          return json({ error: 'One of these stones was just used elsewhere. Try again.' }, 409);
        }
        throw error;
      }
      await audit(user.id, 'packs.sealed', 'pack_pool', String(poolId), {
        tokenIds,
        commitment,
        organizationId: membership.organizationId,
      });
      // The only time the codes exist in clear: print them now.
      return json({ poolId, codes: codes.map(formatGiftCode) }, 201);
    }

    const { data: found, error: findError } = await admin
      .from('pack_pools')
      .select(POOL_FIELDS)
      .eq('deployment_id', deployment.id)
      .eq('id', String(body.poolId ?? ''))
      .maybeSingle();
    if (findError) throw findError;
    const pool = found as unknown as PoolRow | null;
    if (!pool) return json({ error: 'Pool not found' }, 404);

    if (action === 'admin_draw') {
      if (pool.status !== 'drawing') return json({ state: pool.status });
      assertNoLegacySepoliaFallback();
      const chain = operatorChain();
      await assertOperatorChain(chain);
      let state = await settleIfAnswered(admin, chain, pool);
      if (state !== 'not_requested') return json({ state });

      const address = getAddress(pool.draw_contract);
      const holder = crypto.randomUUID();
      let submissionAttempted = false;
      let retainLease = false;
      if (!(await claimGiftTransferLease(admin, holder))) throw new OperatorBusyError();
      try {
        const quoted = (await chain.publicClient.readContract({
          address,
          abi: packDrawAbi,
          functionName: 'quote',
          args: [await chain.publicClient.getGasPrice()],
        })) as bigint;
        // Room for the gas price to move before the block; the contract refunds the rest.
        const value = quoted * 3n;
        if (value > MAX_DRAW_FEE_WEI) {
          return json({ error: 'The Chainlink fee is unusually high. Try again later.' }, 503);
        }
        // The contract refuses a second draw of the same pool, so a retry cannot redraw.
        await writeAndConfirm(
          chain,
          {
            address,
            abi: packDrawAbi,
            functionName: 'requestDraw',
            args: [pool.commitment as Hex, pool.token_ids.length],
            value,
          } as unknown as Parameters<typeof writeAndConfirm>[1],
          {
            onSubmitting: () => {
              submissionAttempted = true;
            },
            onSubmitted: async (transactionHash) => {
              await admin
                .from('pack_pools')
                .update({ request_tx_hash: transactionHash })
                .eq('id', pool.id);
            },
          },
        );
      } catch (drawError) {
        if (!submissionAttempted) throw drawError;
        // The request may be on its way even though the answer was lost. Keep the
        // lease until it expires, so no other operator write reuses the nonce;
        // the next call reads the chain and sees whether the draw exists.
        retainLease = true;
        console.error('pack draw outcome unknown', pool.id, drawError);
        return json({ state: 'waiting' });
      } finally {
        if (!retainLease) await releaseGiftTransferLease(admin, holder);
      }
      await audit(user.id, 'packs.draw_requested', 'pack_pool', pool.id, {
        commitment: pool.commitment,
      });
      state = await settleIfAnswered(admin, chain, pool);
      return json({ state });
    }

    if (action === 'admin_cancel') {
      const reason = String(body.reason ?? '').trim();
      if (!reason || reason.length > 300) {
        return json({ error: 'Give a reason of up to 300 characters; it is shown publicly' }, 400);
      }
      const { data: freed, error } = await admin.rpc('cancel_pack_pool', {
        p_pool_id: pool.id,
        p_reason: reason,
      });
      if (error) {
        if (error.message.includes('pack_pool_finished')) {
          return json({ error: 'Every pack has been opened; there is nothing to cancel' }, 409);
        }
        if (error.message.includes('pack_pool_cancelled')) {
          return json({ error: 'This pool is already cancelled' }, 409);
        }
        throw error;
      }
      await audit(user.id, 'packs.cancelled', 'pack_pool', pool.id, { reason, freed });
      return json({ freed });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (error) {
    // Same answer as the other staff endpoints: a missing capability is a 404.
    if (error instanceof MissingCapabilityError) return json({ error: 'Not found' }, 404);
    const message = safeErrorMessage(error, 'The packs could not be processed');
    return json({ error: message }, /session|authorization/i.test(message) ? 401 : 400);
  }
});
