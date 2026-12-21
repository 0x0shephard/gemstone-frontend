import { describe, expect, it } from 'vitest';
import { PUBLIC_PAGES, gemHead, injectHead, sitemapXml } from './seo';

const INDEX = `<!doctype html><html><head>
    <meta
      name="description"
      content="old"
    />
    <title>Digital Carat · Tokenized Gemstones</title>
  </head><body><div id="root"></div></body></html>`;

describe('seo', () => {
  it('replaces the title and description and adds preview tags once', () => {
    const html = injectHead(INDEX, {
      title: 'Gemstone Auctions · Digital Carat',
      description: 'Bid on graded gemstones.',
      url: 'https://digitalcarat.io/auctions',
    });
    expect(html).toContain('<title>Gemstone Auctions · Digital Carat</title>');
    expect(html).toContain('<meta name="description" content="Bid on graded gemstones." />');
    expect(html).not.toContain('content="old"');
    expect(html.match(/og:title/g)).toHaveLength(1);
    expect(html).toContain('<link rel="canonical" href="https://digitalcarat.io/auctions" />');
    expect(html.indexOf('og:title')).toBeLessThan(html.indexOf('</head>'));
  });

  it('escapes text so a stone name cannot break out of a tag or script', () => {
    const html = injectHead(
      INDEX,
      gemHead({
        gemId: '7',
        name: 'Ruby "</script><script>x"',
        priceUsd: 431,
        available: true,
      }),
    );
    expect(html).not.toContain('</script><script>x');
    expect(html).toContain('&quot;');
  });

  it('describes a gemstone as a Product with its price and availability', () => {
    const head = gemHead({
      gemId: '14',
      name: '0.30 ct Synthetic Star Ruby',
      priceUsd: 3,
      image: 'https://example/img.png',
      available: false,
    });
    expect(head.title).toBe('0.30 ct Synthetic Star Ruby · DGE-14 · Digital Carat');
    const offer = (head.jsonLd as { offers: Record<string, string> }).offers;
    expect(offer.price).toBe('3.00');
    expect(offer.availability).toBe('https://schema.org/SoldOut');
  });

  it('builds a sitemap of absolute URLs', () => {
    const xml = sitemapXml([
      { path: '/', priority: 1 },
      { path: '/gem/14', priority: 0.7 },
    ]);
    expect(xml).toContain('<loc>https://digitalcarat.io/gem/14</loc>');
    expect(xml.startsWith('<?xml')).toBe(true);
  });

  it('keeps staff and account pages out of the indexable set', () => {
    for (const path of ['/gemlab', '/verify', '/profile', '/claim', '/promotions']) {
      expect(PUBLIC_PAGES[path]).toBeUndefined();
    }
  });
});
