import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAccount } from 'wagmi';
import type { Address } from 'viem';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { TxButton } from '@/components/tx/TxButton';
import { gemLabel, gemTokenLabel, parseGemNumbers, resolveGemTokens } from '@/lib/gemNumbers';
import { qrMatrix } from '@/lib/qr';
import { dataService, tokenIdForGem } from '@/services';
import {
  addPromotionTokens,
  createCollectorKit,
  kitClaimUrl,
  withdrawCollectorKit,
  type PromoAdminView,
} from '@/services/offchain/promo';

/**
 * Collector kits: a gift box for one specific stone. The kit's secret code is
 * shown once, when it is created, on a printable card with its QR code; only a
 * hash is stored, so a lost card cannot be reprinted, only withdrawn and
 * replaced. Whoever signs in with the code receives the stone.
 */
export function CollectorKits({ view }: { view: PromoAdminView }) {
  const kits = view.campaigns.filter((campaign) => campaign.kind === 'kit');
  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-[22px] font-medium tracking-[-0.02em] text-ink">
          Collector kits
        </h2>
        <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
          A kit gives one specific stone to whoever holds its card. Print the card when you create
          the kit: its code is shown only once. The stone waits in the operator escrow wallet until
          the recipient signs in at /claim and receives it in their own wallet.
        </p>
      </div>
      <CreateKit operatorWallet={view.operatorWallet as Address} />
      {kits.length > 0 && <KitList view={view} />}
    </section>
  );
}

type Stage =
  | { step: 'form' }
  | { step: 'escrow'; campaignId: string; code: string; gemId: bigint; tokenId: bigint }
  | { step: 'ready'; code: string; gemId: bigint; title: string; message: string };

