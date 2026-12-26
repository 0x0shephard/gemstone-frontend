import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { cn } from '@/lib/cn';
import type { PackPool } from '@/services/offchain/packs';

const CODE_LENGTH = 16;
const clean = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, '');

/**
 * Every pack in the pool. Picking one asks for the code on its card, then hands
 * over to the claim page. The code, not the picked number, decides which pack
 * opens; packs are not on sale, so there is no way to open one without a code.
 */
export function PackPicker({ pool }: { pool: PackPool }) {
  const navigate = useNavigate();
  const [picked, setPicked] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const opened = new Set(pool.openedPacks ?? []);
  const ready = pool.status === 'open';
  const complete = clean(code).length === CODE_LENGTH;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (complete) navigate(`/claim?kit=${encodeURIComponent(code.trim())}`);
  }

  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-[15px] font-semibold text-ink">Choose your pack</h3>
        <p className="mt-1 text-[12.5px] leading-relaxed text-ink-muted">
          {ready
            ? 'Tap the number printed on your card. Packs are not on sale yet, so you need a card to open one.'
            : 'The packs can be opened as soon as the random draw is done.'}
        </p>
      </div>
      <Card className="space-y-5 p-5">
        <ul className="flex flex-wrap gap-3">
          {Array.from({ length: pool.packs }, (_, index) => index + 1).map((number) => {
            const isOpened = opened.has(number);
            return (
              <li key={number}>
                <button
                  type="button"
                  disabled={!ready || isOpened}
                  aria-pressed={picked === number}
                  aria-label={`Pack No. ${number}${isOpened ? ', already opened' : ''}`}
                  onClick={() => setPicked(number)}
                  className={cn(
                    'flex h-[112px] w-[78px] flex-col overflow-hidden rounded-[4px] border bg-gradient-to-br from-[#f8f5f0] to-[#e2d6be] text-center transition-shadow',
                    picked === number
                      ? 'border-emerald ring-2 ring-emerald'
                      : 'border-[#c9a227]/40 enabled:hover:shadow-lift',
                    isOpened && 'opacity-40',
                  )}
                >
                  {!isOpened && <span aria-hidden className="block h-[16px] w-full bg-[#0b3b2c]" />}
                  <span className="flex flex-1 flex-col items-center justify-center gap-1.5">
                    <svg aria-hidden viewBox="0 0 64 56" className="h-[24px]" fill="none">
                      <path
                        d="M12 4h40l10 16-30 32L2 20 12 4Z M2 20h60 M22 20l10 32 10-32"
                        stroke="#0b3b2c"
                        strokeWidth="2"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span className="font-mono text-[11px] text-[#434a51]">
                      {isOpened ? 'Opened' : `No. ${number}`}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {picked !== null && (
          <form
            onSubmit={submit}
            className="grid gap-3 sm:max-w-md"
            aria-label={`Open pack No. ${picked}`}
          >
            <Field
              autoFocus
              label={`Code on the card for pack No. ${picked}`}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="font-mono tracking-[0.08em]"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <Button type="submit" disabled={!complete}>
              Continue to open
            </Button>
          </form>
        )}
      </Card>
    </section>
  );
}
