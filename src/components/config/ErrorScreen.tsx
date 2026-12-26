import { useEffect } from 'react';
import { useRouteError } from 'react-router-dom';
import { isStaleChunkError } from '@/lib/lazyRoute';
import { captureError } from '@/lib/telemetry';

/** What a visitor sees instead of a raw error. A reload fixes most causes. */
export function ErrorScreen({ error }: { error?: unknown }) {
  const updated = isStaleChunkError(error);
  return (
    <main
      role="alert"
      className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <h1 className="font-display text-[24px] font-medium text-ink">
        {updated ? 'A new version is ready' : 'Something went wrong'}
      </h1>
      <p className="text-[14px] leading-relaxed text-ink-muted">
        {updated
          ? 'Digital Carat was updated while this page was open, or your connection dropped. Reload to continue.'
          : 'Digital Carat encountered an unexpected error. Reload the page to try again.'}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-4">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="h-11 rounded-[4px] bg-emerald px-6 text-[14px] font-semibold text-white"
        >
          Reload
        </button>
        <a href="/" className="text-[13px] text-emerald hover:underline">
          Go to the home page
        </a>
      </div>
    </main>
  );
}

/** The router's error page. Without one it prints the raw error message. */
export function RouteErrorScreen() {
  const error = useRouteError();
  useEffect(() => captureError(error), [error]);
  return <ErrorScreen error={error} />;
}
