import { describe, expect, it } from 'vitest';
import { packCardsHtml } from './packCards';

describe('printable pack cards', () => {
  const html = packCardsHtml('Pool <1> & "co"', [
    { code: 'ABCD-EFGH-JKMN-PQRS', link: 'https://digitalcarat.io/claim?kit=ABCD-EFGH-JKMN-PQRS' },
    { code: 'TVWX-YZ01-2345-6789', link: 'https://digitalcarat.io/claim?kit=TVWX-YZ01-2345-6789' },
  ]);

  it('prints one numbered card with its code and QR per pack', () => {
    expect(html.match(/<article>/g)).toHaveLength(2);
    expect(html).toContain('Pack No. 1 of 2');
    expect(html).toContain('ABCD-EFGH-JKMN-PQRS');
    expect(html.match(/<svg /g)).toHaveLength(2);
  });

  it('escapes the title', () => {
    expect(html).toContain('Pool &lt;1&gt; &amp; &quot;co&quot;');
    expect(html).not.toContain('Pool <1>');
  });
});
