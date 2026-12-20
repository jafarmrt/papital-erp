import { describe, expect, it } from 'vitest';
import { COLLECTION_NAME_MAX, IMAGE_ALT_MAX } from '../../lib/storefront/storefrontPageParts';
import { readFileSync } from 'node:fs';
import {
  COLLECTION_GRID_CAPTION_MAX, COLLECTION_HEADER_STYLES, COLLECTION_INTRO_MAX, COLLECTION_SORT_ORDER_MAX, byCollectionPlace, checkedCollectionText, collectionIntro,
  collectionTextShows,
} from '../../lib/storefront/storefrontCollectionRules';

/**
 * v12 phase 10e (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2): the rules of «متن و تصویر کالکشن‌ها» the server and
 * the screen share, and the limits migration 0035 writes for the same fields.
 */
const base = { name: 'کاشی', intro: '', imageAssetId: null, imageAlt: '', morePageId: null };
/** what piece 15 of the site design adds, as a save without those fields reads */
const PAGE_DEFAULTS = { headerStyle: 'large', mobileImageAssetId: null, gridImageAssetId: null, gridImageAlt: '', gridCaption: '', partsPageId: null, showOnSite: true, sortOrder: 0 };
const turn = String.fromCharCode(0x202e);
const bell = String.fromCharCode(7);
const loneHalf = String.fromCharCode(0xd83d);

describe('the words of a collection', () => {
  it('keeps an introduction as plain paragraphs: lines trimmed, one blank line between paragraphs at most', () => {
    expect(collectionIntro('  one  \r\n\r\n\r\n\r\n two\ttwo \r third  \n\n')).toBe('one\n\ntwo two\nthird');
    expect(collectionIntro(' \n \n ')).toBe('');
    const checked = checkedCollectionText({ ...base, intro: ' بند یک \n\n\n بند دو ', imageAssetId: 4, imageAlt: '  کاشی آبی ', morePageId: 9 });
    expect(checked.values).toEqual({ name: 'کاشی', intro: 'بند یک\n\nبند دو', imageAssetId: 4, imageAlt: 'کاشی آبی', morePageId: 9, ...PAGE_DEFAULTS });
  });

  it('takes the name as the items carry it and refuses one no item could carry', () => {
    expect(checkedCollectionText({ ...base, name: ' کاشی ' }).values?.name).toBe(' کاشی ');
    for (const name of ['', 'a\nb', `a${bell}`, `a${turn}`, `a${loneHalf}`, 'ب'.repeat(500), 7, null, undefined]) {
      expect(checkedCollectionText({ ...base, name }).problem?.field, String(name).slice(0, 12)).toBe('name');
    }
    for (const raw of [null, 'text', 7, []]) expect(checkedCollectionText(raw).problem?.code).toBe('STOREFRONT_COLLECTION_INVALID');
  });

  it('refuses an introduction that is too long, is no text, or hides a character', () => {
    expect(checkedCollectionText({ ...base, intro: 'ب'.repeat(COLLECTION_INTRO_MAX) }).problem).toBeNull();
    for (const intro of ['ب'.repeat(COLLECTION_INTRO_MAX + 1), 7, {}, `متن${bell}`, `متن${turn}وارونه`, `متن${loneHalf}`]) {
      const { problem } = checkedCollectionText({ ...base, intro });
      expect(problem?.field).toBe('intro');
      expect(problem?.code).toBe('STOREFRONT_COLLECTION_FIELD_INVALID');
    }
    // markup is only text here: it is kept as written and drawn as text
    expect(checkedCollectionText({ ...base, intro: '<script>alert(1)</script>' }).values?.intro).toBe('<script>alert(1)</script>');
  });

  it('takes an image and a page by a whole positive id, and drops an alternative text with no image', () => {
    for (const imageAssetId of [0, -1, 1.5, '4', {}]) expect(checkedCollectionText({ ...base, imageAssetId }).problem?.field).toBe('imageAssetId');
    for (const morePageId of [0, -1, 1.5, '4', {}]) expect(checkedCollectionText({ ...base, morePageId }).problem?.field).toBe('morePageId');
    expect(checkedCollectionText({ ...base, imageAlt: 'ب'.repeat(121), imageAssetId: 3 }).problem?.field).toBe('imageAlt');
    expect(checkedCollectionText({ ...base, imageAlt: 'کاشی آبی' }).values?.imageAlt).toBe('');
    expect(checkedCollectionText({ name: 'کاشی' }).values).toEqual({ ...base, ...PAGE_DEFAULTS });
  });

  it('shows on the site with a text or an image, never with a link alone', () => {
    expect(collectionTextShows({ intro: 'متن', imageAssetId: null })).toBe(true);
    expect(collectionTextShows({ intro: '', imageAssetId: 3 })).toBe(true);
    expect(collectionTextShows({ intro: '', imageAssetId: null })).toBe(false);
  });

  it('has the same limits in migration 0035', () => {
    const sql = readFileSync('drizzle/0035_storefront_collections.sql', 'utf8');
    expect(sql).toContain(`length(intro) <= ${COLLECTION_INTRO_MAX}`);
    expect(sql).toContain(`length(image_alt) <= ${IMAGE_ALT_MAX}`);
    expect(sql).toContain(`length(name) <= ${COLLECTION_NAME_MAX}`);
    expect(sql).toMatch(/CREATE UNIQUE INDEX[^;]*uq_storefront_collections_name/);
    // a constraint is dropped only to be written again (the migration can run twice); no column or row goes
    expect(sql.replace(/DROP CONSTRAINT IF EXISTS chk_storefront_collections_\w+;/g, '')).not.toMatch(/\bDROP\b|\bDELETE\b|\bTRUNCATE\b/i);
  });
});

