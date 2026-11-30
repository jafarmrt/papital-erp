// v12 phase 10 (launch pack part 8, start plan §7.4 and site review 1.4): a simple load check of the site's own server.
// The production server (server.mjs over the build, as systemd runs it) answers twenty visitors at once, each on its own
// address as the nginx in front gives it, for a few seconds against the mock Storefront API; meanwhile one visitor sends
// searches without pause. Every page must answer, none slowly, and only the flooding visitor is held back by the search
// limit (SEARCHES_PER_MINUTE). The ERP's own limits and its catalog memory are measured by its tests, not here: the mock
// answers at once, so these numbers are the site app's own work (server rendering). `npm test` runs it alone after the page
// tests (vitest.load.config.ts), once the build is made.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEARCHES_PER_MINUTE } from '../../app/lib/visitorLimit.server';

const SITE_PORT = 3963;
const MOCK_PORT = 3962;
const KEY = 'test-key-not-a-secret';
const SITE = `http://127.0.0.1:${SITE_PORT}`;
const VISITORS = 20;
const SECONDS = 6;
// a visitor's searches stay well under the limit, so a 429 for one of them is the limit counting visitors together
const SEARCHES_EACH = 5;
// bounds for a shared CI machine: measured about 65-125 ms p95 and 240-390 pages a second on one to four cores, so a page
// that waits half a second, or a server that stalls, is caught
const P95_MS_MAX = 1_000;
const PAGES_PER_SECOND_MIN = 50;
const PAGES = ['/', '/products', '/p/tile-necklace-sample', '/p/tile-earrings-sample', '/categories', '/cart'];

const children: ChildProcess[] = [];
const start = (script: string, env: Record<string, string>) => new Promise<void>((resolve, reject) => {
  // its errors go to the test's own output, so a server that cannot start says why
  const child = spawn(process.execPath, [script], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  children.push(child);
  child.stdout?.on('data', () => resolve());
  child.on('error', reject);
  child.on('exit', code => reject(new Error(`${path.basename(script)} stopped (${code})`)));
});

beforeAll(async () => {
  await start(path.join(import.meta.dirname, '../../mock/mockApi.mjs'), { MOCK_PORT: String(MOCK_PORT), MOCK_API_KEY: KEY, MOCK_ORDERING: '1' });
  await start(path.join(import.meta.dirname, '../../server.mjs'), {
    NODE_ENV: 'production', STOREFRONT_PORT: String(SITE_PORT), STOREFRONT_HOST: '127.0.0.1',
    STOREFRONT_API_URL: `http://127.0.0.1:${MOCK_PORT}/api/storefront/v1`, STOREFRONT_API_KEY: KEY,
    STOREFRONT_SITE_URL: 'https://shop.example',
    // as behind the nginx site of storefront-nginx.sh, which writes X-Real-IP
    STOREFRONT_TRUST_PROXY: '1',
  });
});

afterAll(() => {
  for (const child of children) { child.removeAllListeners('exit'); child.kill(); }
});

interface Hit { path: string; status: number; ms: number }

async function visit(address: string, pathname: string): Promise<Hit> {
  const at = performance.now();
  try {
    const res = await fetch(`${SITE}${pathname}`, { headers: { 'X-Real-IP': address }, redirect: 'manual' });
    await res.arrayBuffer();
    return { path: pathname, status: res.status, ms: performance.now() - at };
  } catch {
    return { path: pathname, status: 0, ms: performance.now() - at };
  }
}

/** One visitor going from page to page until the time is up, with a few searches among them */
async function visitor(index: number, until: number): Promise<Hit[]> {
  const address = `198.51.100.${index + 1}`;
  const hits: Hit[] = [];
  for (let n = 0; performance.now() < until; n++) {
    const search = n % 3 === 2 && hits.filter(h => h.path.includes('?q=')).length < SEARCHES_EACH;
    hits.push(await visit(address, search ? `/products?q=${encodeURIComponent('گردنبند')}` : PAGES[(n + index) % PAGES.length]));
  }
  return hits;
}

const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};

describe('the site under twenty visitors at once', () => {
  it('answers every page in time, and holds back only the visitor who floods the search', async () => {
    // warm up (the first render loads the modules)
    for (const p of PAGES) expect((await visit('198.51.100.250', p)).status).toBe(200);

    const began = performance.now();
    const until = began + SECONDS * 1000;
    const flood = (async () => {
      const hits: Hit[] = [];
      for (let i = 0; i < SEARCHES_PER_MINUTE + 10; i++) hits.push(await visit('203.0.113.9', `/products?q=${encodeURIComponent('تست')}`));
      return hits;
    })();
    // the crowd's own time: the flood's searches go one after another and may end later
    const crowdDone = Promise.all(Array.from({ length: VISITORS }, (_, i) => visitor(i, until)))
      .then(result => ({ result, seconds: (performance.now() - began) / 1000 }));
    const [flooded, { result: crowd, seconds }] = await Promise.all([flood, crowdDone]);
    const hits = crowd.flat();
    const times = hits.map(h => h.ms);
    const summary = {
      visitors: VISITORS, pages: hits.length, seconds: Number(seconds.toFixed(1)), pagesPerSecond: Number((hits.length / seconds).toFixed(1)),
      p50ms: Math.round(percentile(times, 50)), p95ms: Math.round(percentile(times, 95)), maxMs: Math.round(Math.max(...times)),
      searches: hits.filter(h => h.path.includes('?q=')).length,
    };
    console.log(`site load check: ${JSON.stringify(summary)}`);

    // every page of every visitor answered, searches included
    expect(hits.filter(h => h.status !== 200).map(h => `${h.status} ${h.path}`)).toEqual([]);
    expect(summary.searches).toBeGreaterThanOrEqual(VISITORS);
    expect(summary.p95ms).toBeLessThan(P95_MS_MAX);
    expect(summary.pagesPerSecond).toBeGreaterThan(PAGES_PER_SECOND_MIN);
    // the flooding visitor: its first searches answered, the rest of the minute refused, and nobody else held back
    expect(flooded.map(h => h.status)).toEqual([...Array(SEARCHES_PER_MINUTE).fill(200), ...Array(flooded.length - SEARCHES_PER_MINUTE).fill(429)]);
  }, 60_000);
});
