import { useRef, useState } from 'react';
import type { DecoratedGem, PaymentAsset } from '@/services/types';
import { Modal } from '@/components/ui/Modal';
import { Field, inputClass } from '@/components/ui/Field';
import { TxButton } from '@/components/tx/TxButton';
import { PaymentAssetSelector } from '@/components/payment/PaymentAssetSelector';
import { ReserveStatus } from '@/components/gem/ReserveStatus';
import { ModalGemHeader, SummaryRow, assetAmountPreview } from './parts';
import { dataService } from '@/services';
import {
  directSwapOwner,
  purchaseQuote,
  reserveShortfallUsd,
  swapReserveEligible,
  swapUnavailableReason,
  redemptionReserveEligible,
} from '@/lib/gem';
import { parseUsdInput } from '@/lib/units';
import { fmtUsd } from '@/lib/format';
import { useAuctions, useBidSummaries, useGems, useProfile, useRedemptions } from '@/hooks/useData';
import { WinningBid } from '@/components/gem/WinningBid';
import { MIN_BID_INCREMENT_USD, minimumBidUsd } from '@/lib/auctionBid';
import {
  BID_HEADROOM_BPS,
  PURCHASE_SLIPPAGE_BPS,
  bidWithinHeadroom,
  headroomPercent,
  suggestedBidUsd,
  usdInputString,
} from '@/lib/slippage';
import { contractAddresses, giftOperatorAddress, NATIVE_ASSET } from '@/config/contracts';
import { formatUnits, keccak256, toHex, zeroHash } from 'viem';
import { useAccount } from 'wagmi';
import { env } from '@/config/env';
import { createRedemptionCommitment } from '@/services/offchain/workflows';
import {
  getRedemptionWorkflow,
  redemptionFulfillmentDetails,
  redemptionFulfillmentIsValid,
  type RedemptionWorkflow,
} from '@/services/offchain/redemptions';
import { RedemptionReceipt } from '@/components/redemption/RedemptionReceipt';
import { ReferralCodeField } from '@/components/rewards/ReferralCodeField';
import {
  clearOperationIdempotencyKey,
  markRedemptionOnchainRequested,
  operationIdempotencyKey,
} from '@/services/offchain/operations';

interface BaseModalProps {
  gem: DecoratedGem;
  open: boolean;
  onClose: () => void;
}

function ApprovalNote({ asset }: { asset?: PaymentAsset }) {
  if (!asset || asset.isNative) return null;
  return (
    <p className="text-[11.5px] text-ink-dim">
      {asset.symbol} is an ERC-20 — you&apos;ll approve the allowance before the transfer. Native
      ETH needs no approval.
    </p>
  );
}

/** Shown when a bid sits so close to its minimum that a price tick can reject it. */
function HeadroomWarning({ suggestedFmt }: { suggestedFmt?: string }) {
  return (
    <p className="text-[11.5px] leading-relaxed text-amber">
      This is within {headroomPercent(BID_HEADROOM_BPS)} of the minimum. If the payment asset&apos;s
      price dips before the bid confirms, the contract rejects it as too low and nothing is taken.
      {suggestedFmt ? ` Bidding ${suggestedFmt} or more avoids that.` : ''}
    </p>
  );
}