describe('the page of a collection (site design piece 15)', () => {
  it('keeps the head large unless the shop asks for the simple one, and refuses a head nobody made', () => {
    expect(COLLECTION_HEADER_STYLES).toEqual(['large', 'small']);
    expect(checkedCollectionText({ ...base, headerStyle: 'small' }).values?.headerStyle).toBe('small');
    for (const headerStyle of ['huge', '', 7, 'LARGE']) {
      const { problem } = checkedCollectionText({ ...base, headerStyle });
      expect([problem?.field, problem?.code], String(headerStyle)).toEqual(['headerStyle', 'STOREFRONT_COLLECTION_FIELD_INVALID']);
    }
  });

  it('takes each new image and the block by a whole positive id', () => {
    for (const key of ['mobileImageAssetId', 'gridImageAssetId', 'partsPageId']) {
      for (const bad of [0, -1, 1.5, '4', {}]) expect(checkedCollectionText({ ...base, imageAssetId: 3, [key]: bad }).problem?.field, `${key} ${String(bad)}`).toBe(key);
    }
    expect(checkedCollectionText({ ...base, partsPageId: 12 }).values?.partsPageId).toBe(12);
  });

  it('keeps a phone crop only with the main image, and the words of the photo among the products only with that photo', () => {
    expect(checkedCollectionText({ ...base, mobileImageAssetId: 5 }).values?.mobileImageAssetId).toBeNull();
    expect(checkedCollectionText({ ...base, imageAssetId: 3, mobileImageAssetId: 5 }).values?.mobileImageAssetId).toBe(5);
    // the simple head draws no phone crop, so it is not kept with it
    expect(checkedCollectionText({ ...base, imageAssetId: 3, mobileImageAssetId: 5, headerStyle: 'small' }).values?.mobileImageAssetId).toBeNull();
    expect(checkedCollectionText({ ...base, gridImageAlt: 'دست', gridCaption: 'با دست' }).values).toMatchObject({ gridImageAlt: '', gridCaption: '' });
    expect(checkedCollectionText({ ...base, gridImageAssetId: 6, gridImageAlt: ' دست ', gridCaption: '  با دست  ' }).values).toMatchObject({ gridImageAssetId: 6, gridImageAlt: 'دست', gridCaption: 'با دست' });
  });

  it('refuses a line on the photo past its length or hiding a character', () => {
    expect(COLLECTION_GRID_CAPTION_MAX).toBe(80);
    expect(checkedCollectionText({ ...base, gridImageAssetId: 6, gridCaption: 'ب'.repeat(COLLECTION_GRID_CAPTION_MAX) }).problem).toBeNull();
    for (const gridCaption of ['ب'.repeat(COLLECTION_GRID_CAPTION_MAX + 1), `خط${turn}`, `خط${bell}`, 7]) {
      expect(checkedCollectionText({ ...base, gridImageAssetId: 6, gridCaption }).problem?.field).toBe('gridCaption');
    }
    expect(checkedCollectionText({ ...base, gridImageAssetId: 6, gridImageAlt: 'ب'.repeat(IMAGE_ALT_MAX + 1) }).problem?.field).toBe('gridImageAlt');
  });

  it('counts the photo among the products and the block as something the page shows', () => {
    expect(collectionTextShows({ intro: '', imageAssetId: null, gridImageAssetId: 6 })).toBe(true);
    expect(collectionTextShows({ intro: '', imageAssetId: null, partsPageId: 9 })).toBe(true);
    expect(collectionTextShows({ intro: '', imageAssetId: null, gridImageAssetId: null, partsPageId: null })).toBe(false);
  });

  it('has the same limits in migration 0052, which adds and never drops', () => {
    const sql = readFileSync('drizzle/0052_storefront_collection_page.sql', 'utf8');
    expect(sql).toContain(`char_length(grid_caption) <= ${COLLECTION_GRID_CAPTION_MAX}`);
    expect(sql).toContain(`char_length(grid_image_alt) <= ${IMAGE_ALT_MAX} AND grid_image_alt !~ '[[:cntrl:]]'`);
    expect(sql).toContain("grid_caption !~ '[[:cntrl:]]'");
    expect(sql).toContain(`header_style IN ('large', 'small')`);
    for (const column of ['mobile_image_asset_id', 'grid_image_asset_id', 'parts_page_id']) expect(sql).toMatch(new RegExp(`CREATE INDEX[^;]*\\(${column}\\)[^;]*WHERE ${column} IS NOT NULL`));
    // a constraint is dropped only to be written again (the migration can run twice); no column or row goes
    expect(sql.replace(/DROP CONSTRAINT IF EXISTS chk_storefront_collections_\w+;/g, '')).not.toMatch(/\bDROP\b|\bDELETE\b|\bTRUNCATE\b/i);
  });
});

