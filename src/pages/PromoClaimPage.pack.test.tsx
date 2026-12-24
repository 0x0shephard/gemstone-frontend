import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
          color: '#a00',
          typeLabel: 'Ruby',
          caratsFmt: '1.20 ct',
          valueFmt: '$12',
        }
      : undefined,
  }),
}));
vi.mock('@/components/gift/ClaimSteps', () => ({
  ClaimSteps: ({ claimLabel, onClaim }: { claimLabel: string; onClaim: () => void }) => (
    <button onClick={onClaim}>{claimLabel}</button>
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

  it('keeps the stone hidden until the pack is opened', async () => {
    mocks.inspect.mockResolvedValue(pack);
    mocks.claim.mockResolvedValue({ state: 'claimed', tokenId: '13', gemId: '17' });
    openPack();

    expect(await screen.findByText(/stays hidden until you open it/)).toBeInTheDocument();
    expect(screen.getByText(/discovery pack No\. 3/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /the odds/ })).toHaveAttribute('href', '/packs/pool-1');
    expect(screen.queryByText('Star Ruby 1.2')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Open my pack' }));
    expect(await screen.findByText('Star Ruby 1.2')).toBeInTheDocument();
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