/* ------------------------------ Bid ------------------------------ */
export function BidModal({ gem, open, onClose }: BaseModalProps) {
  const [asset, setAsset] = useState<PaymentAsset>();
  const { data: auctions } = useAuctions();
  const auction = auctions?.find((candidate) => candidate.gem.gemId === gem.gemId);
  const minimumUsd = auction ? minimumBidUsd(auction) : undefined;
  /*
   * A bid's escrow is the bid, so nothing is added to it silently. Instead the
   * field starts at the minimum plus a small, visible headroom: a bid sent at
   * exactly the minimum is rejected (`BidTooLow`) by any downward price tick
   * between the quote and the block.
   */
  const suggestedUsd = minimumUsd === undefined ? undefined : suggestedBidUsd(minimumUsd);
  // Undefined until the bidder types, so the suggestion fills in once the
  // auction has loaded instead of being fixed at whatever was known on open.
  const [typed, setTyped] = useState<string>();
  const amount = typed ?? (suggestedUsd === undefined ? '' : usdInputString(suggestedUsd));
  // Parsed exactly from the string, never via a float: the figure that goes
  // on-chain has to be the figure that was typed.
  const saleAmountUsd = parseUsdInput(amount);
  const saleUsd = Number(amount) || 0;
  const shortfall = reserveShortfallUsd(gem);
  const total = saleUsd + shortfall;
  const minimumFmt =
    minimumUsd === undefined ? undefined : fmtUsd(Number(formatUnits(minimumUsd, 18)));
  const suggestedFmt =
    suggestedUsd === undefined ? undefined : fmtUsd(Number(formatUnits(suggestedUsd, 18)));
  const belowMinimum =
    saleAmountUsd !== null && minimumUsd !== undefined && saleAmountUsd < minimumUsd;
  const tight =
    saleAmountUsd !== null &&
    minimumUsd !== undefined &&
    bidWithinHeadroom(saleAmountUsd, minimumUsd);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Place a bid"
      subtitle="Highest bid wins at auction close."
    >
      <ModalGemHeader gem={gem} />
      {auction && (
        <div className="rounded-[4px] border border-line/[0.08] bg-panel p-3">
          <SummaryRow
            label="Current top bid"
            value={auction.highestBidder ? auction.highestBidFmt : 'No bids yet'}
          />
          <SummaryRow label="Minimum bid" value={minimumFmt ?? '—'} />
          {suggestedFmt && (
            <SummaryRow
              label={`Suggested (minimum + ${headroomPercent(BID_HEADROOM_BPS)})`}
              value={suggestedFmt}
            />
          )}
        </div>
      )}
      <Field
        label="Bid amount (USD)"
        inputMode="decimal"
        placeholder={suggestedFmt ? `${suggestedFmt} or more` : '0'}
        value={amount}
        onChange={(e) => setTyped(e.target.value)}
        error={
          belowMinimum
            ? `Bid at least ${minimumFmt}; ${suggestedFmt} leaves room for price moves. The reserve top-up is added on top.`
            : undefined
        }
      />
      {tight && !belowMinimum && <HeadroomWarning suggestedFmt={suggestedFmt} />}
      <div>
        <span className="mb-1.5 block text-[12px] font-medium text-ink-muted">Payment asset</span>
        <PaymentAssetSelector value={asset?.address} onChange={setAsset} />
        {saleUsd > 0 && (
          <p className="mt-1.5 font-mono text-[11.5px] text-ink-dim">
            {assetAmountPreview(total, asset)}
          </p>
        )}
      </div>
      {saleUsd > 0 && (
        <div className="rounded-[4px] border border-line/[0.08] bg-panel p-3">
          <SummaryRow label="Bid credited to auction" value={fmtUsd(saleUsd)} />
          {shortfall > 0 && (
            <SummaryRow label="Reserve top-up" value={fmtUsd(shortfall)} accent="var(--dc-amber)" />
          )}
          <div className="my-1 h-px bg-line/[0.06]" />
          <SummaryRow label="Total escrowed" value={fmtUsd(total)} />
        </div>
      )}
      <p className="text-[11.5px] text-ink-dim">
        Need ETH or USDC on Arbitrum?{' '}
        <a href="/add-funds" className="text-emerald hover:underline">
          Add funds
        </a>
      </p>
      <ReferralCodeField gemId={gem.gemId} />
      <ApprovalNote asset={asset} />
      <TxButton
        block
        disabled={!asset || !saleAmountUsd || belowMinimum}
        action={() =>
          dataService.bid({
            gemId: gem.gemId,
            paymentAsset: asset!.address,
            saleAmountUsd: saleAmountUsd!,
          })
        }
        pendingLabel="Submitting bid…"
        onDone={onClose}
      >
        Place bid · {saleUsd > 0 ? fmtUsd(total) : '—'}
      </TxButton>
    </Modal>
  );
}

/* -------------------------- Fund reserve -------------------------- */
export function FundReserveModal({ gem, open, onClose }: BaseModalProps) {
  const [asset, setAsset] = useState<PaymentAsset>();
  const shortfall = reserveShortfallUsd(gem);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Fund reserve shortfall"
      subtitle="Top up the on-chain reserve for this gem."
    >
      <ModalGemHeader gem={gem} />
      <ReserveStatus gem={gem} />
      <SummaryRow label="Shortfall due" value={fmtUsd(shortfall)} accent="var(--dc-amber)" />
      <div>
        <span className="mb-1.5 block text-[12px] font-medium text-ink-muted">Payment asset</span>
        <PaymentAssetSelector value={asset?.address} onChange={setAsset} />
        <p className="mt-1.5 font-mono text-[11.5px] text-ink-dim">
          {assetAmountPreview(shortfall, asset)}
        </p>
      </div>
      <ApprovalNote asset={asset} />
      <TxButton
        block
        disabled={!asset || gem.funded}
        action={() =>
          dataService.fundReserve({
            gemId: gem.gemId,
            paymentAsset: asset!.address,
            amountUsd: gem.reserveShortfallUsd,
          })
        }
        pendingLabel="Funding reserve…"
        onDone={onClose}
      >
        {gem.funded ? 'Reserve already funded' : `Fund ${fmtUsd(shortfall)}`}
      </TxButton>
    </Modal>
  );
}

