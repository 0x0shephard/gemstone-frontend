import { keccak256, toBytes, zeroHash } from 'viem';
import { describe, expect, it } from 'vitest';
import {
  packCommitment,
  packOrder,
  packPoolRevealed,
  packPoolStatus,
  packSecretHash,
  parsePackTokenIds,
  verifyRevealedPool,
  type Hex,
} from './packs';

const keccak = (data: Hex) => keccak256(data);
const secret = `0x${'abcdef'.padStart(64, '0')}`;
const pool = {
  chainId: 42161,
  drawContract: '0x000000000000000000000000000000000000bEEF',
  nft: '0x000000000000000000000000000000000000cafE',
  tokenIds: ['12', '13', '14'],
  packHashes: ['a', 'b', 'c'].map((text) => keccak256(toBytes(text))),
  secretHash: packSecretHash(keccak, secret),
};

describe('pack draws', () => {
  // The same numbers are asserted by PackDraw.t.sol::testSharedVector.
  it('matches the PackDraw contract', () => {
    expect(pool.secretHash).toBe(
      '0x538d0220478d294d5978dc9631f908ab0449df44cc0d048559e7b34efdb0005f',
    );
    expect(packCommitment(keccak, pool)).toBe(
      '0x03d9ba096e582169c3e58d968c1da7a40825194399920a7a0a6230858dee4dc2',
    );
    expect(packOrder(keccak, 123456789n, secret, 10)).toEqual([9, 4, 6, 1, 2, 5, 0, 8, 7, 3]);
  });

  it('puts every stone in exactly one pack', () => {
    for (let seed = 0n; seed < 50n; seed += 1n) {
      const order = packOrder(keccak, seed, zeroHash, 10);
      expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    }
  });

  it('proves an untouched pool and rejects a changed one', () => {
    const revealed = { ...pool, commitment: packCommitment(keccak, pool), seed: '7', secret };
    expect(verifyRevealedPool(keccak, revealed).order).toEqual(packOrder(keccak, 7n, secret, 3));

    const swappedStone = { ...revealed, tokenIds: ['12', '14', '13'] };
    expect(verifyRevealedPool(keccak, swappedStone)).toMatchObject({
      commitmentMatches: false,
      order: null,
    });
    const swappedPack = { ...revealed, packHashes: [...pool.packHashes].reverse() };
    expect(verifyRevealedPool(keccak, swappedPack).order).toBeNull();
    const otherSecret = { ...revealed, secret: `0x${'1'.padStart(64, '0')}` };
    expect(verifyRevealedPool(keccak, otherSecret)).toMatchObject({
      secretMatches: false,
      order: null,
    });
  });

  it('accepts code hashes with or without 0x', () => {
    const bare = { ...pool, packHashes: pool.packHashes.map((hash) => hash.slice(2)) };
    expect(packCommitment(keccak, bare)).toBe(packCommitment(keccak, pool));
  });

  it('takes 2 to 50 different token numbers', () => {
    expect(parsePackTokenIds(['10', 11])).toEqual(['10', '11']);
    for (const bad of [null, [], ['1'], ['1', '1'], ['1', '0'], ['1', 'x'], Array(51).fill('1')]) {
      expect(parsePackTokenIds(bad)).toBeNull();
    }
  });

  it('reveals a pool only when no pack is left to open', () => {
    expect(packPoolStatus('open', 6, 5)).toBe('open');
    expect(packPoolStatus('open', 6, 6)).toBe('finished');
    expect(packPoolStatus('drawing', 6, 6)).toBe('drawing');
    expect(['drawing', 'open', 'finished', 'cancelled'].map((s) => packPoolRevealed(s as never))) //
      .toEqual([false, false, true, true]);
  });
});
