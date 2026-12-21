import { createPublicClient, http, parseAbi, type Address } from 'viem';
import { arbitrum } from 'viem/chains';
import {
  PUBLIC_PAGES,
  SITE_ORIGIN,
  gemHead,
  injectHead,
  sitemapXml,
  type HeadInput,
} from '../../src/lib/seo.ts';

/**
 * Search and social previews for a browser-rendered site.
 *
 * Crawlers and chat apps (Google, WhatsApp, X, LinkedIn) read the HTML a page
 * is served with; this one is otherwise the same index.html everywhere. For the
 * public pages this edge function rewrites its title and description and adds
 * preview tags; for a gemstone it reads the stone from the chain and adds its
 * name, photo, price and Product structured data; and it serves /sitemap.xml.
 *
 * Any failure serves the page unchanged: metadata must never break the site.
 */

declare const Netlify: { env: { get(name: string): string | undefined } };

const registryAbi = parseAbi([
  'function getGem(uint256 gemId) view returns ((address seller,address custodian,string metadataURI,bytes32 certificateHash,uint256 priceUsd,uint256 tokenId,bytes32 redemptionRequestHash,uint8 status))',
]);
const nftAbi = parseAbi(['function tokenURI(uint256 tokenId) view returns (string)']);

/**
 * Crawlers and link-preview fetchers. Only they wait for a gemstone's chain and
 * IPFS lookup; people get the page at once and the app renders the stone.
 */
const PREVIEW_BOTS =
  /bot|crawl|spider|slurp|facebookexternalhit|embedly|whatsapp|telegram|discord|slack|linkedin|pinterest|skype|vkshare|redditbot|applebot|quora link preview|preview/i;

const LISTED = 4;
/** Listed, minted or being redeemed: a stone someone can look at. */
const INDEXABLE = new Set([4, 5, 6]);
const CACHE_MS = 10 * 60_000;
const cache = new Map<string, { at: number; value: unknown }>();

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}

function client() {
  const url = Netlify.env.get('VITE_RPC_URL') || 'https://arb1.arbitrum.io/rpc';
  return createPublicClient({ chain: arbitrum, transport: http(url, { timeout: 4_000 }) });
}

async function addresses(origin: string) {
  return cached('manifest', async () => {
    const manifest = (await (await fetch(`${origin}/deployment-manifest.json`)).json()) as {
      addresses: Record<string, Address>;
    };
    return { registry: manifest.addresses.GemRegistry, nft: manifest.addresses.DGENFT };
  });
}

const gateway = (uri: string) =>
  uri.startsWith('ipfs://')
    ? `https://gateway.pinata.cloud/ipfs/${uri.slice('ipfs://'.length).replace(/^ipfs\//, '')}`
    : uri;

async function gemPreview(origin: string, gemId: string): Promise<HeadInput | null> {
  return cached(`gem:${gemId}`, async () => {
    const chain = client();
    const { registry, nft } = await addresses(origin);
    const gem = await chain.readContract({
      address: registry,
      abi: registryAbi,
      functionName: 'getGem',
      args: [BigInt(gemId)],
    });
    if (!INDEXABLE.has(Number(gem.status))) return null;
    // A minted token's own URI carries a corrected picture; the registry the original.
    const uri =
      gem.tokenId > 0n
        ? await chain
            .readContract({
              address: nft,
              abi: nftAbi,
              functionName: 'tokenURI',
              args: [gem.tokenId],
            })
            .catch(() => gem.metadataURI)
        : gem.metadataURI;
    // The site's own cached /ipfs proxy answers in about a second; Pinata can take 4–5.
    const read = (source: string, ms: number) =>
      fetch(source, { signal: AbortSignal.timeout(ms) }).then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      });
    const firstParty = uri.startsWith('ipfs://')
      ? `${origin}/ipfs/${uri.slice('ipfs://'.length).replace(/^ipfs\//, '')}`
      : uri;
    const metadata = (await Promise.any([read(firstParty, 8_000), read(gateway(uri), 8_000)]).catch(
      () => ({}),
    )) as { name?: string; image?: string; description?: string };
    const image = metadata.image
      ? `${SITE_ORIGIN}/.netlify/images?url=${encodeURIComponent(gateway(metadata.image))}&w=1200`
      : undefined;
    return gemHead({
      gemId,
      name: metadata.name?.trim() || `Gemstone DGE-${gemId}`,
      priceUsd: Number(gem.priceUsd / 10n ** 16n) / 100,
      image,
      available: Number(gem.status) === LISTED,
      description: metadata.description,
    });
  });
}

/** Gem ids that exist, read in batches until the registry runs out. */
async function gemIds(origin: string): Promise<string[]> {
  return cached('gems', async () => {
    const chain = client();
    const { registry } = await addresses(origin);
    const found: string[] = [];
    for (let start = 1; start < 2_000; start += 50) {
      const ids = Array.from({ length: 50 }, (_, index) => BigInt(start + index));
      const results = await chain.multicall({
        allowFailure: true,
        contracts: ids.map((id) => ({
          address: registry,
          abi: registryAbi,
          functionName: 'getGem' as const,
          args: [id] as const,
        })),
      });
      let missing = 0;
      results.forEach((result, index) => {
        if (result.status !== 'success') {
          missing += 1;
          return;
        }
        if (INDEXABLE.has(Number(result.result.status))) found.push(ids[index].toString());
      });
      if (missing > 0) break;
    }
    return found;
  });
}

export default async (request: Request, context: { next: () => Promise<Response> }) => {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/sitemap.xml') {
    try {
      const gems = await gemIds(url.origin);
      const xml = sitemapXml([
        ...Object.entries(PUBLIC_PAGES).map(([page, meta]) => ({
          path: page,
          priority: meta.priority,
        })),
        ...gems.map((id) => ({ path: `/gem/${id}`, priority: 0.7 })),
      ]);
      return new Response(xml, {
        headers: {
          'content-type': 'application/xml; charset=utf-8',
          'cache-control': 'public, max-age=3600',
        },
      });
    } catch {
      return context.next();
    }
  }

  const response = await context.next();
  if (!response.headers.get('content-type')?.includes('text/html')) return response;
  try {
    const gemMatch = /^\/gem\/(\d{1,10})$/.exec(path);
    if (gemMatch && !PREVIEW_BOTS.test(request.headers.get('user-agent') ?? '')) return response;
    const head = gemMatch
      ? await gemPreview(url.origin, gemMatch[1])
      : PUBLIC_PAGES[path]
        ? { ...PUBLIC_PAGES[path], url: `${SITE_ORIGIN}${path === '/' ? '' : path}` }
        : null;
    if (!head) return response;
    const html = injectHead(await response.text(), head);
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    return new Response(html, { status: response.status, headers });
  } catch {
    return response;
  }
};

export const config = {
  path: ['/', '/marketplace', '/auctions', '/about', '/opensea', '/gem/*', '/sitemap.xml'],
};
