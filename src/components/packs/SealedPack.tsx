import { cn } from '@/lib/cn';

/**
 * The foil pack. `opened` shows it without its top strip; `tearing` plays the
 * strip coming off. Purely decorative, so it is hidden from screen readers.
 */
export function SealedPack({
  number,
  total,
  opened = false,
  tearing = false,
  className,
}: {
  number?: number | null;
  total?: number;
  opened?: boolean;
  tearing?: boolean;
  className?: string;
}) {
  return (
    <div aria-hidden className={cn('relative mx-auto h-[230px] w-[160px] select-none', className)}>
      <div
        className={cn(
          'absolute inset-x-0 top-0 z-10 h-[34px] rounded-t-[4px] border border-[#c9a227]/40 bg-[#0b3b2c]',
          'motion-safe:transition-[transform,opacity] motion-safe:duration-700 motion-safe:ease-out',
          tearing && 'animate-dctear',
          opened && '-translate-y-10 translate-x-6 rotate-[14deg] opacity-0',
        )}
      >
        <div className="mt-[11px] text-center font-mono text-[8px] uppercase tracking-[0.24em] text-[#e6cf86]">
          Tear to reveal
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-0 top-[33px] overflow-hidden rounded-b-[4px] border border-t-0 border-[#c9a227]/40 bg-gradient-to-br from-[#f8f5f0] via-[#efe8da] to-[#e2d6be]">
        <div className="pt-7 text-center font-display text-[12px] tracking-[0.24em] text-[#0b3b2c]">
          DIGITAL CARAT
        </div>
        <div className="mx-auto mt-2 h-px w-10 bg-[#c9a227]" />
        <div className="mt-2 text-center text-[9.5px] uppercase tracking-[0.2em] text-[#666e76]">
          Discovery pack
        </div>
        <svg viewBox="0 0 64 56" className="mx-auto mt-4 h-[54px]" fill="none">
          <path
            d="M12 4h40l10 16-30 32L2 20 12 4Z M2 20h60 M22 20l10 32 10-32 M12 4l10 16L32 4l10 16L52 4"
            stroke="#0b3b2c"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
        {number ? (
          <div className="mt-3 text-center font-mono text-[10px] text-[#434a51]">
            No. {number}
            {total ? ` / ${total}` : ''}
          </div>
        ) : null}
      </div>
    </div>
  );
}
