// Brand book 3.3: inside a lapis section (`data-tone="deep"`) the text, secondary text, lines and links turn milk-white by
// themselves (app.css), so a tile-white card or box drawn there must say it is light again, and a label must not take
// the section's link colour as its ground. Found in review: a photo tile, the countdown's boxes and the sale line.
import { createElement } from 'react';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { describe, expect, it } from 'vitest';
import { ImageTile } from '../app/components/ImageTile';
import { SaleLine } from '../app/components/CampaignSale';

const inRouter = (element: ReturnType<typeof createElement>) => {
  const Stub = createRoutesStub([{ path: '/', Component: () => element }]);
  return renderToStaticMarkup(createElement(Stub, { initialEntries: ['/'] }));
};

describe('light cards and labels on a lapis section', () => {
  it('draws a photo tile, linked or not, as a light card', () => {
    for (const href of ['', '/products', 'https://example.com/a']) {
      const html = inRouter(createElement(ImageTile, { picture: null, title: 'گوشواره', text: 'نقش شکوفهٔ انار', href }));
      // red before: the card was tile-white with the section's milk-white words on it
      expect(html, href || 'no link').toMatch(/^<(?:div|a) [^>]*data-tone="light"[^>]*class="[^"]*\bbg-card text-foreground\b/);
    }
  });

  it('draws the sale line lacquer red with milk-white words, never the link colour that is milk-white on lapis', () => {
    const html = renderToStaticMarkup(createElement(SaleLine, { sale: { percent: 20, endsOn: '2026-12-21' } }));
    expect(html).toMatch(/class="[^"]*\bbg-sale\b[^"]*\btext-sale-foreground\b/);
    expect(html).not.toMatch(/\bbg-brand\b/);
  });

  it('keeps each countdown box light, since the home banner that holds one is lapis', async () => {
    // the boxes are drawn once the page runs, so they are read from the component
    const source = await readFile(path.join(import.meta.dirname, '../app/components/Countdown.tsx'), 'utf8');
    expect(source).toMatch(/<span key=\{unit\} data-tone="light" className="[^"]*\bbg-card\b/);
  });
});
