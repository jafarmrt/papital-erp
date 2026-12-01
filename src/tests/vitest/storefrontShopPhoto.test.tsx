import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ShopPhotoFields } from '../../components/storefront/pages/ShopPhotoFields';
import {
  PAGE_SECTION_KINDS, SECTION_KIND_TITLES, SHOP_PHOTO_SPOTS_MAX, auditShopPhoto, checkedPage, emptySection, pageAssetIds, pageItemIds,
  type ShopPhotoSection,
} from '../../lib/storefront/storefrontPageRules';

/**
 * Site design piece 13 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.9): «خرید از روی عکس», one photo of the library
 * with 1 to 5 numbered spots, each a product, in whole percents from the photo's left and top edges.
 */
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useHasPermission: () => true };
});
afterEach(cleanup);

const page = (sections: unknown[]) => ({ title: 'عکس', slug: 'shop-photo', seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections });
const check = (sections: unknown[], forPublish = false) => checkedPage(page(sections), { forPublish, baseSlug: null });
const spot = (itemId: number, x = 30, y = 60) => ({ itemId, x, y });
const photo = (over: Record<string, unknown> = {}) => ({
  kind: 'shopPhoto', background: 'white', title: 'یک میز چیده', text: '', imageAssetId: 4, imageAlt: 'میز با بشقاب و کاسه', imageSide: 'right',
  spots: [spot(7), spot(9, 70, 20)], buttonLabel: '', buttonHref: '', ...over,
});
const code = (sections: unknown[], forPublish = false) => check(sections, forPublish).problem?.code ?? null;
const message = (sections: unknown[], forPublish = false) => check(sections, forPublish).problem?.message.replace('بخش ۱: ', '') ?? null;

describe('the shop-the-photo part (shopPhoto)', () => {
  it('is a part every page takes, starts empty, and names its photo and products for the checks', () => {
    expect(PAGE_SECTION_KINDS).toContain('shopPhoto');
    expect(SECTION_KIND_TITLES.shopPhoto).toBe('خرید از روی عکس');
    expect((emptySection('shopPhoto') as ShopPhotoSection).spots).toEqual([]);
    expect(check([emptySection('shopPhoto')]).problem).toBeNull();
    const kept = check([photo(), { kind: 'products', background: 'white', title: '', source: 'items', itemIds: [9, 11], collection: '' }], true);
    expect(kept.problem).toBeNull();
    expect(pageItemIds(kept.page!)).toEqual([7, 9, 11]);
    expect(pageAssetIds(kept.page!)).toEqual([4]);
  });

  it('refuses a place off the photo or not whole, the same product twice, a sixth spot and a field of its own', () => {
    expect(code([photo({ spots: [spot(7, 101)] })])).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(code([photo({ spots: [spot(7, -1)] })])).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(code([photo({ spots: [spot(7, 12.5)] })])).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(code([photo({ spots: [{ itemId: 7, x: '30', y: 60 }] })])).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(code([photo({ spots: [spot(0)] })])).toBe('STOREFRONT_PAGE_SECTION_INVALID');
    expect(code([photo({ spots: [spot(7), spot(7, 10, 10)] })])).toBe('STOREFRONT_PAGE_SECTION_INVALID');
    expect(code([photo({ spots: [1, 2, 3, 4, 5, 6].map(id => spot(id)) })])).toBe('STOREFRONT_PAGE_TOO_MANY');
    expect(code([photo({ spots: [{ ...spot(7), href: '/x' }] })])).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
    expect(code([photo({ imageSide: 'top' })])).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(code([photo({ buttonHref: 'javascript:alert(1)' })])).toBe('STOREFRONT_PAGE_LINK_INVALID');
    expect(code([photo({ extra: 1 })])).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
    expect(check([photo({ spots: [spot(7, 0, 100)] })]).problem).toBeNull();
  });

  it('is unfinished without its photo, its words for the photo, a spot, or half a button', () => {
    expect(message([photo({ imageAssetId: null })], true)).toBe('بخش «خرید از روی عکس» عکس ندارد.');
    expect(message([photo({ imageAlt: '' })], true)).toBe('عکس بخش «خرید از روی عکس» متن جایگزین می‌خواهد.');
    expect(message([photo({ spots: [] })], true)).toBe('بخش «خرید از روی عکس» دست‌کم ۱ نقطه با محصول می‌خواهد.');
    expect(message([photo({ buttonLabel: 'همه' })], true)).toBe('دکمهٔ بخش «خرید از روی عکس» هم نوشته می‌خواهد و هم پیوند.');
    expect(check([photo({ imageAssetId: null, spots: [] })]).problem).toBeNull();
  });

  it('is kept in the activity log with each spot\'s product and place', () => {
    const section = check([photo({ buttonLabel: 'همه', buttonHref: '/products' })]).page!.sections[0] as ShopPhotoSection;
    expect(auditShopPhoto(section, 200)).toEqual({ title: 'یک میز چیده', images: [4], spots: ['7 @ 30,60', '9 @ 70,20'], button: 'همه | /products' });
  });
});