describe('where a collection stands on the site (collections piece 12-3)', () => {
  it('takes the show-on-site switch as a yes or no and the display order as a whole number from 0 to its highest, a left-out one as before the piece', () => {
    expect(checkedCollectionText({ name: 'کاشی', showOnSite: false, sortOrder: 7 }).values).toMatchObject({ showOnSite: false, sortOrder: 7 });
    expect(checkedCollectionText({ name: 'کاشی', sortOrder: COLLECTION_SORT_ORDER_MAX }).values).toMatchObject({ showOnSite: true, sortOrder: COLLECTION_SORT_ORDER_MAX });
    for (const showOnSite of [0, 1, 'false', null]) {
      expect(checkedCollectionText({ name: 'کاشی', showOnSite }).problem?.field, String(showOnSite)).toBe('showOnSite');
    }
    for (const sortOrder of [-1, 1.5, COLLECTION_SORT_ORDER_MAX + 1, '3', null, Number.NaN]) {
      expect(checkedCollectionText({ name: 'کاشی', sortOrder }).problem?.field, String(sortOrder)).toBe('sortOrder');
    }
  });

  it('lists the collections with an order first, 1 before 2, then the rest by name', () => {
    const order = byCollectionPlace(new Map([['لاجورد', 2], ['فیروزه', 1], ['کاشی', 0]]));
    expect(['کاشی', 'آینه', 'لاجورد', 'بیرون', 'فیروزه'].sort(order)).toEqual(['فیروزه', 'لاجورد', 'آینه', 'بیرون', 'کاشی']);
    // no order at all is the order by name the site had before the piece
    expect(['کاشی', 'آینه', 'بیرون'].sort(byCollectionPlace(new Map()))).toEqual(['آینه', 'بیرون', 'کاشی']);
  });

  it('keeps the limits of migration 0055 the same as the rules', () => {
    const sql = readFileSync('drizzle/0055_storefront_collection_places.sql', 'utf8');
    expect(sql).toContain('CHECK (show_on_site IN (0, 1))');
    expect(sql).toContain(`CHECK (sort_order BETWEEN 0 AND ${COLLECTION_SORT_ORDER_MAX})`);
  });
});
