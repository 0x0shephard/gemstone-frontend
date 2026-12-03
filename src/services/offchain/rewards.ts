import { invokeEdgeFunction } from './invoke';

export interface RewardCode {
  id: string;
  code: string;
  value_usd: number;
  status: 'available' | 'reserved' | 'redeemed';
  expires_at: string;
  created_at: string;
  issued_for_gem: string;
  expired: boolean;
}

export interface AppliedCode {
  id: string;
  gem_id: string;
  value_usd: number;
  status: 'pending' | 'earned' | 'void';
  buyer_paid_at: string | null;
  created_at: string;
  referral_codes: { code: string } | null;
}

export interface MyRewards {
  codes: RewardCode[];
  credit: { earnedUsd: number; paidUsd: number };
  applied: AppliedCode[];
}

export interface RewardPayout {
  id: string;
  gem_id: string;
  value_usd: number;
  buyer_wallet: string;
  settled_tx: string | null;
  settled_at: string | null;
  buyer_paid_tx: string | null;
  buyer_paid_at: string | null;
  owner_paid_tx: string | null;
  owner_paid_at: string | null;
  referral_codes: { code: string; owner_wallet: string } | null;
  profiles: { email: string | null } | null;
}

export interface RewardsAdminView {
  payouts: RewardPayout[];
  totals: { wins: number; codes: Record<string, number> };
  sweep: { scanned_through: string; updated_at: string } | null;
}

export const loadMyRewards = () => invokeEdgeFunction<MyRewards>('v1-rewards', { action: 'mine' });

export const applyReferralCode = (gemId: bigint, code: string) =>
  invokeEdgeFunction<{ ok: true; code: string; valueUsd: number }>('v1-rewards', {
    action: 'apply',
    gemId: gemId.toString(),
    code,
  });

export const removeReferralCode = (gemId: bigint) =>
  invokeEdgeFunction<{ ok: true }>('v1-rewards', { action: 'remove', gemId: gemId.toString() });

export const loadRewardsAdmin = () =>
  invokeEdgeFunction<RewardsAdminView>('v1-rewards', { action: 'admin_list' });

export const markRewardPaid = (redemptionId: string, side: 'buyer' | 'owner', txHash: string) =>
  invokeEdgeFunction<{ ok: true }>('v1-rewards', {
    action: 'admin_mark_paid',
    redemptionId,
    side,
    txHash,
  });
