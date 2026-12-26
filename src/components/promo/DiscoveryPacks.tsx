import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAccount } from 'wagmi';
import type { Address } from 'viem';
import { TxButton } from '@/components/tx/TxButton';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { Skeleton } from '@/components/ui/States';
import { gemLabel, gemTokenLabel, parseGemNumbers, resolveGemTokens } from '@/lib/gemNumbers';
import { packCardsHtml } from '@/lib/packCards';
import { dataService, tokenIdForGem } from '@/services';
import {
  cancelPackPool,
  drawPackPool,
  listPacksForAdmin,
  sealPackPool,
  type DrawState,
  type PackAdminView,
  type PackPool,
} from '@/services/offchain/packs';
import { kitClaimUrl } from '@/services/offchain/promo';

const QUERY_KEY = ['operations', 'packs'] as const;
const POLL_MS = 5_000;
const MAX_POLLS = 24;

/** Requests the draw and waits for Chainlink, which usually answers within a minute. */
async function drawAndWait(poolId: string): Promise<DrawState> {
  let state: DrawState = 'waiting';
  for (let poll = 0; poll < MAX_POLLS; poll += 1) {
    ({ state } = await drawPackPool(poolId));
    if (state === 'open' || state === 'cancelled') return state;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  return state;
}

/**
 * Discovery packs: seal a pool of stones into packs. Chainlink decides which
 * stone goes in which pack. The result is never shown before a pack is opened,
 * not even here; only the database holds the secret that decodes it.
 */
export function DiscoveryPacks() {
  const query = useQuery({ queryKey: QUERY_KEY, queryFn: listPacksForAdmin });
  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-[22px] font-medium tracking-[-0.02em] text-ink">
          Discovery packs
        </h2>
        <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
          Seal 2 to 50 stones into packs, one stone each. Chainlink draws which stone goes in which
          pack, and the result is not shown here until a pack is opened. Everyone can see the pool
          and its odds on the <Link to="/packs">packs page</Link>.
        </p>
        <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-amber">
          Packs are not on sale: there is no payment. Do not sell or give away packs publicly until
          a lawyer has confirmed the gambling and lottery rules for each country.
        </p>
      </div>
      {query.isLoading ? (
        <Skeleton className="h-[200px]" />
      ) : query.isError || !query.data ? (
        <Card className="p-5 text-[12.5px] text-ruby">
          {query.error instanceof Error ? query.error.message : 'The packs could not be loaded.'}
        </Card>
      ) : (
        <>
          {query.data.configured ? (
            <SealPool operatorWallet={query.data.operatorWallet as Address} />
          ) : (
            <Card className="p-5 text-[13px] text-ink-muted">
              The draw contract is not connected yet. Deploy PackDraw and set PACK_DRAW_ADDRESS,
              then reload this page.
            </Card>
          )}
          {query.data.pools.map((pool) => (
            <PoolCard key={pool.id} pool={pool} view={query.data} />
          ))}
        </>
      )}
    </section>
  );
}

interface Stone {
  gemId: bigint;
  tokenId: bigint;
}

