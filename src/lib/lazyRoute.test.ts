import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadChunk } from './lazyRoute';

const reload = vi.fn();

beforeEach(() => {
  sessionStorage.clear();
  reload.mockClear();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, reload },
  });
});

afterEach(() => sessionStorage.clear());

const staleChunk = () =>
  Promise.reject(
    new TypeError(
      'Failed to fetch dynamically imported module: https://digitalcarat.io/assets/LandingPage-DLOadT1f.js',
    ),
  );

describe('loadChunk', () => {
  it('reloads once when a chunk has been replaced by a deploy', async () => {
    // Never settles — the page is being replaced — so the reload is the assertion.
    void loadChunk(staleChunk);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it.each([
    "'text/html' is not a valid JavaScript MIME type.",
    'Importing a module script failed.',
    'error loading dynamically imported module: https://digitalcarat.io/assets/A.js',
    'Unable to preload CSS for /assets/GemDetailPage-abc.css',
  ])('recognises the wording of every browser: %s', async (message) => {
    void loadChunk(() => Promise.reject(new TypeError(message)));
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('does not reload twice in a row, so a persistent failure surfaces', async () => {
    void loadChunk(staleChunk);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    // After the reload the app shell loads, then the page inside it fails again.
    await loadChunk(() => Promise.resolve({ default: () => null }));
    await expect(loadChunk(staleChunk)).rejects.toThrow(/failed to fetch/i);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads again for a later deploy in the same tab', async () => {
    sessionStorage.setItem('dc:chunk-reload', String(Date.now() - 61_000));
    void loadChunk(staleChunk);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('never reloads by itself when it cannot remember having done so', async () => {
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    await expect(loadChunk(staleChunk)).rejects.toThrow(/failed to fetch/i);
    expect(reload).not.toHaveBeenCalled();
    blocked.mockRestore();
  });

  it('rethrows a real module error rather than looping on it', async () => {
    // A syntax error inside the module also rejects the import. Reloading for
    // that would hide the fault behind an endless refresh.
    const broken = () => Promise.reject(new SyntaxError('Unexpected token'));
    await expect(loadChunk(broken)).rejects.toThrow(SyntaxError);
    expect(reload).not.toHaveBeenCalled();
  });
});