/* ------------------------------ Buy ------------------------------ */
export function BuyModal({
  gem,
  open,
  onClose,
  mode = 'buyNow',
}: BaseModalProps & { mode?: 'buyNow' | 'buy' }) {
  const [asset, setAsset] = useState<PaymentAsset>();
  const quote = purchaseQuote(gem, mode);
  const { shortfallUsd: shortfall, totalUsd: total } = quote;
  const secondary = mode === 'buy';
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'buyNow' ? 'Buy now' : 'Purchase listing'}
      subtitle="Reserve shortfall is included in your total."
    >
      <ModalGemHeader gem={gem} />
      <div className="rounded-[4px] border border-line/[0.08] bg-panel p-3">
        {/*
          The seller's ask, which is what the contract charges. Shown alongside
          the approved valuation rather than instead of it: a listing may be up
          to 1.5× the valuation, and the gap is the buyer's business.
        */}
        <SummaryRow
          label={secondary ? 'Seller’s ask' : 'Listed price'}
          value={fmtUsd(quote.priceUsd)}
        />
        {secondary && <SummaryRow label="Approved value" value={gem.valueFmt} />}
        {shortfall > 0 && (
          <SummaryRow label="Reserve top-up" value={fmtUsd(shortfall)} accent="var(--dc-amber)" />
        )}
        <div className="my-1 h-px bg-line/[0.06]" />
        <SummaryRow label="Total required" value={fmtUsd(total)} />
      </div>
      {!quote.priced && (
        <p className="rounded-[4px] border border-line/[0.08] bg-panel p-3 text-[11.5px] leading-relaxed text-ink">
          This token’s asking price could not be read, so there is nothing to quote. Reload the
          listing before buying — proceeding would authorise an amount this screen cannot show you.
        </p>
      )}
      <p className="text-[11.5px] leading-relaxed text-ink-dim">
        {mode === 'buyNow'
          ? 'The listed price follows the on-chain 80 / 8 / 6 / 4 / 2 treasury split. Any reserve shortfall is a separate buyer-funded charge and is not included in that split.'
          : 'The marketplace fee and seller proceeds are calculated on the listing price. Any reserve shortfall is funded separately before transfer.'}
      </p>
      <div>
        <span className="mb-1.5 block text-[12px] font-medium text-ink-muted">Payment asset</span>
        <PaymentAssetSelector value={asset?.address} onChange={setAsset} />
        <p className="mt-1.5 font-mono text-[11.5px] text-ink-dim">
          {assetAmountPreview(total, asset)}
        </p>
      </div>
      {/*
        Said, not hidden: the wallet will show slightly more than the total.
        The contract charges the fresh quote and refunds the rest at once.
      */}
      <p className="text-[11.5px] leading-relaxed text-ink-dim">
        To absorb small price moves, your wallet is asked for up to{' '}
        {headroomPercent(PURCHASE_SLIPPAGE_BPS)} more than this quote. The contract charges the
        price at confirmation and returns any unused amount in the same transaction.
      </p>
      <ApprovalNote asset={asset} />
      <TxButton
        block
        // Blocked when unpriced: sending a purchase whose cost the screen could
        // not state is the failure this whole quote exists to prevent.
        disabled={!asset || !quote.priced}
        action={() =>
          mode === 'buyNow'
            ? dataService.buyNow({ gemId: gem.gemId, paymentAsset: asset!.address })
            : dataService.buy({ tokenId: gem.tokenId!, paymentAsset: asset!.address })
        }
        pendingLabel="Processing purchase…"
        onDone={onClose}
        doneLabel="Done — view in your portfolio"
      >
        Pay {fmtUsd(total)}
      </TxButton>
    </Modal>
  );
}

