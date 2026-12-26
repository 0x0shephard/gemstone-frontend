import { useEffect, useRef, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { packCardsHtml } from '@/lib/packCards';
import { kitClaimUrl } from '@/services/offchain/promo';

/**
 * The codes of a new pool. Only hashes are stored, so this is the one time they
 * can be seen: leaving is stopped until someone says they are saved.
 */
export function OneTimeCodes({
  title,
  codes,
  busy,
  onDone,
}: {
  title: string;
  codes: string[];
  /** The draw is still running; the codes stay up until it is finished. */
  busy: boolean;
  onDone: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const blocker = useBlocker(!saved);
  const text = codes
    .map((code, index) => `No. ${index + 1}\t${code}\t${kitClaimUrl(code)}`)
    .join('\n');

  // On a phone the codes appear above the button that was just tapped.
  // Braces matter: newer browsers return a promise here, which React would treat as clean-up.
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'start' });
  }, []);

  useEffect(() => {
    if (saved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saved]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  }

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

  return (
    <div ref={box} className="scroll-mt-24 space-y-4">
      <div className="rounded-[4px] border border-amber/50 bg-amber/[0.08] p-4">
        <h3 className="text-[17px] font-semibold text-ink">Save these {codes.length} codes now</h3>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">
          Each code opens one pack. They are shown only this once and cannot be recovered. Anyone
          who has a code can take its stone, so keep them private.
        </p>
      </div>
      <ol className="grid gap-2 sm:grid-cols-2">
        {codes.map((code, index) => (
          <li key={code} className="rounded-[4px] border border-line/[0.12] px-4 py-3">
            <div className="text-[12px] text-ink-muted">Pack No. {index + 1}</div>
            <div className="mt-0.5 select-all whitespace-nowrap font-mono text-[clamp(15px,4.6vw,19px)] font-semibold text-ink">
              {code}
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void copy()}>
          {copied === 'yes' ? 'Copied' : 'Copy codes and links'}
        </Button>
        <Button variant="secondary" onClick={openSheet}>
          Open printable cards
        </Button>
      </div>
      <p role="status" className="text-[12.5px] text-ink-muted empty:hidden">
        {copied === 'yes'
          ? 'Now paste them somewhere safe, such as your notes.'
          : copied === 'failed'
            ? 'Copying did not work. Write the codes down or take a screenshot.'
            : ''}
      </p>
      <label className="flex cursor-pointer items-start gap-3 text-[13.5px] text-ink">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
          className="mt-0.5 h-5 w-5 shrink-0 accent-emerald"
        />
        I have saved all {codes.length} codes
      </label>
      <Button variant="secondary" disabled={!saved || busy} onClick={onDone}>
        Done
      </Button>
      <Modal
        open={blocker.state === 'blocked'}
        onClose={() => blocker.reset?.()}
        title="Leave without saving the codes?"
        subtitle="You will not be able to see them again. Without its code, a pack cannot be opened, and you would have to cancel this pool and seal a new one."
      >
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => blocker.reset?.()}>Stay and save them</Button>
          <Button variant="secondary" onClick={() => blocker.proceed?.()}>
            Leave anyway
          </Button>
        </div>
      </Modal>
    </div>
  );
}
