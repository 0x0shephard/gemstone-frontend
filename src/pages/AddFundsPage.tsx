import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useConnectModal } from '@rainbow-me/rainbowkit';
import { useAccount } from 'wagmi';
import {
  readContract,
  sendTransaction,
  switchChain,
  waitForTransactionReceipt,
  writeContract,
} from 'wagmi/actions';
import { erc20Abi, formatUnits, type Hex } from 'viem';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { activeChain, bridgeSourceChains, explorerTxUrl } from '@/config/chains';
import { shortenAddress } from '@/lib/format';
import {
  DESTINATION_TOKENS,
  NATIVE,
  SOURCE_TOKENS,
  parseBridgeAmount,
  parseQuote,
  parseStatus,
  quoteUrl,
  statusUrl,
  type BridgeQuote,
} from '@/lib/bridge';
import { wagmiConfig } from '@/providers/wagmi';

type Phase =
  | { step: 'idle' }
  | { step: 'quoting' }
  | { step: 'quoted'; quote: BridgeQuote }
  | { step: 'sending'; note: string }
  | { step: 'bridging'; sourceTx: Hex }
  | { step: 'done'; sourceTx: Hex; receivingTx?: Hex }
  | { step: 'failed'; message: string; sourceTx?: Hex };

async function fetchQuote(url: string): Promise<BridgeQuote> {
  const response = await fetch(url);
  return parseQuote(await response.json().catch(() => ({})));
}

/**
 * Add funds: bring ETH or USDC to Arbitrum One from Ethereum, Base, Optimism or
 * Polygon without leaving the site. Routes come from LI.FI; the visitor's own
 * wallet signs; Digital Carat never holds the funds and takes no fee.
 */
