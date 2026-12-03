import { getAddress, isAddress } from 'npm:viem@2';
import { adminClient, audit, requireUser } from '../_shared/auth.ts';
import { safeErrorMessage } from '../_shared/errors.ts';
import { json, preflight } from '../_shared/cors.ts';
import { operatorChain, primarySaleAbi } from '../_shared/chain.ts';
import { requireProtocolDeployment } from '../_shared/deployment.ts';
import { MissingCapabilityError, operationalMembership } from '../_shared/operations.ts';
import { normalizeReferralCode } from '../_shared/rewards.ts';

/**
 * Auction Rewards for collectors and admins.
 *
 *   mine               signed in   your codes, the credit they earned, codes you applied
 *   apply {code, gemId} signed in  attach a code to a gem you are bidding on
 *   remove {gemId}      signed in  detach it while the auction is still open
 *   admin_list          admins     payouts due and programme totals
 *   admin_mark_paid     admins     record the USDC payment of a rebate or a credit
 *
 * Codes are issued and resolved by v1-rewards-sweep. No money moves here:
 * payouts are made from the Safe and only recorded.
 */

type Admin = ReturnType<typeof adminClient>;

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;
const GEM_ID = /^[1-9]\d{0,9}$/;

async function verifiedWallets(admin: Admin, profileId: string) {
  const { data, error } = await admin
    .from('wallet_links')
    .select('wallet_address,is_primary')
    .eq('profile_id', profileId)
    .not('verified_at', 'is', null);
  if (error) throw error;
  const wallets = (data ?? [])
    .filter((row) => isAddress(String(row.wallet_address)))
    .map((row) => ({
      address: getAddress(String(row.wallet_address)).toLowerCase(),
      primary: Boolean(row.is_primary),
    }));
  return {
    all: wallets.map((row) => row.address),
    primary: wallets.find((row) => row.primary)?.address ?? null,
  };
}

