/**
 * Search and social-preview metadata.
 *
 * The site renders in the browser, so a crawler or a chat app fetching a page
 * sees only index.html. The Netlify edge function (netlify/edge-functions/seo.ts)
 * uses these helpers to give each public page its own title, description,
 * preview card and, for a gemstone, Product structured data, and to serve the
 * sitemap. Pure, so vitest can check it.
 */

export const SITE_ORIGIN = 'https://digitalcarat.io';
export const DEFAULT_IMAGE = `${SITE_ORIGIN}/brand/opensea-banner.png`;

export interface PageMeta {
  title: string;
  description: string;
  /** Sitemap priority, 0–1. */
  priority: number;
}

/** Public pages worth indexing. Staff portals, claims and accounts stay out. */
export const PUBLIC_PAGES: Record<string, PageMeta> = {
  '/': {
    title: 'Digital Carat · Tokenized Gemstones',
    description:
      'Buy, hold and trade real, graded gemstones as tokens on Arbitrum. Each token is one physical stone in custody, redeemable for the stone itself.',
    priority: 1,
  },
  '/marketplace': {
    title: 'Gemstone Marketplace · Digital Carat',
    description:
      'Browse tokenized emeralds, sapphires, rubies and more. Every stone is graded, appraised and held in custody, and can be redeemed for the physical gem.',
    priority: 0.9,
  },
  '/auctions': {
    title: 'Gemstone Auctions · Digital Carat',
    description:
      'Bid on graded gemstones in 24-hour auctions. Win the token, own the stone, and redeem it whenever you like.',
    priority: 0.9,
  },
  '/about': {
    title: 'About Digital Carat · The vault for tokenized gemstones',
    description:
      'How Digital Carat works: grading, custody, tokenization on Arbitrum, and redemption of the physical gemstone.',
    priority: 0.6,
  },
  '/opensea': {
    title: 'Bought a Digital Carat stone on OpenSea?',
    description:
      'Your token is a real gemstone. Learn how to view it, keep it safe, and redeem the physical stone at digitalcarat.io.',
    priority: 0.5,
  },
};

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ESCAPES[char]);

export interface HeadInput {
  title: string;
  description: string;
  url: string;
  image?: string;
  type?: 'website' | 'product';
  /** Structured data, serialised into a JSON-LD script. */
  jsonLd?: Record<string, unknown>;
}

export function headTags(input: HeadInput): string {
  const image = input.image ?? DEFAULT_IMAGE;
  const tags = [
    `<link rel="canonical" href="${escapeHtml(input.url)}" />`,
    `<meta property="og:site_name" content="Digital Carat" />`,
    `<meta property="og:type" content="${input.type === 'product' ? 'product' : 'website'}" />`,
    `<meta property="og:title" content="${escapeHtml(input.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(input.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(input.url)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(input.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(input.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
  ];
  if (input.jsonLd) {
    // `<` escaped so text inside the data can never close the script tag.
    const json = JSON.stringify(input.jsonLd).replace(/</g, '\\u003c');
    tags.push(`<script type="application/ld+json">${json}</script>`);
  }
  return tags.join('\n    ');
}

/** Replaces index.html's title and description and adds the page's tags before </head>. */
export function injectHead(html: string, input: HeadInput): string {
  const description = `<meta name="description" content="${escapeHtml(input.description)}" />`;
  let out = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(input.title)}</title>`);
  out = /<meta\s+name="description"[\s\S]*?\/?>/i.test(out)
    ? out.replace(/<meta\s+name="description"[\s\S]*?\/?>/i, description)
    : out.replace(/<\/head>/i, `  ${description}\n  </head>`);
  return out.replace(/<\/head>/i, `    ${headTags(input)}\n  </head>`);
}

export interface GemSeo {
  gemId: string;
  name: string;
  priceUsd: number;
  image?: string;
  available: boolean;
  description?: string;
}

/** Title, description and Product structured data for a gemstone page. */
export function gemHead(gem: GemSeo): HeadInput {
  const url = `${SITE_ORIGIN}/gem/${gem.gemId}`;
  const price = `$${gem.priceUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  const description =
    gem.description?.trim() ||
    `${gem.name}, DGE-${gem.gemId}: a graded gemstone held in custody and tokenized on Arbitrum. Appraised at ${price}; the token can be redeemed for the physical stone.`;
  return {
    title: `${gem.name} · DGE-${gem.gemId} · Digital Carat`,
    description: description.slice(0, 300),
    url,
    image: gem.image,
    type: 'product',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: gem.name,
      sku: `DGE-${gem.gemId}`,
      description: description.slice(0, 500),
      ...(gem.image ? { image: [gem.image] } : {}),
      brand: { '@type': 'Brand', name: 'Digital Carat' },
      offers: {
        '@type': 'Offer',
        url,
        priceCurrency: 'USD',
        price: gem.priceUsd.toFixed(2),
        availability: gem.available ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut',
      },
    },
  };
}

export function sitemapXml(entries: Array<{ path: string; priority: number }>): string {
  const urls = entries
    .map(
      (entry) =>
        `  <url><loc>${escapeHtml(`${SITE_ORIGIN}${entry.path}`)}</loc><priority>${entry.priority.toFixed(1)}</priority></url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
