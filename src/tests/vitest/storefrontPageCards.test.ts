import { describe, expect, it } from 'vitest';
import {
  PAGE_SECTION_KINDS, SECTION_KIND_TITLES, STEPS_MAX, TILES_MAX, TILE_TEXT_MAX, auditTileSection, checkedPage, emptySection, pageAssetIds, pageSectionLinks,
  type StepsSection, type TilesSection,
} from '../../lib/storefront/storefrontPageRules';

/**
 * Site design piece 12 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.8): «کاشی‌های عکس‌دار» (2 to 6 photos, each with a
 * name, a short line and a link chosen as in the menus) and «گام‌ها» (2 to 4 numbered cards, a photo optional), parts of
 * the page builder any page takes.
 */
const page = (sections: unknown[]) => ({ title: 'کاشی‌ها', slug: 'tiles-page', seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections });
const check = (sections: unknown[], forPublish = false) => checkedPage(page(sections), { forPublish, baseSlug: null });
const link = (over: Record<string, unknown>) => ({ kind: 'path', target: '', itemId: null, campaignId: null, pageId: null, newsId: null, ...over });
const tile = (over: Record<string, unknown> = {}) => ({ imageAssetId: 3, imageAlt: 'گوشواره', title: 'گوشواره', text: '۶ قطعه', link: null, ...over });
const tiles = (list: unknown[], over: Record<string, unknown> = {}) => ({ kind: 'tiles', background: 'white', title: '', buttonLabel: '', buttonHref: '', tiles: list, ...over });
const step = (over: Record<string, unknown> = {}) => ({ imageAssetId: null, imageAlt: '', title: 'طرح و برش', text: 'با دست', ...over });
const steps = (list: unknown[], over: Record<string, unknown> = {}) => ({ kind: 'steps', background: 'white', title: '', buttonLabel: '', buttonHref: '', steps: list, ...over });
const code = (sections: unknown[], forPublish = false) => check(sections, forPublish).problem?.code ?? null;

describe('the tiles and steps parts (tiles, steps)', () => {
  it('are parts every page takes, and start with as many empty cards as they need', () => {
    expect(PAGE_SECTION_KINDS).toEqual(expect.arrayContaining(['tiles', 'steps']));
    expect([SECTION_KIND_TITLES.tiles, SECTION_KIND_TITLES.steps]).toEqual(['کاشی‌های عکس‌دار', 'گام‌ها']);
    expect((emptySection('tiles') as TilesSection).tiles).toHaveLength(2);
    expect((emptySection('steps') as StepsSection).steps).toHaveLength(3);
    expect(check([emptySection('tiles'), emptySection('steps')]).problem).toBeNull();
  });

  it('keeps a tile\'s link chosen as in the menus, a path with its price filter among them', () => {
    const kept = check([tiles([tile({ link: link({ target: '/products?max=1000000' }) }), tile({ link: link({ kind: 'product', itemId: 7 }) })])], true);
    expect(kept.problem).toBeNull();
    const section = kept.page?.sections[0] as TilesSection;
    expect(section.tiles.map(t => t.link)).toEqual([link({ target: '/products?max=1000000' }), link({ kind: 'product', itemId: 7 })]);
    expect(pageSectionLinks(kept.page?.sections ?? []).map(entry => entry.label)).toEqual(['بخش ۱، کاشی ۱', 'بخش ۱، کاشی ۲']);
  });

  it('refuses a link of another scheme, a field of its own, too many cards and too long a line', () => {
    expect(code([tiles([tile({ link: link({ kind: 'url', target: 'javascript:alert(1)' }) })])])).toBe('STOREFRONT_PAGE_LINK_INVALID');
    expect(code([tiles([tile({ link: link({ target: '/x"onmouseover' }) })])])).toBe('STOREFRONT_PAGE_LINK_INVALID');
    expect(code([tiles([{ ...tile(), href: '/x' }])])).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
    expect(code([steps([{ ...step(), link: null }])])).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
    expect(code([tiles(Array.from({ length: TILES_MAX + 1 }, () => tile()))])).toBe('STOREFRONT_PAGE_TOO_MANY');
    expect(code([steps(Array.from({ length: STEPS_MAX + 1 }, () => step()))])).toBe('STOREFRONT_PAGE_TOO_MANY');
    expect(code([tiles([tile({ text: 'ا'.repeat(TILE_TEXT_MAX + 1) })])])).toBe('STOREFRONT_PAGE_FIELD_TOO_LONG');
    expect(code([tiles([tile()], { buttonHref: 'javascript:alert(1)' })])).toBe('STOREFRONT_PAGE_LINK_INVALID');
  });

  it('goes on the site only finished: enough cards, each tile with its photo, words and name, a whole button', () => {
    const why = (sections: unknown[]) => check(sections, true).problem?.message ?? null;
    expect(why([tiles([tile()])])).toContain('دست‌کم ۲ کاشی');
    expect(why([tiles([tile(), tile({ imageAssetId: null })])])).toContain('کاشی ۲ عکس ندارد');
    expect(why([tiles([tile({ imageAlt: '' }), tile()])])).toContain('کاشی ۱ متن جایگزین عکس می‌خواهد');
    expect(why([tiles([tile(), tile({ title: '' })])])).toContain('کاشی ۲ نام می‌خواهد');
    expect(why([tiles([tile(), tile()], { buttonLabel: 'همه' })])).toContain('هم نوشته می‌خواهد و هم پیوند');
    expect(why([steps([step()])])).toContain('دست‌کم ۲ گام');
    expect(why([steps([step(), step({ title: '' })])])).toContain('گام ۲ عنوان می‌خواهد');
    expect(why([steps([step({ imageAssetId: 4 }), step()])])).toContain('گام ۱ متن جایگزین عکس می‌خواهد');
    // a step needs no photo, and a tile no link
    expect(why([tiles([tile(), tile()]), steps([step(), step({ imageAssetId: 4, imageAlt: 'رنگ' })])])).toBeNull();
  });

  it('names its photos for the library and keeps its words and links in the audit row', () => {
    const kept = check([tiles([tile(), tile({ imageAssetId: 5, link: link({ kind: 'collection', target: 'زر' }) })]), steps([step({ imageAssetId: 6, imageAlt: 'رنگ' }), step()])]).page;
    expect(pageAssetIds({ shareImageAssetId: null, sections: kept?.sections ?? [] })).toEqual([3, 5, 6]);
    expect(auditTileSection(kept?.sections[0] as TilesSection, 200)).toEqual({ title: '', images: [3, 5], tiles: ['گوشواره | ۶ قطعه', 'گوشواره | ۶ قطعه | collection: زر'] });
    expect(auditTileSection(kept?.sections[1] as StepsSection, 200)).toEqual({ title: '', images: [6], steps: ['طرح و برش | با دست', 'طرح و برش | با دست'] });
  });
});
