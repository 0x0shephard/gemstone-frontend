import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PromoClaimPage from './PromoClaimPage';

const mocks = vi.hoisted(() => ({ inspect: vi.fn(), claim: vi.fn(), funnel: vi.fn() }));
vi.mock('@/services/offchain/promo', () => ({
  inspectPromo: mocks.inspect,
  claimPromo: mocks.claim,
}));
vi.mock('@/hooks/useClaimFunnel', () => ({
  useClaimFunnel: (...args: unknown[]) => {
    mocks.funnel(...args);
    return vi.fn();
  },
}));
vi.mock('@/hooks/useData', () => ({
  useGem: (id: string) => ({
    data: id
      ? {
          name: 'Star Ruby 1.2',
          thumb: '#a00',
          color: '#a00',
          typeLabel: 'Ruby',
          caratsFmt: '1.20 ct',
          valueFmt: '$12',
        }
      : undefined,
  }),
}));
vi.mock('@/components/gift/ClaimSteps', () => ({
  ClaimSteps: ({ claimLabel, onClaim }: { claimLabel: string; onClaim: () => Promise<void> }) => (
    <button onClick={() => void onClaim().catch(() => undefined)}>{claimLabel}</button>
  ),
}));

const pack = {
  code: null,
  kind: 'pack',
  title: 'Star ruby pool',
  message: null,
  state: 'open',
  remaining: 1,
  sampleGemId: null,
  packPoolId: 'pool-1',
  packNumber: 3,
};

function openPack() {
  render(
    <MemoryRouter initialEntries={['/claim?kit=SECRETCODE234567']}>
      <PromoClaimPage />
    </MemoryRouter>,
  );
}

describe('opening a discovery pack', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the stone hidden until the pack is opened', async () => {
    mocks.inspect.mockResolvedValue(pack);
    mocks.claim.mockResolvedValue({ state: 'claimed', tokenId: '13', gemId: '17' });
    openPack();

    expect(await screen.findByText(/stays hidden until you open it/)).toBeInTheDocument();
    expect(screen.getByText(/discovery pack No\. 3/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /the odds/ })).toHaveAttribute('href', '/packs/pool-1');
    expect(screen.queryByText('Star Ruby 1.2')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Open my pack' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    expect(screen.getByRole('heading', { name: 'Star Ruby 1.2' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Star Ruby 1.2')).toBeInTheDocument();
    expect(screen.getByText('Your stone is in your wallet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sell it on the marketplace' })).toHaveAttribute(
      'href',
      '/gem/17',
    );
    expect(screen.getByRole('link', { name: 'Get the real stone' })).toHaveAttribute(
      'href',
      '/redeem',
    );
  });

  it('plays the opening to the end by itself, even when the stone is already loaded', async () => {
    mocks.inspect.mockResolvedValue(pack);
    mocks.claim.mockResolvedValue({ state: 'claimed', tokenId: '13', gemId: '17' });
    openPack();
    await userEvent.click(await screen.findByRole('button', { name: 'Open my pack' }));
    expect(screen.getByRole('dialog', { name: 'Opening your pack' })).toBeInTheDocument();
    expect(screen.queryByText('Star Ruby 1.2')).not.toBeInTheDocument();
    expect(screen.queryByText('Your stone is in your wallet')).not.toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'Star Ruby 1.2' }, { timeout: 4_000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveFocus();
  });

  it('closes the scene and keeps the pack sealed when the claim fails', async () => {
    mocks.inspect.mockResolvedValue(pack);
    let fail: (error: Error) => void = () => undefined;
    mocks.claim.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    openPack();
    await userEvent.click(await screen.findByRole('button', { name: 'Open my pack' }));
    // Nothing to skip to: the outcome is not known yet.
    await userEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    fail(new Error('Could not transfer'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Open my pack' })).toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
  });

  it('shows the stone without the scene to people who ask for less motion', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    mocks.inspect.mockResolvedValue(pack);
    mocks.claim.mockResolvedValue({ state: 'claimed', tokenId: '13', gemId: '17' });
    openPack();
    await userEvent.click(await screen.findByRole('button', { name: 'Open my pack' }));
    expect(await screen.findByText('Star Ruby 1.2')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('never sends the secret code to analytics', async () => {
    mocks.inspect.mockResolvedValue(pack);
    openPack();
    await screen.findByRole('button', { name: 'Open my pack' });
    expect(mocks.funnel).toHaveBeenLastCalledWith('gift', undefined, true);
    expect(JSON.stringify(mocks.funnel.mock.calls)).not.toContain('SECRETCODE');
  });

  it('says when a pack was already opened', async () => {
    mocks.inspect.mockResolvedValue({ ...pack, state: 'sold_out', remaining: 0 });
    openPack();
    expect(await screen.findByText('Already opened')).toBeInTheDocument();
  });
});