/* ----------------------------- Offer ----------------------------- */
export function OfferModal({ gem, open, onClose }: BaseModalProps) {
  const [asset, setAsset] = useState<PaymentAsset>();
  const automaticAuction = Boolean(gem.listingSeller);
  const bids = useBidSummaries();
  const current = gem.tokenId ? bids.get(gem.tokenId.toString()) : undefined;
  /*
   * Marketplace.createOffer: the first bid on a listing must meet the ask, and
   * each later bid must beat the leader by $1 (Marketplace.MIN_BID_INCREMENT_USD,
   * the same as the primary auction's). Offers on
   * an unlisted token have no minimum; the top offer is shown for context.
   */
  const leader = current?.kind === 'listing-auction' ? current.winning : undefined;
  const minimumBase = leader
    ? leader.saleUsd + MIN_BID_INCREMENT_USD
    : automaticAuction
      ? gem.listedPriceUsd
      : undefined;
  // As with primary bids: the escrow is the bid, so the headroom is a visible
  // starting value, never something added without the bidder seeing it.
  const suggestedBase = minimumBase === undefined ? undefined : suggestedBidUsd(minimumBase);
  const [typed, setTyped] = useState<string>();
  const amount = typed ?? (suggestedBase === undefined ? '' : usdInputString(suggestedBase));
  const offerAmountUsd = parseUsdInput(amount);
  const usd = Number(amount) || 0;
  const shortfall = reserveShortfallUsd(gem);
  const total = usd + shortfall;
  const minimumUsd = minimumBase === undefined ? undefined : Number(formatUnits(minimumBase, 18));
  const suggestedFmt =
    suggestedBase === undefined ? undefined : fmtUsd(Number(formatUnits(suggestedBase, 18)));
  const belowAsk = minimumUsd !== undefined && usd > 0 && usd < minimumUsd;
  const tight =
    !belowAsk &&
    offerAmountUsd !== null &&
    minimumBase !== undefined &&
    bidWithinHeadroom(offerAmountUsd, minimumBase);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={automaticAuction ? 'Place a token bid' : 'Make an offer'}
      subtitle={
        automaticAuction
          ? 'A qualifying bid starts or joins the listing’s 24-hour auction.'
          : 'Offers expire automatically after 24 hours.'
      }
    >
      <ModalGemHeader gem={gem} />
      {current && <WinningBid summary={current} />}
      <Field
        label="Offer amount (USD)"
        inputMode="decimal"
        placeholder={suggestedFmt ? `${suggestedFmt} or more` : '0'}
        value={amount}
        onChange={(e) => setTyped(e.target.value)}
        error={
          belowAsk
            ? `Bid must be at least ${fmtUsd(minimumUsd!)}; ${suggestedFmt} leaves room for price moves.`
            : undefined
        }
      />
      {tight && <HeadroomWarning suggestedFmt={suggestedFmt} />}
      <div>
        <span className="mb-1.5 block text-[12px] font-medium text-ink-muted">Payment asset</span>
        <PaymentAssetSelector value={asset?.address} onChange={setAsset} />
        {usd > 0 && (
          <p className="mt-1.5 font-mono text-[11.5px] text-ink-dim">
            {assetAmountPreview(total, asset)}
          </p>
        )}
      </div>
      {usd > 0 && (
        <div className="rounded-[4px] border border-line/[0.08] bg-panel p-3">
          <SummaryRow label="Offer to token owner" value={fmtUsd(usd)} />
          {shortfall > 0 && (
            <SummaryRow label="Reserve top-up" value={fmtUsd(shortfall)} accent="var(--dc-amber)" />
          )}
          <div className="my-1 h-px bg-line/[0.06]" />
          <SummaryRow label="Total escrowed" value={fmtUsd(total)} />
        </div>
      )}
      <ApprovalNote asset={asset} />
      {automaticAuction && (
        <p className="rounded-[4px] border border-line/[0.08] bg-panel p-3 text-[11.5px] leading-relaxed text-ink-dim">
          The bid must meet the seller’s listed price. A higher bid returns the previous bidder’s
          funds automatically; at expiry the winning payment is credited and the token transfers
          without another seller approval.
        </p>
      )}
      <TxButton
        block
        disabled={!asset || !gem.tokenId || !offerAmountUsd || belowAsk}
        action={() =>
          dataService.createOffer({
            tokenId: gem.tokenId!,
            paymentAsset: asset!.address,
            saleAmountUsd: offerAmountUsd!,
          })
        }
        pendingLabel={automaticAuction ? 'Submitting bid…' : 'Submitting offer…'}
        onDone={onClose}
      >
        {automaticAuction ? 'Place bid' : 'Submit offer'} · {usd > 0 ? fmtUsd(total) : '—'}
      </TxButton>
    </Modal>
  );
}

/* ------------------------------ List ----------------------------- */
/** Ceiling on the ask, as a multiple of the approved value. */
const MAX_LISTING_MULTIPLE = 1.5;