export default function AddFundsPage() {
  const { address, isConnected } = useAccount();
  const { openConnectModal } = useConnectModal();
  const queryClient = useQueryClient();
  const [fromChain, setFromChain] = useState<number>(bridgeSourceChains[1]?.id ?? 0);
  const tokens = useMemo(() => SOURCE_TOKENS[fromChain] ?? [], [fromChain]);
  const [fromSymbol, setFromSymbol] = useState('ETH');
  const [toSymbol, setToSymbol] = useState('ETH');
  const [amount, setAmount] = useState('');
  const [phase, setPhase] = useState<Phase>({ step: 'idle' });

  const fromToken = tokens.find((token) => token.symbol === fromSymbol) ?? tokens[0];
  const toToken = DESTINATION_TOKENS.find((token) => token.symbol === toSymbol)!;
  const fromAmount = fromToken ? parseBridgeAmount(amount, fromToken.decimals) : null;
  const sourceName = bridgeSourceChains.find((chain) => chain.id === fromChain)?.name ?? '';

  // A new choice invalidates the quote on screen.
  useEffect(() => {
    setPhase((current) => (current.step === 'quoted' ? { step: 'idle' } : current));
  }, [fromChain, fromSymbol, toSymbol, amount]);

  // Follow the transfer until it lands on Arbitrum.
  useEffect(() => {
    if (phase.step !== 'bridging') return;
    const sourceTx = phase.sourceTx;
    let stopped = false;
    const poll = async () => {
      while (!stopped) {
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        try {
          const status = parseStatus(await (await fetch(statusUrl(sourceTx, fromChain))).json());
          if (status.state === 'done') {
            setPhase({ step: 'done', sourceTx, receivingTx: status.receivingTx });
            void queryClient.invalidateQueries();
            return;
          }
          if (status.state === 'failed') {
            setPhase({
              step: 'failed',
              sourceTx,
              message:
                'The bridge reported a failure. Funds that did not move are returned by the bridge to your wallet on the source chain.',
            });
            return;
          }
        } catch {
          // Status checks are retried; a lost response is not a failed transfer.
        }
      }
    };
    void poll();
    return () => {
      stopped = true;
    };
  }, [phase, fromChain, queryClient]);

  if (activeChain.id !== 42161 || bridgeSourceChains.length === 0) {
    return (
      <Card className="p-6 text-[13px] text-ink-muted">
        Add funds is available on Arbitrum One only.
      </Card>
    );
  }

  async function quote() {
    if (!address || !fromToken || !fromAmount) return;
    setPhase({ step: 'quoting' });
    try {
      const result = await fetchQuote(
        quoteUrl({
          fromChain,
          fromToken: fromToken.address,
          toToken: toToken.address,
          fromAmount,
          fromAddress: address,
          toAddress: address,
        }),
      );
      setPhase({ step: 'quoted', quote: result });
    } catch (error) {
      setPhase({
        step: 'failed',
        message: error instanceof Error ? error.message : 'No route found.',
      });
    }
  }

  async function send() {
    if (!address || !fromToken || !fromAmount) return;
    try {
      setPhase({ step: 'sending', note: 'Getting a fresh route…' });
      // Quotes go stale within minutes; send the one fetched now.
      const fresh = await fetchQuote(
        quoteUrl({
          fromChain,
          fromToken: fromToken.address,
          toToken: toToken.address,
          fromAmount,
          fromAddress: address,
          toAddress: address,
        }),
      );
      setPhase({ step: 'sending', note: `Switch your wallet to ${sourceName}…` });
      await switchChain(wagmiConfig, { chainId: fromChain as never });

      if (fromToken.address !== NATIVE && fresh.approvalAddress) {
        const allowance = await readContract(wagmiConfig, {
          chainId: fromChain as never,
          address: fromToken.address,
          abi: erc20Abi,
          functionName: 'allowance',
          args: [address, fresh.approvalAddress],
        });
        if (allowance < fromAmount) {
          setPhase({ step: 'sending', note: `Approve ${fromToken.symbol} in your wallet…` });
          const approval = await writeContract(wagmiConfig, {
            chainId: fromChain as never,
            address: fromToken.address,
            abi: erc20Abi,
            functionName: 'approve',
            args: [fresh.approvalAddress, fromAmount],
          });
          await waitForTransactionReceipt(wagmiConfig, {
            chainId: fromChain as never,
            hash: approval,
          });
        }
      }

      setPhase({ step: 'sending', note: 'Confirm the transfer in your wallet…' });
      const hash = await sendTransaction(wagmiConfig, {
        chainId: fromChain as never,
        to: fresh.transaction.to,
        data: fresh.transaction.data,
        value: fresh.transaction.value,
        ...(fresh.transaction.gas ? { gas: fresh.transaction.gas } : {}),
      });
      setPhase({ step: 'sending', note: 'Waiting for the network…' });
      const receipt = await waitForTransactionReceipt(wagmiConfig, {
        chainId: fromChain as never,
        hash,
      });
      if (receipt.status !== 'success')
        throw new Error('The transfer was rejected on the source chain.');
      setPhase({ step: 'bridging', sourceTx: hash });
      // Back to Arbitrum, where the rest of the site works.
      await switchChain(wagmiConfig, { chainId: activeChain.id as never }).catch(() => undefined);
    } catch (error) {
      const message =
        error instanceof Error ? error.message.split('\n')[0] : 'The transfer did not go through.';
      setPhase({ step: 'failed', message });
    }
  }

  const busy = phase.step === 'quoting' || phase.step === 'sending' || phase.step === 'bridging';
  const quoted = phase.step === 'quoted' ? phase.quote : null;

  return (
    <div className="mx-auto max-w-[620px] space-y-5">
      <header>
        <h2 className="font-display text-[24px] font-medium tracking-[-0.03em] text-ink">
          Add funds
        </h2>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
          Bring ETH or USDC to Arbitrum One from another network. ETH pays network fees and bids;
          USDC pays bids. Routes come from LI.FI and your own wallet signs; Digital Carat never
          holds your funds and charges nothing.
        </p>
      </header>

      {!isConnected || !address ? (
        <Card className="space-y-3 p-5">
          <p className="text-[13px] text-ink-muted">Connect the wallet you want to fund.</p>
          <Button onClick={openConnectModal}>Connect a wallet</Button>
        </Card>
      ) : (
        <Card className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[12px] font-medium text-ink-muted">
              From network
              <select
                className="mt-1.5 w-full rounded-[4px] border border-line/[0.12] bg-panel px-3 py-2 text-[13px] text-ink"
                value={fromChain}
                disabled={busy}
                onChange={(event) => setFromChain(Number(event.target.value))}
              >
                {bridgeSourceChains.map((chain) => (
                  <option key={chain.id} value={chain.id}>
                    {chain.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] font-medium text-ink-muted">
              Send
              <select
                className="mt-1.5 w-full rounded-[4px] border border-line/[0.12] bg-panel px-3 py-2 text-[13px] text-ink"
                value={fromToken?.symbol}
                disabled={busy}
                onChange={(event) => setFromSymbol(event.target.value)}
              >
                {tokens.map((token) => (
                  <option key={token.symbol} value={token.symbol}>
                    {token.symbol}
                  </option>
                ))}
              </select>
            </label>
            <Field
              label={`Amount (${fromToken?.symbol ?? ''})`}
              inputMode="decimal"
              placeholder="0.02"
              value={amount}
              disabled={busy}
              onChange={(event) => setAmount(event.target.value)}
            />
            <label className="block text-[12px] font-medium text-ink-muted">
              Receive on Arbitrum One
              <select
                className="mt-1.5 w-full rounded-[4px] border border-line/[0.12] bg-panel px-3 py-2 text-[13px] text-ink"
                value={toSymbol}
                disabled={busy}
                onChange={(event) => setToSymbol(event.target.value)}
              >
                {DESTINATION_TOKENS.map((token) => (
                  <option key={token.symbol} value={token.symbol}>
                    {token.symbol}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="text-[11.5px] text-ink-dim">
            Arrives in your wallet <span className="font-mono">{shortenAddress(address)}</span> on
            Arbitrum One.
          </p>

          {quoted && (
            <div className="rounded-[4px] border border-line/[0.08] bg-panel p-3 text-[12.5px] text-ink-soft">
              <div>
                You receive about{' '}
                <span className="font-medium text-ink">
                  {Number(formatUnits(quoted.toAmount, toToken.decimals)).toLocaleString(
                    undefined,
                    { maximumFractionDigits: 6 },
                  )}{' '}
                  {toToken.symbol}
                </span>{' '}
                (at least{' '}
                {Number(formatUnits(quoted.toAmountMin, toToken.decimals)).toLocaleString(
                  undefined,
                  { maximumFractionDigits: 6 },
                )}
                )
              </div>
              <div className="mt-1 text-ink-dim">
                Via {quoted.tool} · about {Math.max(1, Math.round(quoted.durationSeconds / 60))} min
                · fees and network costs ≈ ${quoted.costsUsd.toFixed(2)}
              </div>
            </div>
          )}

          {phase.step === 'sending' && (
            <StatusBadge tone="neutral" dot>
              {phase.note}
            </StatusBadge>
          )}
          {phase.step === 'bridging' && (
            <p className="text-[12.5px] text-ink-muted">
              Sent from {sourceName}. Bridging to Arbitrum; this usually takes a few minutes. You
              can leave this page.{' '}
              <a
                className="text-emerald hover:underline"
                href={`https://scan.li.fi/tx/${phase.sourceTx}`}
                target="_blank"
                rel="noreferrer"
              >
                Track transfer ↗
              </a>
            </p>
          )}
          {phase.step === 'done' && (
            <p className="text-[12.5px] text-emerald">
              Funds arrived on Arbitrum One.{' '}
              {phase.receivingTx && (
                <a
                  className="hover:underline"
                  href={explorerTxUrl(phase.receivingTx)}
                  target="_blank"
                  rel="noreferrer"
                >
                  View on Arbiscan ↗
                </a>
              )}
            </p>
          )}
          {phase.step === 'failed' && (
            <p role="alert" className="text-[12.5px] text-ruby">
              {phase.message}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={!fromAmount || busy} onClick={() => void quote()}>
              {phase.step === 'quoting' ? 'Finding a route…' : 'Get quote'}
            </Button>
            <Button disabled={!quoted || busy} onClick={() => void send()}>
              Send to Arbitrum
            </Button>
          </div>
          <p className="text-[11px] leading-relaxed text-ink-dim">
            You pay the source network&apos;s fee in its own coin (ETH, or POL on Polygon). Bridges
            are run by third parties chosen by LI.FI.
          </p>
        </Card>
      )}
    </div>
  );
}
