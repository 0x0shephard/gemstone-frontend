import { getAddress, parseEventLogs } from 'npm:viem@2';
import { adminClient, audit } from '../_shared/auth.ts';
import { safeErrorMessage } from '../_shared/errors.ts';
import { json, preflight } from '../_shared/cors.ts';
import { operatorChain, primarySaleAbi } from '../_shared/chain.ts';
import { protocolDeploymentId, requireProtocolDeployment } from '../_shared/deployment.ts';
import { scanLogs } from '../_shared/logScan.ts';
import { codesForWin, generateReferralCode, REWARDS_POLICY } from '../_shared/rewards.ts';

/**
 * Hourly Auction Rewards sweep, run by pg_cron (202612030002_auction_rewards.sql).
 *
 * Reads `AuctionSettled` from the primary sale contract. For each newly seen
 * win it records the winner's win number and issues their referral codes on
 * the ladder; then it resolves codes buyers attached to that gem: the buyer
 * won (payouts become due) or someone else did (the code is freed).
 *
 * The programme starts when this first runs: the cursor begins at the chain
 * head, unless REWARDS_START_BLOCK is set, so earlier wins earn no codes.
 * Every write is keyed (one win per gem, one live use per code), so a replay
 * or an overlapping run changes nothing.
 *
 * Authorised by the x-rewards-sweep-secret header, like the other sweeps.
 */

type Admin = ReturnType<typeof adminClient>;

const DAY_MS = 86_400_000;

async function issueCodes(
  admin: Admin,
  deploymentId: string,
  winner: string,
  gemId: string,
  winNumber: number,
): Promise<number> {
  const { count, valueUsd } = codesForWin(winNumber);
  const expiresAt = new Date(Date.now() + REWARDS_POLICY.codeValidityDays * DAY_MS).toISOString();
  let issued = 0;
  for (let attempt = 0; issued < count && attempt < count * 4; attempt += 1) {
    const { error } = await admin.from('referral_codes').insert({
      deployment_id: deploymentId,
      code: generateReferralCode(),
      owner_wallet: winner,
      value_usd: valueUsd,
      issued_for_gem: gemId,
      expires_at: expiresAt,
    });
    if (!error) issued += 1;
    else if (error.code !== '23505') throw error; // a duplicate code is simply redrawn
  }
  return issued;
}

/** Settles every code attached to `gemId`: earned by its winner, freed for everyone else. */
async function resolveRedemptions(
  admin: Admin,
  deploymentId: string,
  gemId: string,
  winner: string,
  txHash: string,
) {
  const { data: pending, error } = await admin
    .from('referral_redemptions')
    .select('id,code_id,buyer_wallet')
    .eq('deployment_id', deploymentId)
    .eq('gem_id', gemId)
    .eq('status', 'pending');
  if (error) throw error;
  let earned = 0;
  for (const row of pending ?? []) {
    const won = String(row.buyer_wallet).toLowerCase() === winner;
    const { error: updateError } = await admin
      .from('referral_redemptions')
      .update(
        won
          ? { status: 'earned', settled_tx: txHash, settled_at: new Date().toISOString() }
          : { status: 'void' },
      )
      .eq('id', row.id)
      .eq('status', 'pending');
    if (updateError) throw updateError;
    await admin
      .from('referral_codes')
      .update({ status: won ? 'redeemed' : 'available' })
      .eq('id', row.code_id)
      .eq('status', 'reserved');
    if (won) earned += 1;
  }
  return earned;
}

Deno.serve(async (request) => {
  const early = preflight(request);
  if (early) return early;
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const expected = Deno.env.get('REWARDS_SWEEP_SECRET')?.trim();
  if (!expected) return json({ error: 'Rewards sweep is not configured' }, 503);
  if (request.headers.get('x-rewards-sweep-secret') !== expected) {
    return json({ error: 'Forbidden' }, 403);
  }

  try {
    const admin = adminClient();
    await requireProtocolDeployment(admin);
    const deploymentId = protocolDeploymentId();
    const chain = operatorChain();
    const head = await chain.publicClient.getBlockNumber();

    const { data: state, error: stateError } = await admin
      .from('referral_scan_state')
      .select('scanned_through')
      .eq('deployment_id', deploymentId)
      .maybeSingle();
    if (stateError) throw stateError;
    if (!state) {
      const configured = Deno.env.get('REWARDS_START_BLOCK')?.trim();
      const start = configured && /^\d+$/.test(configured) ? BigInt(configured) - 1n : head;
      const { error } = await admin
        .from('referral_scan_state')
        .insert({ deployment_id: deploymentId, scanned_through: start.toString() });
      if (error) throw error;
      return json({ started: true, scannedThrough: start.toString() });
    }

    let wins = 0;
    let codes = 0;
    let earned = 0;
    const result = await scanLogs(chain, {
      address: chain.addresses.primarySale,
      from: BigInt(state.scanned_through) + 1n,
      to: head,
      onLogs: async (logs) => {
        for (const event of parseEventLogs({
          abi: primarySaleAbi,
          logs: logs as never,
          eventName: 'AuctionSettled',
        })) {
          if (event.transactionHash === null || event.blockNumber === null) continue;
          const gemId = (event.args.gemId as bigint).toString();
          const winner = getAddress(event.args.winner as string).toLowerCase();

          const { count: previous, error: countError } = await admin
            .from('referral_wins')
            .select('winner_wallet', { count: 'exact', head: true })
            .eq('deployment_id', deploymentId)
            .eq('winner_wallet', winner);
          if (countError) throw countError;
          const winNumber = (previous ?? 0) + 1;

          const { data: inserted, error: winError } = await admin
            .from('referral_wins')
            .upsert(
              {
                deployment_id: deploymentId,
                gem_id: gemId,
                winner_wallet: winner,
                win_number: winNumber,
                tx_hash: event.transactionHash,
                block_number: event.blockNumber.toString(),
              },
              { onConflict: 'deployment_id,gem_id', ignoreDuplicates: true },
            )
            .select('win_number');
          if (winError) throw winError;
          if (inserted && inserted.length > 0) {
            const issued = await issueCodes(admin, deploymentId, winner, gemId, winNumber);
            await admin
              .from('referral_wins')
              .update({ codes_issued: issued })
              .eq('deployment_id', deploymentId)
              .eq('gem_id', gemId);
            await audit(null, 'rewards.codes_issued', 'gem', gemId, {
              winner,
              winNumber,
              issued,
            });
            wins += 1;
            codes += issued;
          }
          earned += await resolveRedemptions(
            admin,
            deploymentId,
            gemId,
            winner,
            event.transactionHash,
          );
        }
      },
      onProgress: async (through) => {
        const { error } = await admin
          .from('referral_scan_state')
          .update({ scanned_through: through.toString(), updated_at: new Date().toISOString() })
          .eq('deployment_id', deploymentId);
        if (error) throw error;
      },
    });

    return json({
      scannedThrough: result.scannedThrough.toString(),
      caughtUp: result.caughtUp,
      wins,
      codes,
      earned,
    });
  } catch (error) {
    return json({ error: safeErrorMessage(error, 'Rewards sweep failed') }, 500);
  }
});
