import { qrMatrix } from './qr';

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * A printable sheet with one claim card per pack. The card never names a stone:
 * which one the pack holds stays hidden until it is opened.
 */
export function packCardsHtml(
  title: string,
  cards: ReadonlyArray<{ code: string; link: string }>,
): string {
  const items = cards
    .map(({ code, link }, index) => {
      const { path, modules } = qrMatrix(link);
      const size = modules + 8;
      return `<article>
<div>
<p class="brand">DIGITAL CARAT</p>
<h1>${escapeHtml(title)}</h1>
<p class="no">Pack No. ${index + 1} of ${cards.length}</p>
<p>One pack, one gemstone. Scan the code, sign in and open your pack.</p>
<p>Or visit digitalcarat.io/claim and enter:</p>
<p class="code">${escapeHtml(code)}</p>
</div>
<svg viewBox="0 0 ${size} ${size}" aria-label="QR code"><rect width="${size}" height="${size}" fill="#fff"/><path transform="translate(4 4)" shape-rendering="crispEdges" d="${path}"/></svg>
</article>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${escapeHtml(title)}: pack cards</title>
<style>
@page{size:A4;margin:12mm}
body{margin:0;font:12px/1.5 Helvetica,Arial,sans-serif;color:#434a51;background:#fff}
article{box-sizing:border-box;display:flex;justify-content:space-between;align-items:center;gap:8mm;height:62mm;margin:0 0 6mm;padding:7mm;border:1px solid #0b3b2c;background:#f8f5f0;break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact}
p{margin:0 0 2mm}h1{margin:0 0 1mm;font:22px Georgia,serif;color:#1a1a1a}
.brand{font:12px Georgia,serif;letter-spacing:4px;color:#0b3b2c}.no{color:#8a6d12}
.code{font:17px "Courier New",monospace;white-space:nowrap;color:#1a1a1a;margin:0}
svg{width:40mm;height:40mm;flex:none}
</style></head><body>
${items}
</body></html>`;
}
