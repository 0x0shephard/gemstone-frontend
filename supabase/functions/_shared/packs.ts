/**
 * How a discovery pack pool is committed, drawn and checked.
 *
 * One file for the server and the browser, so the page that proves a draw runs
 * the same code that made it. It mirrors `PackDraw.sol` (contracts repo); a
 * vector asserted by both test suites keeps them in step. Dependency-free: the
 * caller passes viem's `keccak256`, because the two sides import viem by
 * different names.
 */

export type Hex = `0x${string}`;
export type Keccak = (data: Hex) => Hex;

/** The contract accepts 2–100; the API stays lower to keep one request quick. */
export const MIN_PACKS = 2;
export const MAX_PACKS = 50;

const word = (value: bigint): string => value.toString(16).padStart(64, '0');
const bytes32 = (value: string): string => {
  if (!/^0x[0-9a-f]{64}$/i.test(value)) throw new Error('Expected a 32-byte hex value');
  return value.slice(2).toLowerCase();
};
const address = (value: string): string => {
  if (!/^0x[0-9a-f]{40}$/i.test(value)) throw new Error('Expected an address');
  return value.slice(2).toLowerCase().padStart(64, '0');
};

/** `keccak256(abi.encode(secret))` */
export function packSecretHash(keccak: Keccak, secret: string): Hex {
  return keccak(`0x${bytes32(secret)}`);
}

export interface PackCommitment {
  chainId: number;
  drawContract: string;
  nft: string;
  tokenIds: readonly string[];
  /** SHA-256 of each pack's code (`kitCodeHash`), pack 1 first; with or without 0x. */
  packHashes: readonly string[];
  secretHash: string;
}

/** `PackDraw.commitmentOf`: everything that is fixed before the random number exists. */
export function packCommitment(keccak: Keccak, input: PackCommitment): Hex {
  const { tokenIds, packHashes } = input;
  const headWords = 6;
  const tokensOffset = headWords * 32;
  const hashesOffset = tokensOffset + 32 * (1 + tokenIds.length);
  return keccak(
    `0x${[
      word(BigInt(input.chainId)),
      address(input.drawContract),
      address(input.nft),
      word(BigInt(tokensOffset)),
      word(BigInt(hashesOffset)),
      bytes32(input.secretHash),
      word(BigInt(tokenIds.length)),
      ...tokenIds.map((id) => word(BigInt(id))),
      word(BigInt(packHashes.length)),
      ...packHashes.map((hash) => bytes32(hash.startsWith('0x') ? hash : `0x${hash}`)),
    ].join('')}`,
  );
}

/** `PackDraw.packOrder`: pack `i` holds stone `order[i]` of the committed list. */
export function packOrder(keccak: Keccak, seed: bigint, secret: string, count: number): number[] {
  const entropy = keccak(`0x${word(seed)}${bytes32(secret)}`);
  const order = Array.from({ length: count }, (_, index) => index);
  for (let i = count - 1; i > 0; i -= 1) {
    const j = Number(BigInt(keccak(`0x${bytes32(entropy)}${word(BigInt(i))}`)) % BigInt(i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

export interface RevealedPool extends PackCommitment {
  commitment: string;
  seed: string;
  secret: string;
}

/**
 * Rechecks a finished pool from its published parts. `order` is null when
 * something does not match what was committed on-chain before the draw.
 */
export function verifyRevealedPool(
  keccak: Keccak,
  pool: RevealedPool,
): { secretMatches: boolean; commitmentMatches: boolean; order: number[] | null } {
  const secretMatches =
    packSecretHash(keccak, pool.secret).toLowerCase() === pool.secretHash.toLowerCase();
  const commitmentMatches =
    packCommitment(keccak, pool).toLowerCase() === pool.commitment.toLowerCase();
  return {
    secretMatches,
    commitmentMatches,
    order:
      secretMatches && commitmentMatches
        ? packOrder(keccak, BigInt(pool.seed), pool.secret, pool.tokenIds.length)
        : null,
  };
}

/** Distinct token numbers from a request body, or null when the list is not usable. */
export function parsePackTokenIds(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const ids = raw.map((value) => String(value).trim());
  if (ids.length < MIN_PACKS || ids.length > MAX_PACKS) return null;
  if (!ids.every((id) => /^[1-9]\d{0,9}$/.test(id))) return null;
  return new Set(ids).size === ids.length ? ids : null;
}

export type PackPoolStatus = 'drawing' | 'open' | 'finished' | 'cancelled';

/** `finished` is never stored: a pool is finished once every pack has been opened. */
export function packPoolStatus(
  stored: 'drawing' | 'open' | 'cancelled',
  packs: number,
  opened: number,
): PackPoolStatus {
  return stored === 'open' && opened >= packs ? 'finished' : stored;
}

/** The secret and code hashes may be published only when no pack can be opened any more. */
export function packPoolRevealed(status: PackPoolStatus): boolean {
  return status === 'finished' || status === 'cancelled';
}
