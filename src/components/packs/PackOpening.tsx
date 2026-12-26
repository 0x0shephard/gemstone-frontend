import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GemThumb } from '@/components/gem/GemThumb';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/cn';
import type { DecoratedGem } from '@/services/types';
import { SealedPack } from './SealedPack';

/** Shaking lasts at least this long, so a fast transfer still gets its moment. */
const MIN_SHAKE_MS = 900;
const TEAR_MS = 1_100;
/** If the stone's details never load, give way to the page, which says what happened. */
const DETAILS_TIMEOUT_MS = 8_000;

/** People who ask for less motion go straight to their stone, without this scene. */
export function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * The opening of a pack, full screen: it shakes while the stone is on its way,
 * tears, and the stone rises out. It only plays what the server already
 * decided. `ready` means the claim has succeeded; a failed claim unmounts it.
 */
export function PackOpening({
  number,
  ready,
  gem,
  onDone,
}: {
  number?: number | null;
  ready: boolean;
  gem?: DecoratedGem | null;
  onDone: () => void;
}) {
  const [stage, setStage] = useState<'shaking' | 'tearing' | 'revealed'>('shaking');
  const [skipped, setSkipped] = useState(false);
  const [startedAt] = useState(() => Date.now());
  const dialog = useRef<HTMLDivElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  const hasGem = Boolean(gem);
  const canSkip = ready && hasGem && stage !== 'revealed';

  useEffect(() => {
    if (!ready) return;
    if (!hasGem) {
      const timer = window.setTimeout(onDone, DETAILS_TIMEOUT_MS);
      return () => window.clearTimeout(timer);
    }
    if (stage === 'revealed') return;
    const wait =
      stage === 'tearing' ? TEAR_MS : Math.max(0, MIN_SHAKE_MS - (Date.now() - startedAt));
    const next = stage === 'tearing' ? 'revealed' : 'tearing';
    const timer = window.setTimeout(() => setStage(next), wait);
    return () => window.clearTimeout(timer);
  }, [ready, hasGem, stage, startedAt, onDone]);

  // Hold the page still behind the scene, and hand focus back afterwards.
  useEffect(() => {
    const before = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);

  useEffect(() => {
    if (stage === 'revealed') continueButton.current?.focus({ preventScroll: true });
  }, [stage]);

  function skip() {
    if (!canSkip) return;
    setSkipped(true);
    setStage('revealed');
  }

  const revealed = stage === 'revealed';
  const rise = !skipped && 'animate-dcrise [animation-fill-mode:both]';

  return createPortal(
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label="Opening your pack"
      tabIndex={-1}
      onClick={skip}
      onKeyDown={(event) => {
        if (event.key === 'Escape') skip();
        // One control at most: keep the keyboard inside the scene.
        if (event.key === 'Tab') {
          event.preventDefault();
          dialog.current?.querySelector('button')?.focus();
        }
      }}
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-7 overflow-y-auto overflow-x-hidden bg-[radial-gradient(circle_at_50%_42%,#12463a,#06140f_68%)] px-5 py-8 text-center text-[#f8f5f0] outline-none"
    >
      <p role="status" className="sr-only">
        {revealed && gem ? `Your pack held ${gem.name}` : 'Opening your pack'}
      </p>

      <div className="relative flex h-[280px] w-full max-w-[300px] shrink-0 items-center justify-center">
        <div
          aria-hidden
          className={cn(
            'absolute h-[300px] w-[300px] rounded-full bg-[radial-gradient(circle,rgba(230,207,134,.55),transparent_66%)]',
            stage === 'shaking' && 'animate-dcpulse',
            stage === 'tearing' && 'scale-125 transition-transform duration-1000',
          )}
        />
        {!skipped && (
          <div
            aria-hidden
            className={cn(
              'absolute transition-[transform,opacity] duration-500 ease-in',
              stage === 'shaking' && 'animate-dcshake',
              revealed && 'translate-y-24 opacity-0',
            )}
          >
            {stage !== 'shaking' && (
              <div className="absolute inset-x-2 bottom-[196px] z-0 h-[150px] origin-bottom animate-dcbeam bg-gradient-to-t from-[#fff6d8] to-transparent [clip-path:polygon(0_0,100%_0,82%_100%,18%_100%)]" />
            )}
            <SealedPack number={number} tearing={stage !== 'shaking'} />
          </div>
        )}
        {/* Mounted before it is shown, so the photo is loaded when it appears. */}
        {ready && gem && (
          <div
            aria-hidden={!revealed}
            className={cn(
              'relative w-[225px] rounded-[4px] shadow-[0_24px_70px_rgba(0,0,0,.55)]',
              !revealed && 'opacity-0',
              revealed && !skipped && 'animate-dcemerge',
            )}
          >
            <GemThumb gem={gem} height={280} showTag={false} showCarat={false} />
          </div>
        )}
      </div>

      <div className="flex min-h-[170px] flex-col items-center">
        {revealed && gem ? (
          <>
            <p className={cn('text-[12.5px] text-[#e6cf86]', rise, '[animation-delay:.45s]')}>
              Your pack held
            </p>
            <h2
              className={cn(
                'mt-1 font-display text-[28px] font-medium tracking-[-0.02em]',
                rise,
                '[animation-delay:.6s]',
              )}
            >
              {gem.name}
            </h2>
            <p className={cn('mt-1.5 text-[14px] text-[#d5d9d2]', rise, '[animation-delay:.8s]')}>
              {gem.typeLabel}, {gem.caratsFmt}
            </p>
            <p className={cn('mt-1.5 font-mono text-[20px]', rise, '[animation-delay:1s]')}>
              {gem.valueFmt}
            </p>
            <div className={cn('mt-5', rise, '[animation-delay:1.2s]')}>
              <Button ref={continueButton} onClick={onDone}>
                Continue
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="font-display text-[20px]">Opening your pack…</p>
            <p className="mt-1.5 max-w-[280px] text-[13px] leading-relaxed text-[#d5d9d2]">
              {ready
                ? 'Your stone is on its way out.'
                : 'The stone is being sent to your wallet. This can take a few seconds.'}
            </p>
            {canSkip && (
              <button
                type="button"
                onClick={skip}
                className="mt-3 px-4 py-2 text-[12.5px] text-[#d5d9d2] underline underline-offset-4"
              >
                Skip
              </button>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
