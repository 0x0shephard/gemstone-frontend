import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { keccak256, toBytes } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PacksPage from './PacksPage';
import type { PackPool } from '@/services/offchain/packs';
import { packCommitment, packOrder, packSecretHash } from '../../supabase/functions/_shared/packs';

const mocks = vi.hoisted(() => ({ pools: vi.fn(), getGem: vi.fn() }));
vi.mock('@/services/offchain/packs', () => ({ listPackPools: mocks.pools }));
vi.mock('@/services', () => ({ dataService: { getGem: mocks.getGem } }));

const keccak = (data: `0x${string}`) => keccak256(data);
const secret = `0x${'7'.padStart(64, '0')}`;
const packHashes = ['a', 'b', 'c'].map((text) => keccak256(toBytes(text)));
const tokenIds = ['12', '13', '14'];
const drawContract = '0x000000000000000000000000000000000000bEEF';
const nft = '0x000000000000000000000000000000000000cafE';
const secretHash = packSecretHash(keccak, secret);
const commitment = packCommitment(keccak, {
  chainId: 42161,
  drawContract,
  nft,
  tokenIds,
  packHashes,
  secretHash,
});

function pool(overrides: Partial<PackPool> = {}, proof: Partial<PackPool['proof']> = {}): PackPool {
  return {
    id: 'pool-1',
    title: 'Star ruby pool',
    message: null,
    status: 'open',
    stones: tokenIds.map((tokenId, index) => ({
      tokenId,
      gemId: String(16 + index),
      opened: index === 0,
      openedAt: index === 0 ? '2026-12-24T00:05:00Z' : null,
    })),
    packs: 3,
    opened: 1,
    createdAt: '2026-12-24T00:00:00Z',
    cancelledAt: null,
    cancelReason: null,
    proof: {
      chainId: 42161,
      nft,
      drawContract,
      commitment,
      secretHash,
      requestTxHash: null,
      drawId: '1',
      seed: '99',
      drawnAt: '2026-12-24T00:01:00Z',
      secret: null,
      packHashes: null,
      ...proof,
    },
    ...overrides,
  };
}

function open(path: string) {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/packs" element={<PacksPage />} />
          <Route path="/packs/:poolId" element={<PacksPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('discovery packs page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const values: Record<string, number> = { '16': 100, '17': 40, '18': 60 };
    mocks.getGem.mockImplementation(async (id: bigint) => ({
      gemId: id,
      name: `Stone ${id}`,
      value: values[String(id)],
      valueFmt: `$${values[String(id)]}`,
      caratsFmt: '1.00 ct',
      typeLabel: 'Ruby',
      color: '#a00',
      thumb: '',
    }));
  });

  it('gives the odds and average of what can still be won, and hides the draw', async () => {
    mocks.pools.mockResolvedValue([pool()]);
    open('/packs/pool-1');

    expect(await screen.findByText('2 of 3')).toBeInTheDocument();
    expect(screen.getByText('1 in 2 (50%)')).toBeInTheDocument();
    // The $100 stone is gone, so only $40 and $60 count.
    await waitFor(() => expect(screen.getByText('$50')).toBeInTheDocument());
    expect(screen.getByText('Found in a pack')).toBeInTheDocument();
    expect(screen.getByText('Just opened')).toBeInTheDocument();
    // $40 is within 0.7–1x of the $50 average, $60 within 1–2x.
    expect(screen.getAllByText('50% · 1 stone')).toHaveLength(2);
    expect(screen.getAllByText('Still in a pack')).toHaveLength(2);
    expect(screen.getByText('Published when no pack is left to open')).toBeInTheDocument();
    expect(screen.queryByText(/Pack 1:/)).not.toBeInTheDocument();
  });

  it('rechecks a finished draw in the browser and says what each pack held', async () => {
    mocks.pools.mockResolvedValue([
      pool({ status: 'finished', opened: 3 }, { secret, packHashes }),
    ]);
    open('/packs/pool-1');

    expect(await screen.findByText(/the draw is genuine/)).toBeInTheDocument();
    const first = packOrder(keccak, 99n, secret, 3)[0];
    expect(screen.getByText(new RegExp(`Pack 1: DGE-${16 + first}`))).toBeInTheDocument();
  });

  it('warns when the published data was changed', async () => {
    mocks.pools.mockResolvedValue([
      pool(
        { status: 'finished', opened: 3 },
        { secret, packHashes: [packHashes[1], packHashes[0], packHashes[2]] },
      ),
    ]);
    open('/packs/pool-1');
    expect(await screen.findByText(/does not match the fingerprint/)).toBeInTheDocument();
    expect(screen.queryByText(/Pack 1:/)).not.toBeInTheDocument();
  });

  it('shows why a pool was cancelled', async () => {
    mocks.pools.mockResolvedValue([
      pool({ status: 'cancelled', cancelReason: 'Cards were lost.' }, { secret, packHashes }),
    ]);
    open('/packs/pool-1');
    expect(await screen.findByText(/Cards were lost\./)).toBeInTheDocument();
    expect(screen.getAllByText('Returned to Digital Carat')).toHaveLength(2);
  });
});