const assets = { titleOf: () => 'میز', unusable: () => false, remember: () => undefined };
let last: ShopPhotoSection | null = null;
const products = [{ itemId: 7, name: 'بشقاب فیروزه‌ای', sku: 'A' }, { itemId: 9, name: 'کاسهٔ لاجوردی', sku: 'B' }, { itemId: 11, name: 'گلدان', sku: 'C' }];
function Harness({ start }: { start: ShopPhotoSection }) {
  const [section, setSection] = useState(start);
  const options = { pages: [], content: [], categories: [], collections: [], campaigns: [], products, news: [] } as never;
  return <ShopPhotoFields section={section} name="بخش ۱" assets={assets} options={options} onChange={(next) => { last = next; setSection(next); }} />;
}

describe('the fields of the shop-the-photo part', () => {
  it('adds a spot per product across the middle of the photo, sets its place by number, moves and removes it', () => {
    render(<Harness start={{ ...(emptySection('shopPhoto') as ShopPhotoSection), imageAssetId: 4 }} />);
    const photoButton = screen.getByLabelText('نخست یک نقطه با محصول بیفزایید') as HTMLButtonElement;
    expect(photoButton.disabled).toBe(true);
    const add = screen.getByLabelText(/افزودن نقطه با محصول/) as HTMLSelectElement;
    fireEvent.change(add, { target: { value: '7' } });
    fireEvent.change(add, { target: { value: '9' } });
    // side by side, never one on top of the other
    expect(last?.spots).toEqual([{ itemId: 7, x: 20, y: 50 }, { itemId: 9, x: 35, y: 50 }]);
    // a product on a spot is not offered again
    expect([...add.options].map(o => o.textContent)).toEqual(['یک محصول روی سایت را برگزینید', 'گلدان']);
    // the new spot is the one a click on the photo moves
    expect(screen.getByLabelText('نقطهٔ ۲ را به جای کلیک روی عکس ببرید')).toBeTruthy();
    fireEvent.change(screen.getAllByLabelText('از چپ ٪')[0], { target: { value: '۱۲' } });
    fireEvent.change(screen.getAllByLabelText('از بالا ٪')[0], { target: { value: '140' } });
    expect(last?.spots[0]).toEqual({ itemId: 7, x: 12, y: 100 });
    // an emptied field or one that is no whole number leaves the spot where it is
    const left = screen.getAllByLabelText('از چپ ٪')[0] as HTMLInputElement;
    fireEvent.change(left, { target: { value: '' } });
    fireEvent.change(left, { target: { value: '1.5' } });
    expect(last?.spots[0]).toEqual({ itemId: 7, x: 12, y: 100 });
    fireEvent.blur(left);
    expect(left.value).toBe('12');
    fireEvent.keyDown(left, { key: 'ArrowUp' });
    fireEvent.keyDown(left, { key: 'ArrowUp' });
    fireEvent.keyDown(left, { key: 'ArrowDown' });
    // at the edge the key changes nothing, and the field shows the place again
    const top = screen.getAllByLabelText('از بالا ٪')[0] as HTMLInputElement;
    fireEvent.change(top, { target: { value: '150' } });
    const before = last;
    fireEvent.keyDown(top, { key: 'ArrowUp' });
    expect(last).toBe(before);
    expect(top.value).toBe('100');
    expect(last?.spots[0]).toEqual({ itemId: 7, x: 13, y: 100 });
    fireEvent.click(screen.getByRole('button', { name: 'نقطهٔ ۲ بالاتر' }));
    expect(last?.spots.map(s => s.itemId)).toEqual([9, 7]);
    fireEvent.click(screen.getByRole('button', { name: 'حذف نقطهٔ ۱' }));
    expect(last?.spots.map(s => s.itemId)).toEqual([7]);
    expect(screen.getByText('بشقاب فیروزه‌ای')).toBeTruthy();
    // a spot added after one was removed takes a free place, not the one left at 35
    fireEvent.change(screen.getAllByLabelText('از چپ ٪')[0], { target: { value: '35' } });
    fireEvent.change(screen.getAllByLabelText('از بالا ٪')[0], { target: { value: '50' } });
    fireEvent.change(add, { target: { value: '9' } });
    expect(last?.spots).toEqual([{ itemId: 7, x: 35, y: 50 }, { itemId: 9, x: 20, y: 50 }]);
    // the photo is for the mouse: the keyboard sets a place in the number fields
    const photoLabel = screen.getByLabelText(/روی عکس ببرید/);
    expect([photoLabel.getAttribute('tabindex'), photoLabel.getAttribute('aria-hidden')]).toEqual(['-1', 'true']);
  });

  it('moves the chosen spot to where the photo is clicked, in whole percents from its left and top, and the same spot after another is removed', () => {
    const start = [{ itemId: 7, x: 50, y: 50 }, { itemId: 9, x: 50, y: 50 }, { itemId: 11, x: 50, y: 50 }];
    render(<Harness start={{ ...(emptySection('shopPhoto') as ShopPhotoSection), imageAssetId: 4, spots: start }} />);
    const box = () => ({ left: 100, top: 50, width: 400, height: 500, right: 500, bottom: 550, x: 100, y: 50, toJSON: () => ({}) });
    fireEvent.click(screen.getByLabelText('نقطهٔ ۲: جابه‌جایی با کلیک روی عکس'));
    const photoButton = screen.getByLabelText('نقطهٔ ۲ را به جای کلیک روی عکس ببرید');
    photoButton.getBoundingClientRect = box;
    fireEvent.click(photoButton, { clientX: 201, clientY: 425, detail: 1 });
    expect(last?.spots[1]).toEqual({ itemId: 9, x: 25, y: 75 });
    // Enter or Space on the photo is a click with no place: the spot stays
    fireEvent.click(photoButton, { clientX: 0, clientY: 0, detail: 0 });
    expect(last?.spots[1]).toEqual({ itemId: 9, x: 25, y: 75 });
    // the spot above the chosen one is removed: the chosen one is still the same product
    fireEvent.click(screen.getByRole('button', { name: 'حذف نقطهٔ ۱' }));
    const after = screen.getByLabelText('نقطهٔ ۱ را به جای کلیک روی عکس ببرید');
    after.getBoundingClientRect = box;
    fireEvent.click(after, { clientX: 500, clientY: 50, detail: 1 });
    expect(last?.spots).toEqual([{ itemId: 9, x: 100, y: 0 }, { itemId: 11, x: 50, y: 50 }]);
  });

  it('keeps the first spot chosen, by its product, when it is moved before any spot was chosen', () => {
    render(<Harness start={{ ...(emptySection('shopPhoto') as ShopPhotoSection), imageAssetId: 4, spots: [{ itemId: 7, x: 10, y: 10 }, { itemId: 9, x: 90, y: 90 }] }} />);
    expect(screen.getByLabelText('نقطهٔ ۱ را به جای کلیک روی عکس ببرید')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'نقطهٔ ۲ بالاتر' }));
    expect(last?.spots.map(s => s.itemId)).toEqual([9, 7]);
    expect(screen.getByLabelText('نقطهٔ ۲ را به جای کلیک روی عکس ببرید')).toBeTruthy();
  });

  it('stops offering products at five spots and names a product no longer on the site', () => {
    render(<Harness start={{ ...(emptySection('shopPhoto') as ShopPhotoSection), spots: [1, 2, 3, 4, 5].map(itemId => ({ itemId, x: 10, y: 10 })) }} />);
    expect(SHOP_PHOTO_SPOTS_MAX).toBe(5);
    expect((screen.getByLabelText(/افزودن نقطه با محصول/) as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getAllByText('محصولی که اکنون روی سایت نیست')).toHaveLength(5);
    // no photo yet: nothing to click on
    expect(screen.queryByLabelText(/روی عکس ببرید/)).toBeNull();
  });
});
