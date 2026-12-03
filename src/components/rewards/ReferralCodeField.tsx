import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { inputClass } from '@/components/ui/Field';
import { useAuth } from '@/providers/AuthProvider';
import { applyReferralCode, loadMyRewards, removeReferralCode } from '@/services/offchain/rewards';

/**
 * Optional referral code on a bid. If this buyer wins the stone, they are paid
 * the code's value back and the code's owner earns the same as credit (Auction
 * Rewards). Attaching a code changes nothing on-chain and never affects the
 * bid itself.
 */
export function ReferralCodeField({ gemId }: { gemId: bigint }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const mine = useQuery({
    queryKey: ['rewards', 'mine'],
    queryFn: loadMyRewards,
    enabled: Boolean(user),
    staleTime: 60_000,
  });
  const attached = mine.data?.applied.find(
    (row) => row.gem_id === gemId.toString() && row.status === 'pending',
  );
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['rewards', 'mine'] });
  const apply = useMutation({
    mutationFn: () => applyReferralCode(gemId, code),
    onSuccess: async () => {
      setCode('');
      await refresh();
    },
  });
  const remove = useMutation({ mutationFn: () => removeReferralCode(gemId), onSuccess: refresh });
  const error = apply.error ?? remove.error;

  if (!user) return null;

  return (
    <div className="rounded-[4px] border border-line/[0.08] bg-panel p-3">
      <div className="text-[12px] font-medium text-ink-muted">Referral code (optional)</div>
      {attached ? (
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[12.5px]">
          <span className="text-ink-soft">
            <span className="font-mono text-ink">{attached.referral_codes?.code}</span> attached: $
            {attached.value_usd} back if you win this stone.
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Remove
          </Button>
        </div>
      ) : (
        <form
          className="mt-1.5 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            apply.mutate();
          }}
        >
          <input
            className={inputClass}
            placeholder="DC-XXXXXX"
            autoCapitalize="characters"
            aria-label="Referral code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={!code.trim() || apply.isPending}
          >
            {apply.isPending ? 'Checking…' : 'Apply'}
          </Button>
        </form>
      )}
      {error instanceof Error && <p className="mt-1.5 text-[11.5px] text-ruby">{error.message}</p>}
      <p className="mt-1.5 text-[11px] leading-relaxed text-ink-dim">
        You bid as normal. If you win, Digital Carat pays the code&apos;s value back to your wallet
        in USDC after settlement.
      </p>
    </div>
  );
}