function SealPool({ operatorWallet }: { operatorWallet: Address }) {
  const queryClient = useQueryClient();
  const { address } = useAccount();
  const [stones, setStones] = useState('');
  const [title, setTitle] = useState('Gemstone discovery pack');
  const [message, setMessage] = useState('');
  const [outside, setOutside] = useState<Stone[]>([]);
  const [sealed, setSealed] = useState<{ poolId: string; title: string; codes: string[] } | null>(
    null,
  );

  const draw = useMutation({
    mutationFn: drawAndWait,
    onSettled: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  const seal = useMutation({
    mutationFn: async () => {
      if (!address) throw new Error('Connect the wallet the stones come from first.');
      const gemIds = parseGemNumbers(stones);
      if (gemIds.length < 2) throw new Error('Enter at least two DGE numbers.');
      const resolved = await resolveGemTokens(gemIds, tokenIdForGem);
      const problem = resolved.find((stone) => stone.tokenId === undefined);
      if (problem) throw new Error(problem.problem ?? `${gemLabel(problem.gemId)} is not minted.`);
      const ready = resolved as Stone[];
      setOutside([]);
      const result = await sealPackPool({
        title: title.trim(),
        message: message.trim() || undefined,
        tokenIds: ready.map((stone) => stone.tokenId.toString()),
        depositedFrom: address,
      });
      if (result.refused?.length) {
        const refused = new Map(result.refused.map((row) => [row.tokenId, row.reason]));
        const reasonOf = (stone: Stone) => refused.get(stone.tokenId.toString());
        setOutside(ready.filter((stone) => reasonOf(stone)?.includes('operator escrow')));
        throw new Error(
          `Nothing was sealed. ${ready
            .filter((stone) => reasonOf(stone))
            .map((stone) => `${gemTokenLabel(stone.gemId, stone.tokenId)} is ${reasonOf(stone)}`)
            .join('; ')}.`,
        );
      }
      if (!result.poolId || !result.codes) throw new Error('The pool was not sealed. Try again.');
      return { poolId: result.poolId, title: title.trim(), codes: result.codes };
    },
    onSuccess: async (pool) => {
      setSealed(pool);
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      draw.mutate(pool.poolId);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    seal.mutate();
  }

  if (sealed) {
    return (
      <Card className="space-y-4 p-5">
        <h3 className="text-[15px] font-semibold text-ink">{sealed.codes.length} packs sealed</h3>
        <p className="text-[12.5px] leading-relaxed text-amber">
          Print the cards now. The codes are not stored and cannot be shown again. If you lose them,
          cancel the pool and seal a new one.
        </p>
        <PackCards title={sealed.title} codes={sealed.codes} />
        <Link
          to={`/packs/${sealed.poolId}`}
          className="block text-[13px] font-semibold text-emerald"
        >
          See the public page of this pool →
        </Link>
        <p role="status" className="text-[13px] text-ink-muted">
          {draw.isPending
            ? 'Waiting for the Chainlink random number. This usually takes under a minute.'
            : draw.data === 'open'
              ? 'The draw is done. The packs can be opened.'
              : draw.error instanceof Error
                ? `The draw did not finish: ${draw.error.message} Use “Continue the draw” below.`
                : 'Chainlink has not answered yet. Use “Continue the draw” below in a few minutes.'}
        </p>
        <Button variant="secondary" disabled={draw.isPending} onClick={() => setSealed(null)}>
          I have saved the cards
        </Button>
      </Card>
    );
  }

  return (
    <Card className="space-y-3 p-5">
      <h3 className="text-[15px] font-semibold text-ink">New pool</h3>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Stones (DGE numbers)"
          placeholder="DGE-14, DGE-15, DGE-16"
          value={stones}
          onChange={(event) => setStones(event.target.value)}
        />
        <Field
          label="Pool title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className="sm:col-span-2">
          <Field
            label="Message (optional)"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <p className="text-[11.5px] text-ink-dim">
            The stones must be in the operator escrow wallet. After sealing, the pool cannot be
            changed. The draw costs a few cents in ETH, paid by the operator wallet.
          </p>
          <Button type="submit" disabled={seal.isPending || !address || !stones.trim()}>
            {seal.isPending ? 'Sealing…' : 'Seal and draw'}
          </Button>
          {seal.error instanceof Error && (
            <p role="alert" className="text-[12px] text-ruby">
              {seal.error.message}
            </p>
          )}
        </div>
      </form>
      {outside.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {outside.map((stone) => (
            <TxButton
              key={stone.tokenId.toString()}
              size="sm"
              variant="secondary"
              action={() =>
                dataService.transferToken({ tokenId: stone.tokenId, to: operatorWallet })
              }
              pendingLabel={`Moving ${gemLabel(stone.gemId)}…`}
              doneLabel={`${gemLabel(stone.gemId)} moved`}
              telemetryFlow="pack_escrow"
            >
              Move {gemLabel(stone.gemId)} to escrow
            </TxButton>
          ))}
        </div>
      )}
    </Card>
  );
}

function PackCards({ title, codes }: { title: string; codes: string[] }) {
  function openSheet() {
    const html = packCardsHtml(
      title,
      codes.map((code) => ({ code, link: kitClaimUrl(code) })),
    );
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    window.open(url, '_blank', 'noopener');
    // Long enough for the new tab to load; the sheet holds secret codes.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  const text = codes.map((code, index) => `${index + 1}\t${code}\t${kitClaimUrl(code)}`).join('\n');
  return (
    <div className="space-y-3">
      <ol className="grid gap-x-6 gap-y-1 font-mono text-[12.5px] text-ink sm:grid-cols-2">
        {codes.map((code, index) => (
          <li key={code}>
            <span className="text-ink-dim">No. {index + 1}</span> {code}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={openSheet}>
          Open printable cards
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void navigator.clipboard?.writeText(text)}
        >
          Copy codes and links
        </Button>
      </div>
    </div>
  );
}

const STATUS_TEXT = {
  drawing: 'Waiting for the draw',
  open: 'Sealed, ready to open',
  finished: 'All packs opened',
  cancelled: 'Cancelled',
} as const;

function PoolCard({ pool, view }: { pool: PackPool; view: PackAdminView }) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  const draw = useMutation({ mutationFn: () => drawAndWait(pool.id), onSettled: refresh });
  const cancel = useMutation({
    mutationFn: (reason: string) => cancelPackPool(pool.id, reason),
    onSuccess: refresh,
  });
  const claims = view.claims.filter((claim) => claim.poolId === pool.id);
  const gemOf = new Map(pool.stones.map((stone) => [stone.tokenId, stone.gemId]));
  const error = draw.error ?? cancel.error;

  function askToCancel() {
    const reason = window.prompt(
      'Cancel this pool? Unopened packs stop working for good and their stones are freed. ' +
        'The reason is shown publicly:',
    );
    if (reason?.trim()) cancel.mutate(reason.trim());
  }

  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to={`/packs/${pool.id}`} className="text-[14px] font-semibold text-ink">
            {pool.title}
          </Link>
          <p className="mt-0.5 text-[12px] text-ink-muted">
            {STATUS_TEXT[pool.status]} · {pool.opened} of {pool.packs} opened ·{' '}
            {pool.stones.map((stone) => gemLabel(stone.gemId)).join(', ')}
          </p>
        </div>
        <div className="flex gap-2">
          {pool.status === 'drawing' && (
            <Button size="sm" disabled={draw.isPending} onClick={() => draw.mutate()}>
              {draw.isPending ? 'Drawing…' : 'Continue the draw'}
            </Button>
          )}
          {(pool.status === 'drawing' || pool.status === 'open') && (
            <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={askToCancel}>
              Cancel pool
            </Button>
          )}
        </div>
      </div>
      {claims.length > 0 && (
        <ul className="space-y-1 border-t border-line/[0.06] pt-3 text-[12.5px] text-ink-soft">
          {claims.map((claim) => (
            <li key={claim.tokenId}>
              {gemTokenLabel(gemOf.get(claim.tokenId), claim.tokenId)} → {claim.email}
            </li>
          ))}
        </ul>
      )}
      {error instanceof Error && <p className="text-[12px] text-ruby">{error.message}</p>}
    </Card>
  );
}