export function ListModal({ gem, open, onClose }: BaseModalProps) {
  // Defaults to the approved value, so an owner who has no view on price can
  // list without inventing one. `Marketplace.list` rejects anything below it
  // anyway, which makes it the only safe default.
  const [price, setPrice] = useState(String(gem.value));
  const listPriceUsd = parseUsdInput(price);
  const usd = Number(price) || 0;
  const ceiling = gem.value * MAX_LISTING_MULTIPLE;

  /*
   * The floor is the contract's — `list` reverts under the approved value. The
   * ceiling is this platform's: an ask far above an expert valuation is
   * speculation against a figure the protocol itself published, so it is capped
   * here rather than left to the market.
   */
  const tooLow = price.trim() !== '' && usd < gem.value;
  const tooHigh = usd > ceiling;
  const error = tooLow
    ? `Cannot be below the approved value of ${gem.valueFmt}.`
    : tooHigh
      ? `Cannot exceed ${fmtUsd(ceiling)} — ${MAX_LISTING_MULTIPLE}× the approved value.`
      : undefined;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="List for sale"
      subtitle="You must approve the NFT to the Marketplace to list."
    >
      <ModalGemHeader gem={gem} />
      <Field
        label="List price (USD)"
        inputMode="decimal"
        placeholder="0"
        value={price}
        onChange={(e) => setPrice(e.target.value)}
        error={error}
      />
      <div className="rounded-[4px] border border-line/[0.08] bg-panel p-3">
        <SummaryRow label="Expert-approved value" value={gem.valueFmt} />
        <SummaryRow label={`Ceiling (${MAX_LISTING_MULTIPLE}×)`} value={fmtUsd(ceiling)} />
        <div className="my-1 h-px bg-line/[0.06]" />
        <SummaryRow
          label="Your listed price"
          value={usd > 0 ? fmtUsd(usd) : '—'}
          accent={usd > gem.value ? 'var(--dc-atelier)' : undefined}
        />
      </div>
      <p className="text-[11.5px] leading-relaxed text-ink-dim">
        Listing escrows the token in the Marketplace contract and records the price on-chain. Both
        figures stay visible on the token. A qualifying bid at or above your ask starts a 24-hour
        auction that settles automatically to its highest bidder.
      </p>
      <TxButton
        block
        disabled={!gem.tokenId || !!error || !listPriceUsd}
        action={() =>
          dataService.list({
            tokenId: gem.tokenId!,
            priceUsd: listPriceUsd!,
          })
        }
        pendingLabel="Listing…"
        telemetryFlow="list_token"
        onDone={onClose}
      >
        List at {usd > 0 ? fmtUsd(usd) : '—'}
      </TxButton>
    </Modal>
  );
}

/* ------------------------------ Swap ----------------------------- */
/**
 * `direction` decides which side of the trade the viewed gem sits on.
 *
 * `offer` is the owner's view: this token is what they give. `request` is
 * everyone else's — the token belongs to someone else, so it is what they want,
 * and they choose one of their own to offer. Getting this backwards would build
 * a swap offering a token the proposer does not hold, which `SwapEscrow`
 * rejects.
 */