function CreateKit({ operatorWallet }: { operatorWallet: Address }) {
  const queryClient = useQueryClient();
  const { address } = useAccount();
  const [gem, setGem] = useState('');
  const [title, setTitle] = useState('A gemstone, gifted to you');
  const [message, setMessage] = useState('');
  const [stage, setStage] = useState<Stage>({ step: 'form' });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['operations', 'promotions'] });

  /** Puts the kit's stone in its pool; reports whether it is still outside escrow. */
  async function pool(campaignId: string, tokenId: bigint, from: Address) {
    const result = await addPromotionTokens({
      campaignId,
      tokenIds: [tokenId.toString()],
      depositedFrom: from,
    });
    if (result.added.length === 1) return 'pooled' as const;
    const reason = result.refused[0]?.reason ?? 'could not be added';
    if (reason.includes('operator escrow')) return 'needs-escrow' as const;
    throw new Error(`The stone ${reason}.`);
  }

  const create = useMutation({
    mutationFn: async () => {
      if (!address) throw new Error('Connect the wallet that holds the stone first.');
      const [gemId] = parseGemNumbers(gem);
      if (gemId === undefined) throw new Error('Enter the DGE number of the stone.');
      const [resolved] = await resolveGemTokens([gemId], tokenIdForGem);
      if (resolved.tokenId === undefined) {
        throw new Error(resolved.problem ?? `${gemLabel(gemId)} could not be read.`);
      }
      const { campaign, code } = await createCollectorKit({
        title: title.trim(),
        message: message.trim() || undefined,
      });
      const outcome = await pool(campaign.id, resolved.tokenId, address);
      return { campaignId: campaign.id, code, gemId, tokenId: resolved.tokenId, outcome };
    },
    onSuccess: async (kit) => {
      setStage(
        kit.outcome === 'pooled'
          ? { step: 'ready', code: kit.code, gemId: kit.gemId, title, message }
          : { step: 'escrow', ...kit },
      );
      await refresh();
    },
  });

  const finish = useMutation({
    mutationFn: async () => {
      if (stage.step !== 'escrow' || !address) throw new Error('Connect the wallet first.');
      const outcome = await pool(stage.campaignId, stage.tokenId, address);
      if (outcome !== 'pooled') throw new Error('The stone is not in the escrow wallet yet.');
      return stage;
    },
    onSuccess: async (kit) => {
      setStage({ step: 'ready', code: kit.code, gemId: kit.gemId, title, message });
      await refresh();
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate();
  }

  if (stage.step === 'ready') {
    return (
      <Card className="space-y-4 p-5">
        <StatusBadge tone="success" dot>
          Kit ready: {gemLabel(stage.gemId)}
        </StatusBadge>
        <p className="text-[12.5px] leading-relaxed text-amber">
          Download or print the card now. Its code is not stored and cannot be shown again.
        </p>
        <KitCard
          code={stage.code}
          title={stage.title}
          message={stage.message}
          stone={gemLabel(stage.gemId)}
        />
        <Button variant="secondary" onClick={() => setStage({ step: 'form' })}>
          Create another kit
        </Button>
      </Card>
    );
  }

  if (stage.step === 'escrow') {
    return (
      <Card className="space-y-3 p-5">
        <p className="text-[13px] text-ink">
          {gemTokenLabel(stage.gemId, stage.tokenId)} is not in the escrow wallet yet. Move it from
          your connected wallet, then finish the kit.
        </p>
        <p className="text-[12px] text-amber">
          Keep this page open: the kit&apos;s code appears when it is finished and cannot be
          recovered later.
        </p>
        <div className="flex flex-wrap gap-2">
          <TxButton
            size="sm"
            variant="secondary"
            action={() => dataService.transferToken({ tokenId: stage.tokenId, to: operatorWallet })}
            pendingLabel={`Moving ${gemLabel(stage.gemId)}…`}
            doneLabel={`${gemLabel(stage.gemId)} moved`}
            telemetryFlow="kit_escrow"
          >
            Move {gemLabel(stage.gemId)} to escrow
          </TxButton>
          <Button size="sm" disabled={finish.isPending} onClick={() => finish.mutate()}>
            {finish.isPending ? 'Checking…' : 'Finish kit'}
          </Button>
        </div>
        {finish.error instanceof Error && (
          <p className="text-[12px] text-ruby">{finish.error.message}</p>
        )}
      </Card>
    );
  }

  return (
    <Card className="space-y-3 p-5">
      <h3 className="text-[15px] font-semibold text-ink">New collector kit</h3>
      <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Stone (DGE number)"
          placeholder="DGE-14"
          value={gem}
          onChange={(event) => setGem(event.target.value)}
        />
        <Field
          label="Card title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className="sm:col-span-2">
          <Field
            label="Greeting (optional)"
            placeholder="Happy birthday, Sara"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </div>
        <div className="sm:col-span-2">
          <p className="mb-2 text-[11.5px] text-ink-dim">
            Connect the wallet that holds the stone. Withdrawing an unclaimed kit frees its stone,
            which stays in the escrow wallet, for a new kit.
          </p>
          <Button type="submit" disabled={create.isPending || !address || !gem.trim()}>
            {create.isPending ? 'Creating…' : 'Create kit'}
          </Button>
          {create.error instanceof Error && (
            <p className="mt-2 text-[12px] text-ruby">{create.error.message}</p>
          )}
        </div>
      </form>
    </Card>
  );
}

const CARD = { width: 1050, height: 600 };

/** The printable kit card as SVG: title, greeting, stone, the claim QR and the code. */
export function kitCardSvg({
  code,
  title,
  message,
  stone,
  link,
}: {
  code: string;
  title: string;
  message: string;
  stone: string;
  link: string;
}): string {
  const { path, modules } = qrMatrix(link);
  const qrSize = 300;
  const scale = qrSize / (modules + 8);
  const escape = (text: string) =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD.width}" height="${CARD.height}" viewBox="0 0 ${CARD.width} ${CARD.height}">
<rect width="${CARD.width}" height="${CARD.height}" fill="#f8f5f0"/>
<rect x="18" y="18" width="${CARD.width - 36}" height="${CARD.height - 36}" fill="none" stroke="#0b3b2c" stroke-width="1.5"/>
<text x="60" y="90" font-family="Georgia, 'Times New Roman', serif" font-size="22" letter-spacing="6" fill="#0b3b2c">DIGITAL CARAT</text>
<text x="60" y="160" font-family="Georgia, 'Times New Roman', serif" font-size="40" fill="#1a1a1a">${escape(title)}</text>
${message ? `<text x="60" y="210" font-family="Helvetica, Arial, sans-serif" font-size="22" fill="#434a51">${escape(message)}</text>` : ''}
<text x="60" y="290" font-family="Helvetica, Arial, sans-serif" font-size="18" letter-spacing="2" fill="#666e76">YOUR STONE</text>
<text x="60" y="325" font-family="Helvetica, Arial, sans-serif" font-size="26" fill="#0b3b2c">${escape(stone)}</text>
<line x1="60" y1="380" x2="140" y2="380" stroke="#c9a227" stroke-width="2"/>
<text x="60" y="425" font-family="Helvetica, Arial, sans-serif" font-size="18" fill="#434a51">Scan the code, sign in and claim your gemstone.</text>
<text x="60" y="455" font-family="Helvetica, Arial, sans-serif" font-size="18" fill="#434a51">Or visit digitalcarat.io/claim and enter:</text>
<text x="60" y="510" font-family="'Courier New', monospace" font-size="34" letter-spacing="3" fill="#1a1a1a">${escape(code)}</text>
<g transform="translate(${CARD.width - qrSize - 60} ${(CARD.height - qrSize) / 2})">
<rect width="${qrSize}" height="${qrSize}" fill="#fff"/>
<path transform="scale(${scale}) translate(4 4)" fill="#000" shape-rendering="crispEdges" d="${path}"/>
</g>
</svg>`;
}

/** The printable card: title, greeting, stone, QR to the claim page and the code. */
function KitCard({
  code,
  title,
  message,
  stone,
}: {
  code: string;
  title: string;
  message: string;
  stone: string;
}) {
  const link = kitClaimUrl(code);
  const svg = useMemo(
    () => kitCardSvg({ code, title, message, stone, link }),
    [code, title, message, stone, link],
  );

  function downloadPng() {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = CARD.width * 2;
      canvas.height = CARD.height * 2;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const anchor = document.createElement('a');
      anchor.href = canvas.toDataURL('image/png');
      anchor.download = `digital-carat-kit-${stone}.png`;
      anchor.click();
    };
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  return (
    <div className="space-y-3">
      <img
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
        alt={`Collector kit card for ${stone}`}
        className="w-full max-w-[620px] rounded-[4px] border border-line/[0.1]"
      />
      <div className="font-mono text-[15px] tracking-[0.08em] text-ink">{code}</div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={downloadPng}>
          Download card (PNG)
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void navigator.clipboard?.writeText(`${code}\n${link}`)}
        >
          Copy code and link
        </Button>
      </div>
    </div>
  );
}

function KitList({ view }: { view: PromoAdminView }) {
  const queryClient = useQueryClient();
  const withdraw = useMutation({
    mutationFn: (campaignId: string) => withdrawCollectorKit(campaignId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['operations', 'promotions'] }),
  });
  const kits = view.campaigns.filter((campaign) => campaign.kind === 'kit');

  return (
    <Card className="overflow-x-auto p-5">
      <table className="w-full text-left text-[12.5px]">
        <thead className="text-ink-dim">
          <tr>
            <th className="py-1.5 pr-3 font-medium">Stone</th>
            <th className="py-1.5 pr-3 font-medium">Card title</th>
            <th className="py-1.5 pr-3 font-medium">Status</th>
            <th className="py-1.5 pr-3 font-medium">Claimed by</th>
            <th className="py-1.5 font-medium" />
          </tr>
        </thead>
        <tbody className="text-ink-soft">
          {kits.map((kit) => {
            const stone = view.pool.find((row) => row.campaign_id === kit.id);
            const claim = view.claims.find((row) => row.campaign_id === kit.id);
            const status = claim
              ? 'Claimed'
              : !kit.active
                ? 'Withdrawn'
                : stone
                  ? 'Waiting for recipient'
                  : 'No stone yet';
            return (
              <tr key={kit.id} className="border-t border-line/[0.06]">
                <td className="py-1.5 pr-3 font-mono">
                  {stone ? gemTokenLabel(stone.gem_id, stone.token_id) : '—'}
                </td>
                <td className="py-1.5 pr-3">{kit.title}</td>
                <td className="py-1.5 pr-3">{status}</td>
                <td className="py-1.5 pr-3">{claim?.email ?? '—'}</td>
                <td className="py-1.5 text-right">
                  {!claim && kit.active && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={withdraw.isPending}
                      onClick={() => {
                        if (window.confirm('Withdraw this kit? Its card stops working.')) {
                          withdraw.mutate(kit.id);
                        }
                      }}
                    >
                      Withdraw
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {withdraw.error instanceof Error && (
        <p className="mt-2 text-[12px] text-ruby">{withdraw.error.message}</p>
      )}
    </Card>
  );
}