Deno.serve(async (request) => {
  const early = preflight(request);
  if (early) return early;
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const admin = adminClient();
    const deployment = await requireProtocolDeployment(admin, request);
    const user = await requireUser(request);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action ?? 'mine');

    if (action === 'mine') {
      const wallets = await verifiedWallets(admin, user.id);
      const { data: codes, error: codeError } = wallets.all.length
        ? await admin
            .from('referral_codes')
            .select('id,code,value_usd,status,expires_at,created_at,issued_for_gem::text')
            .eq('deployment_id', deployment.id)
            .in('owner_wallet', wallets.all)
            .order('created_at', { ascending: false })
        : { data: [], error: null };
      if (codeError) throw codeError;
      const codeIds = (codes ?? []).map((row) => row.id as string);
      const { data: credits, error: creditError } = codeIds.length
        ? await admin
            .from('referral_redemptions')
            .select('code_id,value_usd,owner_paid_at')
            .eq('status', 'earned')
            .in('code_id', codeIds)
        : { data: [], error: null };
      if (creditError) throw creditError;
      const { data: applied, error: appliedError } = await admin
        .from('referral_redemptions')
        .select('id,gem_id::text,value_usd,status,buyer_paid_at,created_at,referral_codes(code)')
        .eq('deployment_id', deployment.id)
        .eq('buyer_profile_id', user.id)
        .order('created_at', { ascending: false });
      if (appliedError) throw appliedError;
      const earned = (credits ?? []).reduce((sum, row) => sum + Number(row.value_usd), 0);
      const paid = (credits ?? [])
        .filter((row) => row.owner_paid_at)
        .reduce((sum, row) => sum + Number(row.value_usd), 0);
      return json({
        codes: (codes ?? []).map((row) => ({
          ...row,
          expired: row.status === 'available' && new Date(String(row.expires_at)) < new Date(),
        })),
        credit: { earnedUsd: earned, paidUsd: paid },
        applied: applied ?? [],
      });
    }

    if (action === 'apply' || action === 'remove') {
      const gemId = String(body.gemId ?? '').trim();
      if (!GEM_ID.test(gemId)) return json({ error: 'Unknown stone' }, 400);

      if (action === 'remove') {
        const { data: live } = await admin
          .from('referral_redemptions')
          .select('id,code_id')
          .eq('deployment_id', deployment.id)
          .eq('buyer_profile_id', user.id)
          .eq('gem_id', gemId)
          .eq('status', 'pending')
          .maybeSingle();
        if (!live) return json({ error: 'No code is attached to this stone' }, 404);
        await admin
          .from('referral_redemptions')
          .update({ status: 'void' })
          .eq('id', live.id)
          .eq('status', 'pending');
        await admin
          .from('referral_codes')
          .update({ status: 'available' })
          .eq('id', live.code_id)
          .eq('status', 'reserved');
        return json({ ok: true });
      }

      const code = normalizeReferralCode(body.code);
      if (!code) return json({ error: 'That is not a Digital Carat referral code' }, 400);
      const wallets = await verifiedWallets(admin, user.id);
      if (!wallets.primary) return json({ error: 'Connect and verify a wallet first' }, 400);

      const { data: row, error: codeError } = await admin
        .from('referral_codes')
        .select('id,owner_wallet,value_usd,status,expires_at')
        .eq('deployment_id', deployment.id)
        .eq('code', code)
        .maybeSingle();
      if (codeError) throw codeError;
      if (!row) return json({ error: 'That code does not exist' }, 404);
      if (wallets.all.includes(String(row.owner_wallet))) {
        return json({ error: 'You cannot use your own code' }, 400);
      }
      if (new Date(String(row.expires_at)) < new Date()) {
        return json({ error: 'That code has expired' }, 409);
      }
      if (row.status !== 'available') return json({ error: 'That code is already in use' }, 409);

      // Codes apply to a live auction only; the sweep pays out when it settles to this buyer.
      const chain = operatorChain();
      const auction = (await chain.publicClient.readContract({
        address: chain.addresses.primarySale,
        abi: primarySaleAbi,
        functionName: 'auctions',
        args: [BigInt(gemId)],
      })) as readonly [boolean, boolean, bigint, bigint, ...unknown[]];
      const [exists, settled, , endTime] = auction;
      if (!exists || settled || endTime <= BigInt(Math.floor(Date.now() / 1000))) {
        return json({ error: 'This stone has no open auction' }, 409);
      }

      const { data: reserved } = await admin
        .from('referral_codes')
        .update({ status: 'reserved' })
        .eq('id', row.id)
        .eq('status', 'available')
        .select('id')
        .maybeSingle();
      if (!reserved) return json({ error: 'That code is already in use' }, 409);
      const { error: insertError } = await admin.from('referral_redemptions').insert({
        deployment_id: deployment.id,
        code_id: row.id,
        buyer_profile_id: user.id,
        buyer_wallet: wallets.primary,
        gem_id: gemId,
        value_usd: row.value_usd,
      });
      if (insertError) {
        await admin.from('referral_codes').update({ status: 'available' }).eq('id', row.id);
        if (insertError.code === '23505') {
          return json({ error: 'You already have a code on this stone' }, 409);
        }
        throw insertError;
      }
      await audit(user.id, 'rewards.code_applied', 'gem', gemId, { code });
      return json({ ok: true, code, valueUsd: row.value_usd, wallet: wallets.primary });
    }

    // Everything below is staff-only.
    const membership = await operationalMembership(admin, user.id, 'admin.correct');

    if (action === 'admin_list') {
      const { data: due, error } = await admin
        .from('referral_redemptions')
        .select(
          'id,gem_id::text,value_usd,buyer_wallet,settled_tx,settled_at,buyer_paid_tx,buyer_paid_at,owner_paid_tx,owner_paid_at,referral_codes(code,owner_wallet),profiles(email)',
        )
        .eq('deployment_id', deployment.id)
        .eq('status', 'earned')
        .order('settled_at', { ascending: false });
      if (error) throw error;
      const [{ data: codes }, { count: wins }, { data: state }] = await Promise.all([
        admin.from('referral_codes').select('status,value_usd').eq('deployment_id', deployment.id),
        admin
          .from('referral_wins')
          .select('winner_wallet', { count: 'exact', head: true })
          .eq('deployment_id', deployment.id),
        admin
          .from('referral_scan_state')
          .select('scanned_through,updated_at')
          .eq('deployment_id', deployment.id)
          .maybeSingle(),
      ]);
      const byStatus: Record<string, number> = {};
      for (const row of codes ?? [])
        byStatus[String(row.status)] = (byStatus[String(row.status)] ?? 0) + 1;
      return json({
        payouts: due ?? [],
        totals: { wins: wins ?? 0, codes: byStatus },
        sweep: state ?? null,
      });
    }

    if (action === 'admin_mark_paid') {
      const id = String(body.redemptionId ?? '');
      const side = body.side === 'owner' ? 'owner' : body.side === 'buyer' ? 'buyer' : null;
      const txHash = String(body.txHash ?? '').trim();
      if (!side) return json({ error: 'Say whether the buyer or the code owner was paid' }, 400);
      if (!TX_HASH.test(txHash)) return json({ error: 'Enter the payment transaction hash' }, 400);
      const { data, error } = await admin
        .from('referral_redemptions')
        .update({ [`${side}_paid_tx`]: txHash, [`${side}_paid_at`]: new Date().toISOString() })
        .eq('id', id)
        .eq('deployment_id', deployment.id)
        .eq('status', 'earned')
        .is(`${side}_paid_at`, null)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: 'Not found, or already marked paid' }, 409);
      await audit(user.id, 'rewards.payout_recorded', 'referral_redemption', id, {
        side,
        txHash,
        organizationId: membership.organizationId,
      });
      return json({ ok: true });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (error) {
    if (error instanceof MissingCapabilityError) return json({ error: 'Not found' }, 404);
    const message = safeErrorMessage(error, 'Rewards could not be loaded');
    return json({ error: message }, /session|authorization/i.test(message) ? 401 : 400);
  }
});
