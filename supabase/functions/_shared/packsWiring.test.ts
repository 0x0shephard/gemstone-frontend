import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = (name: string) =>
  readFileSync(join(process.cwd(), 'supabase/functions', name, 'index.ts'), 'utf8');

/** What a pack holds must stay unknown, to staff too, until no pack is left to open. */
describe('discovery packs keep their contents secret', () => {
  const packs = source('v1-packs');
  const promo = source('v1-promo');

  it('publishes the secret and code hashes only for a revealed pool', () => {
    expect(packs).toContain('secret: revealed ? pool.secret : null');
    expect(packs).toMatch(/packHashes: revealed\s*\?/);
    // The secret is otherwise used only to compute the settled order.
    expect(packs.match(/pool\.secret\b/g)).toHaveLength(2);
  });

  it('never writes codes, the secret or the order to the audit log', () => {
    for (const call of packs.match(/await audit\([\s\S]*?\}\);/g) ?? []) {
      expect(call).not.toMatch(/codes|secret|order|seed/i);
    }
  });

  it('hides packs from the promotions endpoint, and the stone from inspect', () => {
    expect(promo.match(/\.in\('kind', \['promo', 'kit'\]\)/g)).toHaveLength(2);
    expect(promo).toContain("campaign.kind === 'pack' ? null : stats.sampleGemId");
    expect(promo.match(/listed\.has\(String\(row\.campaign_id\)\)/g)).toHaveLength(2);
  });

  it('sends the draw request under the shared operator lease', () => {
    const lease = packs.indexOf('claimGiftTransferLease(admin, holder)');
    const send = packs.indexOf('await writeAndConfirm(');
    expect(lease).toBeGreaterThan(-1);
    expect(send).toBeGreaterThan(lease);
    expect(
      packs.indexOf('if (!retainLease) await releaseGiftTransferLease(admin, holder)'),
    ).toBeGreaterThan(send);
  });
});
