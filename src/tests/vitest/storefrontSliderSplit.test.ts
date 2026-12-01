import { describe, expect, it } from 'vitest';
import {
  HOME_PAGE_SLUG, HOME_PAGE_TITLE, SLIDER_SHORTCUTS_MAX, SLIDER_SHORTCUT_LABEL_MAX, auditHomeSection, checkedPage, emptyHomeSection, emptyShortcut, emptySlide, homeSectionLinks,
  type PageSection, type SliderSection,
} from '../../lib/storefront/storefrontPageRules';

/**
 * Site design piece 9 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.5): the slider's layout, the line above a slide's
 * title and the shortcuts under the slider, as the server and the builder check them. A slider saved before has none
 * of them and must come back exactly as it was.
 */
const page = (sections: unknown[]) => ({ title: HOME_PAGE_TITLE, slug: HOME_PAGE_SLUG, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections });
const home = (sections: unknown[], forPublish = false) => checkedPage(page(sections), { forPublish, baseSlug: null, home: true });
const slide = (over: Record<string, unknown> = {}) => ({ ...emptySlide(), imageAssetId: 7, imageAlt: 'کاشی', ...over });
const link = (kind: string, over: Record<string, unknown> = {}) => ({ kind, target: '', itemId: null, campaignId: null, pageId: null, newsId: null, ...over });
const shortcut = (label: string, to: Record<string, unknown> | null = link('path', { target: '/products' })) => ({ label, link: to });
const slider = (over: Record<string, unknown> = {}) => ({ kind: 'slider', background: 'white', slides: [slide()], ...over });

describe('the slider of piece 9', () => {
  it('keeps a slider saved before as it was: no layout, no shortcuts, no line above a title', () => {
    const old = { kind: 'slider', background: 'white', slides: [{ imageAssetId: 7, mobileImageAssetId: null, imageAlt: 'کاشی', title: 'ت', text: '', buttonLabel: '', link: null, startsOn: '', endsOn: '' }] };
    const checked = home([old], true);
    expect(checked.problem).toBeNull();
    expect(checked.page?.sections[0]).toEqual(old);
    expect(Object.keys(auditHomeSection(checked.page?.sections[0] as never)).sort()).toEqual(['images', 'slides']);
  });

  it('starts a new slider with the image on one half and the words on the other, and no shortcut', () => {
    expect(emptyHomeSection('slider')).toMatchObject({ kind: 'slider', layout: 'split', shortcuts: [] });
    expect(home([emptyHomeSection('slider')]).problem).toBeNull();
    expect(emptyShortcut()).toEqual({ label: '', link: null });
  });

  it('takes the two layouts and no other', () => {
    for (const layout of ['overlay', 'split'] as const) expect((home([slider({ layout })]).page?.sections[0] as SliderSection).layout).toBe(layout);
    for (const layout of ['grid', '', null, 1]) expect(home([slider({ layout })]).problem?.code, String(layout)).toBe('STOREFRONT_PAGE_FIELD_INVALID');
  });

  it('checks the line above a title like any text', () => {
    expect((home([slider({ slides: [slide({ kicker: 'هدیهٔ یلدا' })] })]).page?.sections[0] as SliderSection).slides[0].kicker).toBe('هدیهٔ یلدا');
    expect(home([slider({ slides: [slide({ kicker: 'ب'.repeat(81) })] })]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_TOO_LONG');
    expect(home([slider({ slides: [slide({ kicker: 5 })] })]).problem).not.toBeNull();
  });

  it('checks the shortcuts: their number, their words, their fields and their links', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => shortcut(`میان‌بر ${i}`));
    expect(home([slider({ shortcuts: many(SLIDER_SHORTCUTS_MAX) })], true).problem).toBeNull();
    expect(home([slider({ shortcuts: many(SLIDER_SHORTCUTS_MAX + 1) })]).problem?.code).toBe('STOREFRONT_PAGE_TOO_MANY');
    expect(home([slider({ shortcuts: [shortcut('ب'.repeat(SLIDER_SHORTCUT_LABEL_MAX + 1))] })]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_TOO_LONG');
    expect(home([slider({ shortcuts: [{ ...shortcut('یک'), onclick: 'x' }] })]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
    expect(home([slider({ shortcuts: ['یک'] })]).problem?.code).toBe('STOREFRONT_PAGE_SECTION_INVALID');
    expect(home([slider({ shortcuts: 'یک' })]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(home([slider({ shortcuts: null })]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(home([slider({ shortcuts: [shortcut('بد', link('path', { target: 'javascript:alert(1)' }))] })]).problem?.code).toBe('STOREFRONT_PAGE_LINK_INVALID');
    expect(home([slider({ shortcuts: [shortcut('بد', link('url', { target: 'http://example.com' }))] })]).problem?.code).toBe('STOREFRONT_PAGE_LINK_INVALID');
  });

  it('asks a shortcut for both its words and its link only when the page is published, and not while the slider is off', () => {
    // words made only of an invisible mark are no words
    for (const half of [shortcut('', link('path', { target: '/products' })), shortcut('\u200c', link('path', { target: '/products' })), shortcut('گردنبند', null)]) {
      const part = slider({ shortcuts: [shortcut('یک'), half] });
      expect(home([part]).problem).toBeNull();
      expect(home([part], true).problem?.message).toContain('میان‌بر ۲ زیر اسلایدر هم نوشته می‌خواهد و هم پیوند');
      expect(home([{ ...part, hidden: true }, emptyHomeSection('homeCategories')], true).problem).toBeNull();
    }
    // a slide's own problem is named first
    expect(home([slider({ slides: [slide({ imageAlt: '' })], shortcuts: [shortcut('', null)] })], true).problem?.message).toContain('متن جایگزین');
  });

  it('names every shortcut\'s link for the server to check, and keeps the shortcuts in the audit row', () => {
    const kept = home([slider({
      layout: 'split', slides: [slide({ kicker: 'خط بالا', buttonLabel: 'دیدن', link: link('product', { itemId: 3 }) })],
      shortcuts: [shortcut('گردنبند', link('page', { target: 'products' })), shortcut('کالکشن', link('collection', { target: 'هفت‌رنگ' }))],
    })]).page?.sections as PageSection[];
    expect(homeSectionLinks(kept).map(entry => entry.label)).toEqual(['اسلاید ۱', 'میان‌بر ۱', 'میان‌بر ۲']);
    const audit = auditHomeSection(kept[0] as never) as { layout?: string; shortcuts?: string[]; slides: string[] };
    expect(audit.layout).toBe('split');
    expect(audit.shortcuts?.[1]).toContain('کالکشن');
    expect(audit.slides[0]).toContain('خط بالا');
  });
});
