# Discovery packs

A pool of 2 to 50 stones is sealed into the same number of packs, one stone each. Chainlink decides
which stone goes in which pack. Packs are opened at `/claim?kit=CODE`; pools are shown at `/packs`.

**Packs are not on sale.** There is no payment code and robots.txt excludes the page. It is in the menu
for everyone (Louis, 2026-12-26), but opening a pack needs the code on its card. Paid mystery packs can fall under gambling, lottery and financial-market rules, so selling
needs a lawyer's answer for each country first.

## The draw

1. `v1-packs` (`admin_seal`) reserves the stones, creates one secret code per pack and a random
   32-byte secret, and computes a commitment over the chain, the draw contract, the NFT contract, the
   token ids, the pack code hashes and the hash of the secret.
2. `admin_draw` sends the commitment to `PackDraw.requestDraw` on Arbitrum. The contract accepts a
   commitment once and asks Chainlink VRF v2.5 for one random number, paid in ETH.
3. The order is a Fisher–Yates shuffle of (random number, secret), computed by `packOrder` in
   `_shared/packs.ts` and identically by `PackDraw.packOrder`.
4. When no pack is left to open, or the pool is cancelled, the secret and the code hashes are
   published and `/packs/:id` repeats the whole check in the visitor's browser.

## What is and is not guaranteed

- Digital Carat cannot choose the random number, change the pool after the commitment, or draw the
  same pool twice.
- The app never shows what an unopened pack holds, to staff either. The secret is stored in the
  database, so someone with direct database or service-key access could work it out.
- An admin can cancel a pool and seal a new one. The cancellation, its reason and the full draw are
  published, so it cannot be done quietly.

## Operating notes

- `PACK_DRAW_ADDRESS` (Edge secret) is the deployed `PackDraw`. Without it, sealing answers 503.
- The operator wallet pays the draw, about 0.00001 ETH. The code refuses a fee above 0.0005 ETH.
- Codes are shown once. If they are lost, cancel the pool and seal again.
- If Chainlink has not answered after two minutes, use "Continue the draw". It never draws twice.
