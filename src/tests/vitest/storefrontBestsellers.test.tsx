import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BESTSELLER_DAYS, PRODUCT_ROW_BADGE_MAX, bestsellerDaysOf, checkedPage, type PageSection } from '../../lib/storefront/storefrontPageRules';
import { ProductRowFields } from '../../components/storefront/pages/ProductRowFields';

const netSold = vi.hoisted(() => vi.fn<(range: { from: string; to: string }) => Promise<Map<number, number>>>());
vi.mock('../../db/drizzle.js', () => ({ orm: {} }));
vi.mock('../../services/reports/salesItemQuantities.js', () => ({ netSoldQuantities: netSold }));
const { BESTSELLERS_KEEP_MS, bestsellerOrder, bestsellerRange, keepBestsellersFor, soldInLast } = await import('../../services/storefront/storefrontBestsellers');

/**
 * Site design piece 16 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.12): «پرفروش‌ها، از فروش واقعی» as a source of a
 * «ردیف محصولات», with its range of days and a label on the row's cards; the order it gives; and its fields in the page
 * builder. A row saved before the piece reads and saves as it did.
 */
afterEach(() => { cleanup(); vi.useRealTimers(); keepBestsellersFor(0); netSold.mockReset(); });

type ProductsSection = Extract<PageSection, { kind: 'products' }>;
const page = (sections: unknown[]) => ({ title: 'پرفروش‌ها', slug: 'bestsellers', seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections });
const check = (sections: unknown[], forPublish = false) => checkedPage(page(sections), { forPublish, baseSlug: null });
const row = (over: Record<string, unknown> = {}) => ({ kind: 'products', background: 'white', title: 'پرفروش‌ها', source: 'bestsellers', itemIds: [], collection: '', ...over });

