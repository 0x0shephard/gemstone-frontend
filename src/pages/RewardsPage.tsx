import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { inputClass } from '@/components/ui/Field';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { explorerTxUrl } from '@/config/chains';
import { shortenAddress } from '@/lib/format';
import { gemLabel } from '@/lib/gemNumbers';
import { useAuth } from '@/providers/AuthProvider';
import { useOperationsAccess } from '@/hooks/useOperationsAccess';
import {
  loadMyRewards,
  loadRewardsAdmin,
  markRewardPaid,
  type RewardPayout,
} from '@/services/offchain/rewards';

/**
 * Auction Rewards. Winners receive referral codes for every auction they win;
 * a buyer who wins with a code gets its value back, and the code's owner earns
 * the same. Admins see the payouts due and record each payment.
 */
export default function RewardsPage() {
  const { user, loading } = useAuth();
  const { has } = useOperationsAccess();
  if (loading) return <Skeleton className="h-[420px]" />;
  if (!user) {
    return (
      <EmptyState
        title="Sign in to see your rewards"
        hint="Win an auction to receive referral codes you can share."
        action={
          <Link to="/login">
            <Button>Sign in</Button>
          </Link>
        }
      />
    );
  }
  return (
    <div className="space-y-8">
      <MyRewards />
      {has('admin.correct') && <Payouts />}
    </div>
  );
}

const usd = (value: number) => `$${value.toLocaleString()}`;
const day = (value: string) => new Date(value).toLocaleDateString();

