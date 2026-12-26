import { lazy, type ComponentType } from 'react';

/**
 * `React.lazy` that survives a deploy landing mid-session.
 *
 * Vite fingerprints every chunk, and Netlify publishes atomically: the moment a
 * new build goes live the previous build's filenames stop existing. A browser
 * holding the old `index.html` still references them, so the next route change
 * throws "Failed to fetch dynamically imported module" — for a page that is
 * perfectly healthy, on a site that is perfectly up.
 *
 * Reloading fixes it because the reload fetches the current HTML with the
 * current hashes. That is what this does automatically, once.
 */

const RELOAD_KEY = 'dc:chunk-reload';

/**
 * A second failure this soon after a reload means the reload did not help.
 *
 * Time, not "cleared by the next successful load": the app shell loads before
 * the page inside it, so its success would clear the mark and a page that keeps
 * failing would reload for ever.
 */
const RELOAD_WINDOW_MS = 60_000;

/** Records a reload and says whether it may go ahead. */
function mayReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY));
    if (Date.now() - last < RELOAD_WINDOW_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    return true;
  } catch {
    // Storage is unavailable in some privacy modes. With no way to remember the
    // reload it could repeat for ever, so leave it to the error page's button.
    return false;
  }
}

/**
 * True for the specific failure of a chunk that is no longer on the server.
 *
 * Narrow on purpose: a genuine syntax error inside a module also rejects the
 * import, and reloading the page for that would hide the real fault. Each
 * browser words it differently, and the wording also depends on whether the
 * server answered 404 or with an HTML page.
 */
export function isStaleChunkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    // Chrome, Edge
    /failed to fetch dynamically imported module/i.test(message) ||
    // Firefox
    /error loading dynamically imported module/i.test(message) ||
    // Safari: missing file, then an HTML page in its place
    /importing a module script failed/i.test(message) ||
    /is not a valid JavaScript MIME type/i.test(message) ||
    // Vite, for a page's stylesheet
    /unable to preload css/i.test(message)
  );
}

/**
 * Loads a chunk, reloading the page once if it has been deployed away.
 *
 * Exported separately from {@link lazyRoute} so the recovery can be tested
 * without reaching into React's lazy internals to trigger the factory.
 */
export function loadChunk<T>(factory: () => Promise<T>): Promise<T> {
  return factory().catch((error: unknown) => {
    if (!isStaleChunkError(error) || !mayReload()) throw error;
    window.location.reload();
    // The page is being replaced; never resolving avoids flashing an error
    // boundary for the moment before it goes.
    return new Promise<T>(() => {});
  });
}

// Mirrors React's own `lazy` signature. `ComponentType<any>` is what React
// declares, and narrowing it here rejects perfectly valid components that take
// props — `Web3Providers` takes `children`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyRoute<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(() => loadChunk(factory));
}
