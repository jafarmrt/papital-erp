import { eq } from 'drizzle-orm';
import { TestCaseResult } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { items, storefrontCollections } from '../../db/schema.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { fixture } from './documentEntryTests.js';
import { runReservationCases } from './stockReservationTests.js';
import { forgetOnSale } from '../../services/storefront/storefrontOnSaleCache.js';

/**
 * Full review fixes, package 6: the site's search box by words (`src/lib/storefront/storefrontSearch.ts`), on real Express
 * routes and PostgreSQL. Before, the whole text was looked for in one piece in the name, the code and the collections.
 */
export async function runStorefrontSearchV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_storefront_search_words_v12',
      'v12: the site search finds every word in any order in the name, code, category, collections, colour, material and description, the name first; an empty search answers the nearest products with the reviewed card fields; a hidden collection stays unfound',
      ['v12', 'package6', 'storefront', 'catalog', 'search', 'security'], searchCase],
  ]);
}

type Card = Record<string, unknown>;

async function searchCase(h: Harness, wrong: string[]): Promise<string> {
  const { openSiteShop } = await import('../fixtures/siteShop.js');
  const f = await fixture(h);
  const tag = `${h.tag}8`;
  const shop = await openSiteShop(tag, { warehouseCode: f.wh });
  const hidden = `رازپنهان${tag}`;
  try {
    const make = async (slug: string, stock: number, patch: Partial<typeof items.$inferInsert>) => {
      const id = await f.item(0, 1_000, { [f.wh]: stock });
      await orm.update(items).set(patch).where(eq(items.id, id));
      await shop.publish(id, `${slug}-${tag}`, '12500000');
      return `${slug}-${tag}`;
    };
    // the words of this test carry its tag, so nothing else on the site answers them
    const w = (word: string) => `${word}${tag}`;
    const tiled = await make('tiled', 5, { name: `${w('گردنبند')} کاشی شمسه`, category: 'گردنبند', color: w('لاجوردی'), material: w('سفال'), productDescription: `یک ${w('هدیه')} ماندگار` });
    const told = await make('told', 5, { name: `${w('گوشواره')} ساده`, category: 'گوشواره', color: 'سبز', material: 'نقره', productDescription: `همراه ${w('گردنبند')} و شمسه پوشیده می‌شود` });
    const soldOut = await make('sold-out', 0, { name: `شمسه بزرگ ${w('گردن')}‌${w('بند')}`, category: 'گردنبند', collections: [hidden], productDescription: '' });

    const search = async (q: string, more = '') => {
      forgetOnSale();
      const res = await shop.site.get(`/api/storefront/v1/products?q=${encodeURIComponent(q)}${more}`);
      const slugsOf = (rows: unknown) => ((rows ?? []) as Card[]).map(card => String(card.slug));
      return { status: res.status, slugs: slugsOf(res.body.data), total: Number(res.body.total), near: slugsOf(res.body.nearest), body: res.body as { data?: Card[]; nearest?: Card[] } };
    };
    const want = async (q: string, expected: string[], more = '') => {
      const got = await search(q, more);
      if (got.status !== 200 || JSON.stringify(got.slugs) !== JSON.stringify(expected)) wrong.push(`«${q}»${more}: ${got.status} ${JSON.stringify(got.slugs)}, expected ${JSON.stringify(expected)}`);
      if (expected.length > 0 && 'nearest' in got.body) wrong.push(`«${q}» found products and still answered nearest ones`);
    };
    // the name answers before the description, in stock or not
    await want(`${w('گردنبند')} شمسه`, [tiled, told]);
    await want(`شمسه  ${w('گردنبند')}`, [tiled, told]);
    await want(`${w('گردن')} ${w('بند')}`, [soldOut]);
    await want(w('لاجوردی'), [tiled]);
    await want(w('سفال'), [tiled]);
    await want(w('هدیه'), [tiled]);
    await want(`${w('گوشواره')}‌های نقره‌ای`, [told]);
    await want(`${w('گردنبند')} شمسه`, [told], `&category=${encodeURIComponent('گوشواره')}`);

    // nothing holds every word: the nearest products instead, with the fields of a card and no other
    const none = await search(`${w('گردنبند')} یاقوت`);
    if (none.total !== 0 || none.slugs.length !== 0 || JSON.stringify(none.near) !== JSON.stringify([tiled])) wrong.push(`an empty search: total ${none.total}, nearest ${JSON.stringify(none.near)}, expected ${JSON.stringify([tiled])}`);
    const [shown] = (await search(w('لاجوردی'))).body.data ?? [];
    const keys = (card: Card | undefined) => Object.keys(card ?? {}).sort().join(',');
    if (!shown || keys(none.body.nearest?.[0]) !== keys(shown)) wrong.push(`the nearest card's fields: ${keys(none.body.nearest?.[0])}, expected ${keys(shown)}`);
    const nothing = await search(`یاقوت${tag}`);
    if (nothing.total !== 0 || 'nearest' in nothing.body) wrong.push(`a search nothing is near: ${JSON.stringify(nothing.body).slice(0, 200)}`);
    const signs = await search('؟!');
    if (signs.total !== 0 || 'nearest' in signs.body) wrong.push(`a search without a letter: ${signs.total}`);

    // a collection hidden from the site is found neither as a result nor as a near one
    await want(hidden, [soldOut]);
    const hide = await shop.erp.put('/api/storefront/collections', { name: hidden, intro: '', imageAssetId: null, imageAlt: '', morePageId: null, version: 0, showOnSite: false });
    if (hide.status !== 200) throw new Error(`setup: hiding the collection: ${hide.status} ${JSON.stringify(hide.body)}`);
    const secret = await search(hidden);
    if (secret.total !== 0 || 'nearest' in secret.body) wrong.push(`a hidden collection's name found ${JSON.stringify([secret.slugs, secret.near])}`);
  } finally {
    await orm.delete(storefrontCollections).where(eq(storefrontCollections.name, hidden)).catch(() => undefined);
    await shop.close();
  }
  return 'words were found in any order in every field a buyer sees, the name before the description, «گردن بند» as «گردن‌بند»; an empty search answered the nearest product with a card\'s fields; a hidden collection stayed unfound';
}