describe('a bestsellers row in the rules', () => {
  it('takes the three ranges and a short label, and needs nothing chosen to go on the site', () => {
    expect(BESTSELLER_DAYS).toEqual([30, 60, 90]);
    for (const days of BESTSELLER_DAYS) expect(check([row({ days, badge: 'پرفروش' })], true).page?.sections).toEqual([row({ days, badge: 'پرفروش' })]);
    expect(check([row()], true).problem).toBeNull();
    expect(check([row({ badge: 'پ'.repeat(PRODUCT_ROW_BADGE_MAX) })]).problem).toBeNull();
  });

  it('refuses a range nobody offers, a label past its length or hiding a character, and a source nobody made', () => {
    for (const days of [0, 45, '30', null, 30.5]) expect(check([row({ days })]).problem?.code, String(days)).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(check([row({ badge: 'پ'.repeat(PRODUCT_ROW_BADGE_MAX + 1) })]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_TOO_LONG');
    expect(check([row({ badge: `پر${String.fromCharCode(0x202e)}فروش` })]).problem).not.toBeNull();
    expect(check([row({ source: 'trending' })]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_INVALID');
  });

  it('leaves a row saved before the piece as it was, so a save alone changes no copy', () => {
    const old = { kind: 'products', background: 'white', title: 'برگزیده', source: 'items', itemIds: [4], collection: '' };
    expect(check([old]).page?.sections).toEqual([old]);
    expect(bestsellerDaysOf(undefined)).toBe(30);
    expect(bestsellerDaysOf(60)).toBe(60);
    expect(bestsellerDaysOf(45)).toBe(30);
  });
});

describe('the order of a bestsellers row', () => {
  const items = ['e', 'd', 'c', 'b', 'a'].map((name, i) => ({ itemId: i + 1, name }));
  it('puts the most sold first, then those that sold as many and those that sold nothing in the shop order', () => {
    const sold = new Map([[5, 50], [3, 20], [4, 20], [99, 1000]]);
    expect(bestsellerOrder(items, sold).map(i => i.name).join('')).toBe('acbed');
    expect(bestsellerOrder(items, new Map()).map(i => i.name).join('')).toBe('edcba');
  });

  it('counts the last days to today in Tehran, today included', () => {
    // 21:00 UTC on 1 Dec is already 2 Dec in Tehran
    const late = new Date('2026-12-01T21:00:00Z');
    expect(bestsellerRange(30, late)).toEqual({ from: '2026-11-03', to: '2026-12-02' });
    expect(bestsellerRange(90, new Date('2026-12-01T10:00:00Z'))).toEqual({ from: '2026-09-03', to: '2026-12-01' });
  });
});

describe('the sums behind a bestsellers row', () => {
  it('reads once for callers at the same moment, keeps the sums half an hour, then reads again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    keepBestsellersFor(BESTSELLERS_KEEP_MS);
    netSold.mockResolvedValueOnce(new Map([[1, 5]])).mockResolvedValueOnce(new Map([[2, 9]]));
    const [first, second] = await Promise.all([soldInLast(30), soldInLast(30)]);
    expect(first).toBe(second);
    expect(netSold).toHaveBeenCalledTimes(1);
    expect(netSold).toHaveBeenLastCalledWith({ from: '2026-11-02', to: '2026-12-01' });
    vi.setSystemTime(Date.now() + BESTSELLERS_KEEP_MS - 1);
    expect(await soldInLast(30)).toBe(first);
    expect(netSold).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1);
    expect([...(await soldInLast(30))]).toEqual([[2, 9]]);
    expect(netSold).toHaveBeenCalledTimes(2);
  });

  it('keeps each range apart, and never keeps a read that began before the sums were forgotten', async () => {
    keepBestsellersFor(BESTSELLERS_KEEP_MS);
    let finish: (sold: Map<number, number>) => void = () => undefined;
    netSold.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const early = soldInLast(60);
    keepBestsellersFor(BESTSELLERS_KEEP_MS);
    // asked again while the old read still runs: a read of its own, not the old one
    netSold.mockResolvedValueOnce(new Map([[3, 3]])).mockResolvedValueOnce(new Map([[4, 4]]));
    const fresh = soldInLast(60);
    finish(new Map([[1, 1]]));
    expect([...(await early)]).toEqual([[1, 1]]);
    expect([...(await fresh)]).toEqual([[3, 3]]);
    expect([...(await soldInLast(60))]).toEqual([[3, 3]]);
    expect([...(await soldInLast(90))]).toEqual([[4, 4]]);
    expect(netSold).toHaveBeenCalledTimes(3);
  });
});

function Row({ start, seen }: { start: ProductsSection; seen: (next: ProductsSection) => void }) {
  const [section, setSection] = useState(start);
  return <ProductRowFields section={section} options={{ products: [], collections: ['کاشی'] } as never} onChange={(next) => { seen(next); setSection(next); }} />;
}

describe('a bestsellers row in the page builder', () => {
  it('offers the three sources, and for bestsellers the range (30 days at first) and what it does', () => {
    const seen = vi.fn<(next: ProductsSection) => void>();
    render(<Row start={{ kind: 'products', background: 'white', title: '', source: 'items', itemIds: [], collection: '' }} seen={seen} />);
    const sources = screen.getAllByRole('radio');
    expect(sources.map(radio => radio.parentElement?.textContent)).toEqual(['محصولات انتخابی', 'یک کالکشن', 'پرفروش‌ها، از فروش واقعی']);
    fireEvent.click(sources[2]);
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'bestsellers', days: 30 }));
    const days = screen.getByLabelText('بازهٔ فروش') as HTMLSelectElement;
    expect([...days.options].map(o => o.textContent)).toEqual(['۳۰ روز گذشته', '۶۰ روز گذشته', '۹۰ روز گذشته']);
    expect(document.getElementById(days.getAttribute('aria-describedby') ?? '')?.textContent).toContain('هیچ عددی از فروش روی سایت نمی‌آید');
    fireEvent.change(days, { target: { value: '90' } });
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ days: 90 }));
  });

  it('takes a label for the cards of any row, as short as the rule says', () => {
    const seen = vi.fn<(next: ProductsSection) => void>();
    render(<Row start={{ kind: 'products', background: 'white', title: '', source: 'collection', itemIds: [], collection: 'کاشی' }} seen={seen} />);
    const badge = screen.getByLabelText('برچسب روی کارت‌های این ردیف (اختیاری)') as HTMLInputElement;
    expect(badge.maxLength).toBe(PRODUCT_ROW_BADGE_MAX);
    fireEvent.change(badge, { target: { value: 'تازه' } });
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ badge: 'تازه', source: 'collection' }));
    expect(screen.queryByLabelText('بازهٔ فروش')).toBeNull();
    expect(badge.placeholder).toBe('');
    expect(document.getElementById(badge.getAttribute('aria-describedby') ?? '')?.textContent).not.toContain('جای خالی');
  });

  it('says on a bestsellers row that the label goes on the cards that only fill the row too', () => {
    render(<Row start={{ kind: 'products', background: 'white', title: '', source: 'bestsellers', itemIds: [], collection: '', days: 30 }} seen={vi.fn()} />);
    const badge = screen.getByLabelText('برچسب روی کارت‌های این ردیف (اختیاری)') as HTMLInputElement;
    expect(badge.placeholder).toBe('');
    expect(document.getElementById(badge.getAttribute('aria-describedby') ?? '')?.textContent).toContain('فقط جای خالی ردیف را پر می‌کنند');
  });
});
