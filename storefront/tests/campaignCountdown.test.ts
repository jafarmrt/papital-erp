// Site design piece 10 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.6): the countdown of a campaign page, of its banner
// on the home page and of the notice bar, and a page's «کارت خبر» with its discount code as the last card of their row.
// The server draws today's line («تا پایان …»): the boxes come only once the page runs. Run `npm run build` first.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { countdownMomentOf, timeLeft } from '../app/lib/countdown';
import { campaignFactsOf } from '../app/lib/campaignFacts';
import { siteBar } from '../app/lib/notices';
import { Countdown } from '../app/components/Countdown';

const PORT = 3987;
const KEY = 'test-key-not-a-secret';
const MOMENT = '2099-12-21T20:30:00.000Z';
const BAR_STAMP = 'a'.repeat(24);
const FACTS = [
  { icon: 'clock', title: 'آخرین روز سفارش', text: 'سفارش تا این روز به موقع می‌رسد' },
  { icon: 'gift', title: 'آمادهٔ هدیه می‌رسد', text: '' },
  // an icon the site does not know: left out
  { icon: 'rocket', title: 'ناشناخته', text: '' },
];
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: {
      ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_COUNTDOWN: MOMENT, MOCK_CAMPAIGN_FACTS: JSON.stringify(FACTS),
      MOCK_NOTICES: JSON.stringify({ bar: { stamp: BAR_STAMP, text: 'ارسال رایگان', color: 'dark', href: '', external: false, linkLabel: '', countdownTo: MOMENT } }),
    },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `http://127.0.0.1:${PORT}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  process.env.STOREFRONT_SITE_URL = 'https://shop.example';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler(build, 'production');
});

afterAll(() => {
  mock?.kill();
});

const drawn = async (address: string) => {
  const res = await handle(new Request(`http://localhost${address}`));
  expect(res.status).toBe(200);
  const html = await res.text();
  return html.slice(0, html.indexOf('window.__reactRouterContext'));
};

describe('a campaign page that counts down and has «کارت خبر»', () => {
  it('draws today\'s line on the server, never the boxes', async () => {
    for (const address of ['/campaigns/yalda', '/']) {
      const html = await drawn(address);
      expect(html, address).toContain('>تا پایان ');
      expect(html, address).not.toContain('data-countdown');
      expect(html, address).not.toContain('این پیشنهاد تمام شد');
    }
  });

  it('puts the cards in one row under the top, the discount code as the last card, and no «کپی کد» before the page runs', async () => {
    const html = await drawn('/campaigns/yalda');
    const row = html.slice(html.indexOf('<ul aria-label="خبرهای این صفحه"'), html.indexOf('</ul>', html.indexOf('خبرهای این صفحه')));
    expect(row).toMatch(/^<ul aria-label="خبرهای این صفحه" class="[^"]*lg:grid-cols-3/);
    expect(row.match(/<li /g)?.length).toBe(3);
    expect(row.indexOf('آخرین روز سفارش')).toBeLessThan(row.indexOf('آمادهٔ هدیه می‌رسد'));
    expect(row).toContain('سفارش تا این روز به موقع می‌رسد');
    expect(row).toMatch(/<li class="rounded-surface border border-border bg-card p-4 flex gap-3"><svg[^>]*text-brand/);
    expect(row.lastIndexOf('<li ')).toBe(row.indexOf('<li aria-label="کد تخفیف"'));
    expect(row).toContain('YALDA1405');
    expect(html).not.toContain('ناشناخته');
    // the code's own box is not drawn too, and nothing offers to copy before the page runs
    expect(html).not.toContain('<aside aria-label="کد تخفیف"');
    expect(html).not.toContain('کپی کد');
    // the row comes after the page's top and before its text
    expect(html.indexOf('</header>')).toBeLessThan(html.indexOf('خبرهای این صفحه'));
  });

  it('leaves the notice bar\'s words as they are on the server', async () => {
    const html = await drawn('/');
    expect(html).toMatch(/<aside aria-label="اعلان"[^>]*><p class="[^"]*"><span>ارسال رایگان<\/span><\/p><\/aside>/);
  });
});

describe('what is left, and what the site keeps of the answer', () => {
  const at = (iso: string) => Date.parse(iso);

  it('counts whole days, hours and minutes, a part of a minute as one, and nothing once the moment has come', () => {
    expect(timeLeft(MOMENT, at('2099-12-19T20:30:00.000Z'))).toEqual({ days: 2, hours: 0, minutes: 0 });
    // a second past a day boundary: that minute is not over, so it is still two days; a minute past it, the day before
    expect(timeLeft(MOMENT, at('2099-12-19T20:30:01.000Z'))).toEqual({ days: 2, hours: 0, minutes: 0 });
    expect(timeLeft(MOMENT, at('2099-12-19T20:31:00.000Z'))).toEqual({ days: 1, hours: 23, minutes: 59 });
    expect(timeLeft(MOMENT, at('2099-12-21T18:00:00.000Z'))).toEqual({ days: 0, hours: 2, minutes: 30 });
    expect(timeLeft(MOMENT, at('2099-12-21T20:29:59.000Z'))).toEqual({ days: 0, hours: 0, minutes: 1 });
    expect(timeLeft(MOMENT, at(MOMENT))).toBeNull();
    expect(timeLeft(MOMENT, at('2100-01-01T00:00:00.000Z'))).toBeNull();
    expect(timeLeft('فردا', 0)).toBeNull();
  });

  it('takes only a moment it can read', () => {
    expect(countdownMomentOf(MOMENT)).toBe(MOMENT);
    // only as the ERP writes a moment, and only a real one
    for (const bad of [undefined, null, 5, '', '2099-12-21', 'javascript:1', `${MOMENT}x`, '2099-12-21T24:00:00.000Z', '2099-02-30T20:30:00.000Z', '2099-12-21T20:30:00+03:30']) expect(countdownMomentOf(bad), String(bad)).toBeNull();
    expect(siteBar({ stamp: BAR_STAMP, text: 'متن', color: 'dark', href: '', external: false, linkLabel: '' })?.countdownTo).toBeNull();
    expect(siteBar({ stamp: BAR_STAMP, text: 'متن', color: 'dark', href: '', external: false, linkLabel: '', countdownTo: MOMENT })?.countdownTo).toBe(MOMENT);
  });

  it('keeps at most three cards, each with a known icon and a title, as one line of text', () => {
    expect(campaignFactsOf(undefined)).toEqual([]);
    expect(campaignFactsOf('x')).toEqual([]);
    const kept = campaignFactsOf([
      { icon: 'clock', title: '  <b>یک</b>\n خط ', text: '‌' },
      { icon: 'gift', title: '‌', text: 'بی عنوان' },
      { icon: 'star', title: 'دو', text: 'متن' },
      { icon: 'leaf', title: 'سه', text: '' },
      { icon: 'heart', title: 'چهار', text: '' },
    ]);
    // the fourth one sent is past the three a page may have; the one with no title is left out
    expect(kept).toEqual([{ icon: 'clock', title: '<b>یک</b> خط', text: '' }, { icon: 'star', title: 'دو', text: 'متن' }]);
  });

  it('draws the line it is given until the page runs', () => {
    const markup = renderToStaticMarkup(createElement(Countdown, { to: MOMENT }, createElement('p', null, 'تا پایان ۳۰ آذر')));
    expect(markup).toBe('<p>تا پایان ۳۰ آذر</p>');
    expect(renderToStaticMarkup(createElement(Countdown, { to: MOMENT, inline: true }))).toBe('');
  });
});