export function SwapModal({
  gem,
  open,
  onClose,
  direction = 'offer',
}: BaseModalProps & { direction?: 'offer' | 'request' }) {
  const { address } = useAccount();
  const { data: gems = [] } = useGems();
  const { data: profile } = useProfile(address);
  const { data: allRedemptions = [] } = useRedemptions();
  const requesting = direction === 'request';
  // Offering someone else's token is impossible, so the picker lists only what
  // the connected wallet actually owns.
  const redemptionTokenIds = new Set(
    allRedemptions.map((redemption) => redemption.tokenId.toString()),
  );
  const marketplaceAddress = contractAddresses.Marketplace;
  const swapEscrowAddress = contractAddresses.SwapEscrow;
  const custodyAddresses = [marketplaceAddress, swapEscrowAddress] as const;
  const choices = (requesting ? (profile?.owned ?? []) : gems).filter((candidate) => {
    if (!candidate.tokenId) return false;
    if (redemptionTokenIds.has(candidate.tokenId.toString())) return false;
    const owner = directSwapOwner(candidate, address, custodyAddresses, giftOperatorAddress);
    // Offered picker: directly held by the viewer. Requested picker: minted,
    // unlocked candidates held by somebody else, never the viewer's other gem.
    return requesting ? owner === 'viewer' : owner === 'other';
  });
  const [requestedId, setRequestedId] = useState('');
  const [delta, setDelta] = useState('');
  const [asset, setAsset] = useState<PaymentAsset>();
  const [proposerPays, setProposerPays] = useState(true);
  const counterpart = choices.find((g) => g.gemId.toString() === requestedId);
  // `offered` is what leaves the proposer's wallet; `requested` is what arrives.
  const offered = requesting ? counterpart : gem;
  const requested = requesting ? gem : counterpart;
  const viewedGemOwner = directSwapOwner(gem, address, custodyAddresses, giftOperatorAddress);
  const viewedGemEligible = requesting
    ? viewedGemOwner === 'other' &&
      Boolean(gem.tokenId && !redemptionTokenIds.has(gem.tokenId.toString()))
    : viewedGemOwner === 'viewer' &&
      Boolean(gem.tokenId && !redemptionTokenIds.has(gem.tokenId.toString()));
  const reservesEligible = Boolean(
    offered && requested && swapReserveEligible(offered) && swapReserveEligible(requested),
  );
  const cashAmountUsd = delta.trim() === '' ? 0n : parseUsdInput(delta);
  const usd = Number(delta) || 0;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Propose a swap"
      subtitle="Trade one gem NFT for another, with an optional cash delta."
    >
      <div>
        <span className="mb-1.5 block text-[12px] font-medium text-ink-muted">
          {requesting ? 'You receive' : 'You give'}
        </span>
        <ModalGemHeader gem={gem} />
      </div>
      <div>
        <span className="mb-1.5 block text-[12px] font-medium text-ink-muted">
          {requesting ? 'You give' : 'You receive'}
        </span>
        <select
          className={inputClass}
          value={requestedId}
          onChange={(e) => setRequestedId(e.target.value)}
        >
          <option value="">{requesting ? 'Select one of your tokens…' : 'Select a gem…'}</option>
          {choices
            .filter((g) => g.gemId !== gem.gemId && g.tokenId)
            .map((g) => (
              <option key={g.gemId.toString()} value={g.gemId.toString()}>
                {g.name} · {g.displayId}
              </option>
            ))}
        </select>
        {requesting && choices.length === 0 && (
          <p className="mt-1.5 text-[11.5px] text-amber">
            You hold no tokens to trade. Win one at auction first.
          </p>
        )}
      </div>
      <ReserveStatus gem={gem} />
      {counterpart && <ReserveStatus gem={counterpart} />}
      {counterpart && !reservesEligible && (
        <p className="rounded-[4px] border border-amber/25 bg-amber/5 px-3 py-2 text-[11.5px] text-amber">
          A gemstone with an empty reserve cannot be swapped. Any funded reserve, even a partial
          one, is enough.
        </p>
      )}
      {counterpart && reservesEligible && (gem.reserve < 100 || counterpart.reserve < 100) && (
        <p className="text-[11.5px] leading-relaxed text-ink-dim">
          A partial reserve does not block a swap — only an empty one does. The top-up above is
          needed later, to mint or redeem.
        </p>
      )}
      {!viewedGemEligible && (
        <p
          role="alert"
          className="rounded-[4px] border border-amber/25 bg-amber/5 px-3 py-2 text-[11.5px] text-amber"
        >
          {requesting
            ? 'This token cannot be requested right now: it is listed, escrowed, or in redemption.'
            : `This token cannot be offered right now: ${
                swapUnavailableReason(
                  gem,
                  address,
                  {
                    marketplace: marketplaceAddress,
                    swapEscrow: swapEscrowAddress,
                    giftOperator: giftOperatorAddress,
                  },
                  redemptionTokenIds,
                ) ?? 'it is not held directly in your wallet'
              }.`}
        </p>
      )}
      <Field
        label="Cash adjustment (USD, optional)"
        inputMode="decimal"
        placeholder="0"
        value={delta}
        onChange={(e) => setDelta(e.target.value)}
      />
      {usd > 0 && (
        <>
          <div>
            <span className="mb-1.5 block text-[12px] font-medium text-ink-muted">
              Payment asset
            </span>
            <PaymentAssetSelector value={asset?.address} onChange={setAsset} />
            <p className="mt-1.5 font-mono text-[11.5px] text-ink-dim">
              {assetAmountPreview(usd, asset)}
            </p>
          </div>
          <fieldset>
            <legend className="mb-1.5 text-[12px] font-medium text-ink-muted">
              Who pays the adjustment?
            </legend>
            <div className="grid grid-cols-2 gap-2">
              {[
                { value: true, label: 'I pay', detail: 'Escrowed now' },
                { value: false, label: 'They pay', detail: 'Due on acceptance' },
              ].map((option) => {
                const selected = proposerPays === option.value;
                return (
                  <label
                    key={String(option.value)}
                    className={`cursor-pointer rounded-[4px] border px-3.5 py-3 transition-colors focus-within:ring-2 focus-within:ring-atelier/60 ${
                      selected
                        ? 'border-atelier/40 bg-atelier/[0.08]'
                        : 'border-line/[0.09] bg-inset hover:border-line/[0.16]'
                    }`}
                  >
                    <input
                      className="sr-only"
                      type="radio"
                      name="swap-payer"
                      checked={selected}
                      onChange={() => setProposerPays(option.value)}
                    />
                    <span className="block text-[12.5px] font-semibold text-ink">
                      {option.label}
                    </span>
                    <span className="mt-0.5 block text-[10.5px] text-ink-dim">{option.detail}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <ApprovalNote asset={proposerPays ? asset : undefined} />
        </>
      )}
      <p className="text-[11.5px] text-ink-dim">
        Your offered NFT is escrowed when you propose the swap. Cash is quoted on-chain immediately
        before the transaction.
      </p>
      <TxButton
        block
        disabled={
          !offered?.tokenId ||
          !requested?.tokenId ||
          !viewedGemEligible ||
          !reservesEligible ||
          cashAmountUsd === null ||
          (cashAmountUsd > 0n && !asset)
        }
        action={() =>
          dataService.createSwap({
            offeredTokenId: offered!.tokenId!,
            requestedTokenId: requested!.tokenId!,
            paymentAsset: asset?.address ?? NATIVE_ASSET,
            cashAmountUsd: cashAmountUsd!,
            proposerPays,
            expiresAt: BigInt(Math.floor(Date.now() / 1000) + 86_400),
          })
        }
        pendingLabel="Creating swap…"
        onDone={onClose}
      >
        Propose swap
      </TxButton>
    </Modal>
  );
}

/* ----------------------------- Redeem ---------------------------- */
export function RedeemModal({ gem, open, onClose }: BaseModalProps) {
  const { address } = useAccount();
  const [method, setMethod] = useState<'pickup' | 'insured_delivery'>('pickup');
  const commitmentRef = useRef<{
    workflowId: string;
    requestHash: `0x${string}`;
    workflowIdHash: `0x${string}`;
  } | null>(null);
  const [receipt, setReceipt] = useState<{
    workflow: RedemptionWorkflow;
    transactionHash: `0x${string}`;
  } | null>(null);
  const [details, setDetails] = useState({
    pickupLocation: '',
    recipientName: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    region: '',
    postalCode: '',
    country: '',
  });
  const canRedeem = redemptionReserveEligible(gem) && gem.redeem === 'Eligible';
  const fulfillmentValid = redemptionFulfillmentIsValid(method, details);
  /*
   * The commitment request id is reused only for the same input, so a retry
   * after a failed transaction resumes the same record. Keyed by token alone,
   * changing the route or address after a failure reused the id with different
   * details, which the server rightly refuses.
   */
  const commitmentKey = `redemption:${gem.tokenId}:commitment:${keccak256(
    toHex(JSON.stringify([method, redemptionFulfillmentDetails(method, details)])),
  ).slice(2, 18)}`;
  const request = async () => {
    if (!gem.tokenId || !address) throw new Error('A connected verified wallet is required');
    setReceipt(null);
    const commitment =
      env.dataMode === 'chain'
        ? await createRedemptionCommitment({
            wallet: address,
            gemId: gem.gemId,
            tokenId: gem.tokenId,
            fulfillmentMethod: method,
            fulfillmentDetails: redemptionFulfillmentDetails(method, details),
            clientRequestId: operationIdempotencyKey(commitmentKey),
          })
        : {
            workflowId: `mock-redemption-${gem.tokenId}`,
            requestHash: zeroHash,
            workflowIdHash: zeroHash,
          };
    commitmentRef.current = commitment;
    const requestHash = commitment.requestHash;
    return dataService.requestRedemption({
      tokenId: gem.tokenId,
      requestHash,
      workflowIdHash: commitment.workflowIdHash,
    });
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Redeem physical gemstone"
      subtitle="Private fulfillment details are committed off-chain before the NFT is locked."
    >
      <ModalGemHeader gem={gem} />
      <ul className="space-y-2 text-[13px]">
        <CheckRow ok label="You own this token" />
        <CheckRow ok={redemptionReserveEligible(gem)} label="Reserve at least 20% funded" />
        <CheckRow ok={gem.redeem === 'Eligible'} label="Address is not blocked from redemption" />
      </ul>
      <div>
        <label
          htmlFor="redemption-fulfillment-method"
          className="mb-1.5 block text-[12px] font-medium text-ink-muted"
        >
          Fulfillment method
        </label>
        <select
          id="redemption-fulfillment-method"
          className={inputClass}
          value={method}
          onChange={(event) => setMethod(event.target.value as typeof method)}
        >
          <option value="pickup">Secure vault pickup</option>
          <option value="insured_delivery">Insured delivery</option>
        </select>
      </div>
      {method === 'pickup' ? (
        <Field
          label="Preferred pickup location"
          placeholder="Zurich or Geneva"
          value={details.pickupLocation}
          onChange={(event) =>
            setDetails((current) => ({ ...current, pickupLocation: event.target.value }))
          }
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Recipient name"
            value={details.recipientName}
            onChange={(event) =>
              setDetails((current) => ({ ...current, recipientName: event.target.value }))
            }
          />
          <Field
            label="Address line 1"
            value={details.addressLine1}
            onChange={(event) =>
              setDetails((current) => ({ ...current, addressLine1: event.target.value }))
            }
          />
          <Field
            label="Address line 2"
            value={details.addressLine2}
            onChange={(event) =>
              setDetails((current) => ({ ...current, addressLine2: event.target.value }))
            }
          />
          <Field
            label="City"
            value={details.city}
            onChange={(event) =>
              setDetails((current) => ({ ...current, city: event.target.value }))
            }
          />
          <Field
            label="State / region"
            value={details.region}
            onChange={(event) =>
              setDetails((current) => ({ ...current, region: event.target.value }))
            }
          />
          <Field
            label="Postal code"
            value={details.postalCode}
            onChange={(event) =>
              setDetails((current) => ({ ...current, postalCode: event.target.value }))
            }
          />
          <Field
            label="Country"
            className="sm:col-span-2"
            value={details.country}
            onChange={(event) =>
              setDetails((current) => ({ ...current, country: event.target.value }))
            }
          />
        </div>
      )}
      <p className="rounded-[4px] border border-atelier/25 bg-atelier/5 px-3 py-2 text-[11.5px] text-ink-muted">
        Your name and address remain private. The chain receives only a reproducible commitment hash
        tied to this workflow record.
      </p>
      <div className="rounded-[4px] border border-ruby/30 bg-ruby/[0.07] px-3 py-2 text-[12px] text-ruby">
        Opening the request locks the NFT. It is burned only later, when the current owner reviews
        approved handover proof, enters the request-bound code and confirms the final wallet action.
      </div>
      <TxButton
        block
        variant="danger"
        disabled={!canRedeem || !gem.tokenId || !address || !fulfillmentValid}
        action={request}
        pendingLabel="Requesting redemption…"
        telemetryFlow="redemption_request"
        onConfirmed={async (result) => {
          const commitment = commitmentRef.current;
          if (!commitment) throw new Error('The redemption commitment could not be recovered.');
          if (env.dataMode === 'chain') {
            const intent = `redemption:${commitment.workflowId}:onchain-requested`;
            await markRedemptionOnchainRequested({
              requestId: commitment.workflowId,
              expectedVersion: 0,
              idempotencyKey: operationIdempotencyKey(intent),
              transactionHash: result.hash,
            });
            clearOperationIdempotencyKey(intent);
            clearOperationIdempotencyKey(commitmentKey);
          }
          const workflow =
            env.dataMode === 'chain'
              ? await getRedemptionWorkflow(commitment.workflowId)
              : {
                  workflowId: commitment.workflowId,
                  tokenId: String(gem.tokenId),
                  method,
                  status: 'onchain_requested' as const,
                  requestHash: commitment.requestHash,
                  transactionHash: result.hash,
                  createdAt: new Date().toISOString(),
                };
          if (
            !workflow ||
            workflow.status === 'draft' ||
            workflow.requestHash?.toLowerCase() !== commitment.requestHash.toLowerCase()
          ) {
            throw new Error(
              'The chain transaction confirmed, but the fulfillment record is not confirmed yet. Your request can be recovered from this transaction hash.',
            );
          }
          setReceipt({ workflow, transactionHash: result.hash });
        }}
        onDone={receipt ? onClose : undefined}
        doneLabel="Close"
      >
        {canRedeem
          ? 'Request redemption'
          : gem.redeem === 'Blocked'
            ? 'This address cannot redeem'
            : 'Reserve top-up required'}
      </TxButton>
      {receipt && (
        <RedemptionReceipt
          workflow={receipt.workflow}
          chainConfirmed
          transactionHash={receipt.transactionHash}
          live
        />
      )}
    </Modal>
  );
}

function CheckRow({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2.5">
      <span
        className="flex h-4 w-4 items-center justify-center rounded-full text-[10px]"
        style={{
          background: ok ? 'rgba(76,201,154,.18)' : 'rgba(233,173,91,.18)',
          color: ok ? 'var(--dc-emerald)' : 'var(--dc-amber)',
        }}
      >
        {ok ? '✓' : '!'}
      </span>
      <span className={ok ? 'text-ink-soft' : 'text-amber'}>{label}</span>
    </li>
  );
}