function MyRewards() {
  const query = useQuery({ queryKey: ['rewards', 'mine'], queryFn: loadMyRewards });
  const [copied, setCopied] = useState<string>();
  if (query.isLoading) return <Skeleton className="h-[320px]" />;
  if (query.isError || !query.data) {
    return (
      <ErrorState
        message={
          query.error instanceof Error ? query.error.message : 'Rewards could not be loaded.'
        }
      />
    );
  }
  const { codes, credit, applied } = query.data;
  const shareable = codes.filter((row) => row.status === 'available' && !row.expired);

  function share(code: string) {
    const text = `Use my Digital Carat referral code ${code} when you bid on a gemstone auction at ${window.location.origin}/auctions and get money back if you win.`;
    void navigator.clipboard?.writeText(text);
    setCopied(code);
  }

  return (
    <div className="space-y-6">
      <header>
        <h2 className="font-display text-[24px] font-medium tracking-[-0.03em] text-ink">
          Your rewards
        </h2>
        <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
          Every auction you win gives you referral codes: one for your first win, two for your
          second, and so on. When someone wins an auction with your code, they get its value back
          and you earn the same as credit. Digital Carat pays both in USDC.
        </p>
      </header>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-[11px] uppercase tracking-[0.12em] text-ink-dim">Codes to share</div>
          <div className="mt-1.5 font-display text-[26px] text-ink">{shareable.length}</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] uppercase tracking-[0.12em] text-ink-dim">Credit earned</div>
          <div className="mt-1.5 font-display text-[26px] text-ink">{usd(credit.earnedUsd)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] uppercase tracking-[0.12em] text-ink-dim">Paid to you</div>
          <div className="mt-1.5 font-display text-[26px] text-ink">{usd(credit.paidUsd)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] uppercase tracking-[0.12em] text-ink-dim">
            Awaiting payment
          </div>
          <div className="mt-1.5 font-display text-[26px] text-ink">
            {usd(credit.earnedUsd - credit.paidUsd)}
          </div>
        </Card>
      </section>

      <Card className="p-5">
        <h3 className="text-[14px] font-semibold text-ink">Your codes</h3>
        {codes.length === 0 ? (
          <p className="mt-2 text-[12.5px] text-ink-muted">
            You have no codes yet. Win an auction to receive your first.
          </p>
        ) : (
          <table className="mt-3 w-full text-left text-[12.5px]">
            <thead className="text-ink-dim">
              <tr>
                <th className="py-1 font-medium">Code</th>
                <th className="py-1 font-medium">Value</th>
                <th className="py-1 font-medium">Status</th>
                <th className="py-1 font-medium">Valid until</th>
                <th className="py-1" />
              </tr>
            </thead>
            <tbody className="text-ink-soft">
              {codes.map((row) => (
                <tr key={row.id} className="border-t border-line/[0.06]">
                  <td className="py-1.5 font-mono text-ink">{row.code}</td>
                  <td className="py-1.5">{usd(row.value_usd)}</td>
                  <td className="py-1.5">
                    {row.expired
                      ? 'Expired'
                      : row.status === 'available'
                        ? 'Ready to share'
                        : row.status === 'reserved'
                          ? 'In use on a bid'
                          : 'Redeemed'}
                  </td>
                  <td className="py-1.5">{day(row.expires_at)}</td>
                  <td className="py-1.5 text-right">
                    {row.status === 'available' && !row.expired && (
                      <Button size="sm" variant="ghost" onClick={() => share(row.code)}>
                        {copied === row.code ? 'Copied' : 'Copy invite'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {applied.length > 0 && (
        <Card className="p-5">
          <h3 className="text-[14px] font-semibold text-ink">Codes you used</h3>
          <table className="mt-3 w-full text-left text-[12.5px]">
            <tbody className="text-ink-soft">
              {applied.map((row) => (
                <tr key={row.id} className="border-t border-line/[0.06]">
                  <td className="py-1.5 font-mono">{row.referral_codes?.code}</td>
                  <td className="py-1.5">{gemLabel(row.gem_id)}</td>
                  <td className="py-1.5">
                    {row.status === 'pending'
                      ? 'Attached to your bid'
                      : row.status === 'void'
                        ? 'Not used'
                        : row.buyer_paid_at
                          ? `${usd(row.value_usd)} paid to you`
                          : `You won: ${usd(row.value_usd)} on its way`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

function Payouts() {
  const query = useQuery({ queryKey: ['rewards', 'admin'], queryFn: loadRewardsAdmin });
  if (query.isLoading) return <Skeleton className="h-[240px]" />;
  if (query.isError || !query.data) {
    return (
      <ErrorState
        message={
          query.error instanceof Error ? query.error.message : 'Payouts could not be loaded.'
        }
      />
    );
  }
  const { payouts, totals, sweep } = query.data;
  const unpaid = payouts.reduce(
    (sum, row) =>
      sum + (row.buyer_paid_at ? 0 : row.value_usd) + (row.owner_paid_at ? 0 : row.value_usd),
    0,
  );

  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-[22px] font-medium tracking-[-0.02em] text-ink">
          Payouts due (admins)
        </h2>
        <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
          Each referral win owes the buyer a rebate and the code owner a credit of the same value.
          Pay them in USDC from the Safe on Arbitrum One, then record the transaction here.{' '}
          {totals.wins} auction wins counted; codes{' '}
          {Object.entries(totals.codes)
            .map(([status, count]) => `${status} ${count}`)
            .join(', ') || 'none yet'}
          . Outstanding: {usd(unpaid)}.
          {sweep && ` Last checked ${new Date(sweep.updated_at).toLocaleString()}.`}
        </p>
      </div>
      {payouts.length === 0 ? (
        <Card className="p-5 text-[12.5px] text-ink-muted">No referral wins yet.</Card>
      ) : (
        payouts.map((row) => <PayoutRow key={row.id} row={row} />)
      )}
    </section>
  );
}

function PayoutRow({ row }: { row: RewardPayout }) {
  const owner = row.referral_codes?.owner_wallet ?? '';
  return (
    <Card className="space-y-3 p-4 text-[12.5px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-ink">
          {gemLabel(row.gem_id)} · code{' '}
          <span className="font-mono">{row.referral_codes?.code}</span> · ${row.value_usd} each
        </div>
        {row.settled_tx && (
          <a
            href={explorerTxUrl(row.settled_tx)}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-[11.5px] text-emerald hover:underline"
          >
            settled {shortenAddress(row.settled_tx, 6)} ↗
          </a>
        )}
      </div>
      <PaySide
        label={`Rebate to buyer ${row.profiles?.email ?? ''}`}
        wallet={row.buyer_wallet}
        amount={row.value_usd}
        paidTx={row.buyer_paid_tx}
        redemptionId={row.id}
        side="buyer"
      />
      <PaySide
        label="Credit to code owner"
        wallet={owner}
        amount={row.value_usd}
        paidTx={row.owner_paid_tx}
        redemptionId={row.id}
        side="owner"
      />
    </Card>
  );
}

function PaySide({
  label,
  wallet,
  amount,
  paidTx,
  redemptionId,
  side,
}: {
  label: string;
  wallet: string;
  amount: number;
  paidTx: string | null;
  redemptionId: string;
  side: 'buyer' | 'owner';
}) {
  const queryClient = useQueryClient();
  const [tx, setTx] = useState('');
  const mark = useMutation({
    mutationFn: () => markRewardPaid(redemptionId, side, tx.trim()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rewards', 'admin'] }),
  });
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-line/[0.06] pt-3">
      <div className="min-w-[220px] flex-1">
        <div className="text-ink-soft">{label}</div>
        <div className="font-mono text-[11.5px] text-ink-dim">
          {usd(amount)} USDC to {wallet}
        </div>
      </div>
      {paidTx ? (
        <a href={explorerTxUrl(paidTx)} target="_blank" rel="noreferrer">
          <StatusBadge tone="success" dot>
            Paid ↗
          </StatusBadge>
        </a>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            mark.mutate();
          }}
        >
          <input
            className={inputClass}
            placeholder="Payment tx hash 0x…"
            aria-label="Payment transaction hash"
            value={tx}
            onChange={(event) => setTx(event.target.value)}
          />
          <Button type="submit" size="sm" disabled={!tx.trim() || mark.isPending}>
            Mark paid
          </Button>
        </form>
      )}
      {mark.error instanceof Error && (
        <p className="w-full text-[11.5px] text-ruby">{mark.error.message}</p>
      )}
    </div>
  );
}
