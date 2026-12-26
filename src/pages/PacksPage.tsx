import { useMemo, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQueries, useQuery } from '@tanstack/react-query';
import { keccak256 } from 'viem';
import { GemThumb } from '@/components/gem/GemThumb';
import { PackPicker } from '@/components/packs/PackPicker';
import { SealedPack } from '@/components/packs/SealedPack';
import { Card } from '@/components/ui/Card';
import { StatTile } from '@/components/ui/StatTile';
import { StatusBadge, type StatusTone } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { explorerAddressUrl, explorerTxUrl } from '@/config/chains';
import { qk } from '@/hooks/useData';
import { fmtUsd, shortenAddress } from '@/lib/format';
import { gemLabel } from '@/lib/gemNumbers';
import { oddsLabel, openedAgo, poolStats, valueBands } from '@/lib/packStats';
import { dataService } from '@/services';
import { listPackPools, type PackPool, type PackPoolStatus } from '@/services/offchain/packs';
import { verifyRevealedPool } from '../../supabase/functions/_shared/packs';

const STATUS: Record<PackPoolStatus, { label: string; tone: StatusTone }> = {
  drawing: { label: 'Waiting for the random draw', tone: 'warning' },
  open: { label: 'Packs sealed', tone: 'success' },
  finished: { label: 'All packs opened', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
};

/**
 * Discovery packs. `/packs` lists the pools; `/packs/:poolId` shows every stone
 * a pack can hold, the odds, and the proof of the draw.
 *
 * In the menu for everyone. Kept out of search while packs are not on sale.
 */
export default function PacksPage() {
  const { poolId } = useParams();
  const query = useQuery({ queryKey: ['packs'], queryFn: listPackPools, staleTime: 30_000 });

  if (query.isLoading) return <Skeleton className="h-[420px]" />;
  if (query.isError || !query.data) {
    return <ErrorState message="The packs could not be loaded. Reload the page to try again." />;
  }
  if (poolId) {
    const pool = query.data.find((candidate) => candidate.id === poolId);
    return pool ? (
      <PoolDetail pool={pool} />
    ) : (
      <EmptyState title="Pool not found" hint="Check the link and try again." />
    );
  }
  if (query.data.length === 0) {
    return <EmptyState title="No discovery packs yet" hint="Sealed pools will appear here." />;
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {query.data.map((pool) => (
        <Link key={pool.id} to={`/packs/${pool.id}`} className="block">
          <Card className="flex h-full flex-col items-center gap-4 p-6 text-center">
            <SealedPack />
            <div className="font-display text-[18px] font-medium text-ink">{pool.title}</div>
            <StatusBadge tone={STATUS[pool.status].tone} dot>
              {STATUS[pool.status].label}
            </StatusBadge>
            <p className="text-[12.5px] text-ink-muted">
              {pool.packs - pool.opened} of {pool.packs} packs unopened
            </p>
            <span className="text-[13px] font-semibold text-emerald">
              {pool.status === 'open' ? 'Choose a pack →' : 'See the pool →'}
            </span>
          </Card>
        </Link>
      ))}
    </div>
  );
}

function PoolDetail({ pool }: { pool: PackPool }) {
  const gems = useQueries({
    queries: pool.stones.map((stone) => ({
      queryKey: qk.gem(stone.gemId),
      queryFn: () => dataService.getGem(BigInt(stone.gemId)),
    })),
  });
  const live = pool.status === 'open' || pool.status === 'drawing';
  const remaining = pool.packs - pool.opened;
  // While packs are unopened the figures cover what can still be won.
  const values = pool.stones.flatMap((stone, index) =>
    live && stone.opened ? [] : [gems[index].data?.value ?? undefined],
  );
  const stats = poolStats(values);
  // Display order only: the proof below uses the committed order of `pool.stones`.
  const stones = pool.stones
    .map((stone, index) => ({ ...stone, gem: gems[index].data }))
    .sort((a, b) => (b.gem?.value ?? 0) - (a.gem?.value ?? 0));
  const justOpened = stones
    .filter((stone) => stone.openedAt)
    .sort((a, b) => b.openedAt!.localeCompare(a.openedAt!))
    .slice(0, 8);

  return (
    <div className="space-y-6">
      <header>
        <Link to="/packs" className="text-[12px] text-emerald hover:underline">
          ← All pools
        </Link>
        <Card className="dc-facet-border mt-3 grid items-center gap-6 p-6 sm:grid-cols-[200px_1fr] sm:p-8">
          <SealedPack opened={pool.status === 'finished'} />
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display text-[26px] font-medium tracking-[-0.03em] text-ink">
                {pool.title}
              </h2>
              <StatusBadge tone={STATUS[pool.status].tone} dot>
                {STATUS[pool.status].label}
              </StatusBadge>
            </div>
            <p className="max-w-2xl text-[13.5px] leading-relaxed text-ink-muted">
              Each pack holds one of the stones below. Which one is decided by a random draw, and it
              stays hidden until the pack is opened. A pack can hold a stone worth less than the
              average.
            </p>
            {pool.message && (
              <p className="max-w-2xl text-[13.5px] text-ink-soft">{pool.message}</p>
            )}
            {pool.status === 'cancelled' && (
              <p className="text-[13px] text-ruby">
                This pool was cancelled: {pool.cancelReason} Packs that were not opened no longer
                work.
              </p>
            )}
          </div>
        </Card>
      </header>

      {live && <PackPicker pool={pool} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label={live ? 'Packs unopened' : 'Packs opened'}
          value={`${live ? remaining : pool.opened} of ${pool.packs}`}
        />
        <StatTile
          label={live ? 'Value still in packs' : 'Value of the pool'}
          value={stats ? fmtUsd(stats.total) : '—'}
        />
        <StatTile
          label="Average stone"
          value={stats ? fmtUsd(stats.mean) : '—'}
          hint={
            !stats
              ? undefined
              : stats.lowest === stats.highest
                ? 'Every stone has the same value'
                : `${stats.above} above, ${stats.below} below`
          }
        />
        <StatTile
          label={live ? 'Chance of each stone' : 'Value range'}
          value={
            live
              ? oddsLabel(remaining)
              : stats
                ? `${fmtUsd(stats.lowest)}–${fmtUsd(stats.highest)}`
                : '—'
          }
        />
      </div>

      {live && <Distribution values={values} />}

      {justOpened.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-[15px] font-semibold text-ink">Just opened</h3>
          <ul className="flex gap-3 overflow-x-auto pb-2">
            {justOpened.map((stone) => (
              <li key={stone.tokenId} className="w-[132px] flex-none">
                <Link to={`/gem/${stone.gemId}`}>
                  {stone.gem ? (
                    <GemThumb
                      gem={stone.gem}
                      height={96}
                      rounded="rounded-[4px]"
                      showTag={false}
                      showCarat={false}
                    />
                  ) : (
                    <Skeleton className="h-[96px]" />
                  )}
                  <div className="mt-1.5 truncate text-[12px] font-semibold text-ink">
                    {stone.gem?.valueFmt ?? gemLabel(stone.gemId)}
                  </div>
                  <div className="text-[11px] text-ink-dim">{openedAgo(stone.openedAt!)}</div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <h3 className="text-[15px] font-semibold text-ink">
          Every stone in this pool, most valuable first
        </h3>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {stones.map((stone) => {
            const { gem } = stone;
            return (
              <Link key={stone.tokenId} to={`/gem/${stone.gemId}`}>
                <Card className="overflow-hidden p-0">
                  <div className={stone.opened ? 'opacity-50' : undefined}>
                    {gem ? (
                      <GemThumb gem={gem} height={150} rounded="rounded-none" />
                    ) : (
                      <Skeleton className="h-[150px]" />
                    )}
                  </div>
                  <div className="space-y-1 p-3.5">
                    <div className="truncate text-[13px] font-semibold text-ink">
                      {gem?.name ?? gemLabel(stone.gemId)}
                    </div>
                    <div className="flex items-center justify-between text-[12px] text-ink-muted">
                      <span className="font-mono">{gemLabel(stone.gemId)}</span>
                      <span>{gem?.valueFmt ?? '—'}</span>
                    </div>
                    <div className="text-[11.5px] text-ink-dim">
                      {stone.opened
                        ? 'Found in a pack'
                        : live
                          ? 'Still in a pack'
                          : 'Returned to Digital Carat'}
                    </div>
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
        <p className="text-[11.5px] text-ink-dim">
          Values are Digital Carat&apos;s approved valuations in US dollars, not a price you can
          always resell at.
        </p>
      </section>

      <DrawProof pool={pool} />
    </div>
  );
}

/** The chance of each value range, over the packs still sealed. */
function Distribution({ values }: { values: ReadonlyArray<number | undefined> }) {
  const bands = valueBands(values);
  if (bands.length === 0) return null;
  return (
    <section className="space-y-3">
      <h3 className="text-[15px] font-semibold text-ink">What a pack is likely to hold</h3>
      <Card className="divide-y divide-line/[0.06] px-5 py-1">
        {bands.map((band) => (
          <div
            key={band.low}
            className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 py-3 sm:grid-cols-[150px_1fr_130px]"
          >
            <span className="text-[13px] font-semibold text-ink">
              {band.low === band.high
                ? fmtUsd(band.low)
                : `${fmtUsd(band.low)}–${fmtUsd(band.high)}`}
            </span>
            <span
              aria-hidden
              className="order-last col-span-2 h-1.5 overflow-hidden rounded-full bg-line/[0.08] sm:order-none sm:col-span-1"
            >
              <span
                className="block h-full rounded-full bg-emerald"
                style={{ width: `${band.percent}%` }}
              />
            </span>
            <span className="text-right text-[12.5px] text-ink-muted">
              {band.percent}% · {band.count} {band.count === 1 ? 'stone' : 'stones'}
            </span>
          </div>
        ))}
      </Card>
      <p className="text-[11.5px] text-ink-dim">
        Counted from the packs still sealed, and updated each time one is opened.
      </p>
    </section>
  );
}

function ProofRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 border-t border-line/[0.06] py-2.5 sm:grid-cols-[180px_1fr] sm:gap-4">
      <dt className="text-[12px] text-ink-muted">{label}</dt>
      <dd className="break-all font-mono text-[11.5px] text-ink-soft">{children}</dd>
    </div>
  );
}

function DrawProof({ pool }: { pool: PackPool }) {
  const { proof } = pool;
  const checked = useMemo(() => {
    if (!proof.secret || !proof.packHashes || !proof.seed) return null;
    try {
      return verifyRevealedPool((data) => keccak256(data), {
        chainId: proof.chainId,
        drawContract: proof.drawContract,
        nft: proof.nft,
        tokenIds: pool.stones.map((stone) => stone.tokenId),
        packHashes: proof.packHashes,
        secretHash: proof.secretHash,
        commitment: proof.commitment,
        seed: proof.seed,
        secret: proof.secret,
      });
    } catch {
      return { secretMatches: false, commitmentMatches: false, order: null };
    }
  }, [pool, proof]);

  return (
    <Card className="p-5">
      <h3 className="text-[15px] font-semibold text-ink">How the draw is proven fair</h3>
      <ol className="mt-3 max-w-2xl list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-ink-muted">
        <li>
          Before the draw, the list of stones and packs was locked on Arbitrum as a fingerprint. It
          cannot be changed afterwards.
        </li>
        <li>
          Chainlink, an independent service, then supplied one random number. Digital Carat cannot
          choose it, predict it or ask for another one for the same pool.
        </li>
        <li>
          That number, mixed with a secret kept on our server, decides which stone is in which pack.
          The secret was locked in the same fingerprint, so it cannot be changed after the draw. It
          stops anyone working out what an unopened pack holds.
        </li>
        <li>
          When no pack is left to open, the secret is published here and your browser checks the
          whole draw again.
        </li>
      </ol>
      <dl className="mt-4">
        <ProofRow label="Fingerprint of the pool">{proof.commitment}</ProofRow>
        <ProofRow label="Draw contract">
          <a
            className="text-emerald hover:underline"
            href={explorerAddressUrl(proof.drawContract)}
            target="_blank"
            rel="noreferrer"
          >
            {proof.drawContract} ↗
          </a>
        </ProofRow>
        {proof.requestTxHash && (
          <ProofRow label="Draw request">
            <a
              className="text-emerald hover:underline"
              href={explorerTxUrl(proof.requestTxHash)}
              target="_blank"
              rel="noreferrer"
            >
              {shortenAddress(proof.requestTxHash, 10)} ↗
            </a>
          </ProofRow>
        )}
        <ProofRow label="Chainlink random number">{proof.seed ?? 'Not drawn yet'}</ProofRow>
        <ProofRow label="Secret">
          {proof.secret ?? 'Published when no pack is left to open'}
        </ProofRow>
      </dl>
      {checked && (
        <div className="mt-4 space-y-3">
          <StatusBadge tone={checked.order ? 'success' : 'danger'} dot>
            {checked.order
              ? 'Checked in your browser: the draw is genuine'
              : 'The published data does not match the fingerprint'}
          </StatusBadge>
          {checked.order && (
            <p className="text-[12.5px] leading-relaxed text-ink-muted">
              {checked.order
                .map((stone, pack) => `Pack ${pack + 1}: ${gemLabel(pool.stones[stone].gemId)}`)
                .join(' · ')}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
