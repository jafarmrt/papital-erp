import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PageDetail, PageListRow } from '../../lib/storefront/storefrontPageContracts';
import { checkedPage, type PageValues } from '../../lib/storefront/storefrontPageRules';
import { CAMPAIGN_LIST_TITLE_MAX, campaignProblem, normalizedCampaign, type CampaignValues } from '../../lib/storefront/storefrontCampaignRules';
import { StorefrontCampaignParts } from '../../components/storefront/StorefrontCampaignParts';

/**
 * Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): «بستهٔ بخش‌ها» in the ERP: its rules (a name
 * that never changes, no search words or share image), the list and the new-page form of «صفحه‌های سایت», its editor
 * (no address or search fields, where it is used, no removal while used), and its fields in a campaign page's editor.
 */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...(args as [])), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useHasPermission: () => true };
});

const StorefrontPagesPage = (await import('../../pages/StorefrontPagesPage')).default;

const SLUG = 'parts-0a1b2c3d4e';
const blockDraft: PageValues = { title: 'بستهٔ یلدا', slug: SLUG, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections: [{ kind: 'button', background: 'white', label: 'خرید', href: '/products' }] };
const row = (over: Partial<PageListRow>): PageListRow => ({
  id: 1, kind: 'base', slug: 'about', title: 'درباره ما', status: 'draft', publishedAt: '', updatedAt: '2026-12-01 10:00:00', updatedBy: '', version: 1, usedBy: [], ...over,
});
const LIST = [row({}), row({ id: 7, kind: 'block', slug: SLUG, title: 'بستهٔ یلدا', status: 'published', usedBy: ['یلدا با پاپیتال'] }), row({ id: 8, kind: 'block', slug: 'parts-ffff000011', title: 'بستهٔ خالی' })];
const detailOf = (usedBy: string[]): PageDetail => ({
  ...row({ id: 7, kind: 'block', slug: SLUG, title: 'بستهٔ یلدا', status: 'published', version: 3, usedBy }),
  draft: blockDraft, assets: [], menuPlaces: [], linkedCollections: [], linkedFromHome: false,
});

type Call = [string, { method?: string; body?: string } | undefined];
const posts = () => (fetchJson.mock.calls as Call[]).filter(([url, init]) => url === '/storefront/pages' && init?.method === 'POST');

function open(address: string, usedBy: string[] = ['یلدا با پاپیتال']) {
  fetchJson.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === '/storefront/pages' && !init) return { data: LIST };
    if (url === '/storefront/menus/link-options') return { data: { categories: [], collections: [], campaigns: [], products: [] } };
    if (url === '/storefront/pages/7' && !init) return { data: detailOf(usedBy) };
    if (url === '/storefront/pages' && init?.method === 'POST') return { data: { ...detailOf([]), id: 7 } };
    throw new Error(`unexpected call ${init?.method ?? 'GET'} ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[address]}><StorefrontPagesPage /></MemoryRouter></QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
});

describe('the rules of a block of sections', () => {
  const rules = { forPublish: true, baseSlug: null, blockSlug: SLUG, noun: 'بستهٔ بخش‌ها' } as const;

  it('keeps its name and takes no search words, share image or shipping part', () => {
    expect(checkedPage(blockDraft, rules).problem).toBeNull();
    expect(checkedPage({ ...blockDraft, slug: 'my-block' }, rules).problem?.code).toBe('STOREFRONT_PAGE_SLUG_INVALID');
    for (const change of [{ seoTitle: 'عنوان' }, { seoDescription: 'توضیح' }, { noindex: true }, { shareImageAssetId: 4 }]) {
      expect(checkedPage({ ...blockDraft, ...change }, rules).problem?.code, JSON.stringify(change)).toMatch(/^STOREFRONT_PAGE_(FIELD|IMAGE)_INVALID$/);
    }
    expect(checkedPage({ ...blockDraft, sections: [{ kind: 'shippingMethods', background: 'white', title: 'ارسال' }] }, rules).problem?.code).toBe('STOREFRONT_PAGE_SECTION_INVALID');
    expect(checkedPage({ ...blockDraft, sections: [] }, rules).problem?.message).toBe('بستهٔ بخش‌ها هنوز بخشی ندارد.');
  });

  it('gives a campaign page a block, a place for it and a title of its list, within bounds', () => {
    const page: CampaignValues = {
      slug: 'yalda', title: 'یلدا', summary: '', body: '', heroAssetId: null, source: 'collection', collection: 'یلدا', itemIds: [], saleId: null, discountCode: '',
      startsOn: '', endsOn: '', homeBanner: false, isActive: true, countdown: false, facts: [], partsPageId: 7, partsFirst: true, listTitle: '  همهٔ \n هدیه‌ها ',
    };
    const kept = normalizedCampaign(page);
    expect([kept.partsPageId, kept.partsFirst, kept.listTitle]).toEqual([7, true, 'همهٔ هدیه‌ها']);
    expect(campaignProblem(kept)).toBeNull();
    expect(campaignProblem(normalizedCampaign({ ...page, listTitle: 'ا'.repeat(CAMPAIGN_LIST_TITLE_MAX + 1) }))?.field).toBe('listTitle');
    expect(campaignProblem({ ...kept, partsPageId: -1 })?.code).toBe('STOREFRONT_CAMPAIGN_PARTS_INVALID');
  });
});

describe('blocks in the site pages screen', () => {
  it('lists a block with no address and where it is used, and makes one with a name only', async () => {
    open('/site-pages');
    const items = await within(await screen.findByRole('list', { name: 'صفحه‌ها' })).findAllByRole('listitem');
    expect(items[1].textContent).toContain('بستهٔ بخش‌ها');
    expect(items[1].textContent).toContain('به کار رفته در «یلدا با پاپیتال»');
    expect(items[1].textContent).not.toContain('/pages/');
    expect(items[2].textContent).toContain('هنوز در هیچ صفحهٔ ویژه یا کالکشنی به کار نرفته');

    const form = screen.getByRole('form', { name: 'صفحهٔ تازه' });
    fireEvent.click(within(form).getByLabelText(/بستهٔ بخش‌ها/));
    expect(within(form).getByLabelText('نشانی لاتین').closest('[hidden]')).not.toBeNull();
    fireEvent.change(within(form).getByLabelText('نام بسته'), { target: { value: 'بستهٔ زمستان' } });
    fireEvent.click(within(form).getByRole('button', { name: 'ساختن بسته' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(JSON.parse(posts()[0][1]?.body ?? '{}')).toEqual({ title: 'بستهٔ زمستان', slug: '', template: null, kind: 'block' });
  });

  it('opens a block without address or search fields, says where it is used and keeps it from removal', async () => {
    open('/site-pages?page=7');
    const note = await screen.findByText(/این یک «بستهٔ بخش‌ها» است/);
    expect(note.textContent).toContain('به کار رفته در «یلدا با پاپیتال»');
    expect(screen.getByLabelText('نام بسته')).toBeTruthy();
    for (const hidden of ['نشانی لاتین', 'عنوان جست‌وجو (اختیاری)', 'توضیح جست‌وجو (اختیاری)']) expect(screen.getByLabelText(hidden).closest('[hidden]'), hidden).not.toBeNull();
    expect(screen.queryByText('این صفحه در موتور جست‌وجو نیاید')).toBeNull();
    expect(screen.queryByText(/تصویر اشتراک‌گذاری/)).toBeNull();
    expect((screen.getByRole('button', { name: 'حذف بسته' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('lets a block no page uses be removed', async () => {
    open('/site-pages?page=7', []);
    await screen.findByText(/هنوز در هیچ صفحهٔ ویژه یا کالکشنی به کار نرفته است/);
    expect((screen.getByRole('button', { name: 'حذف بسته' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('the block of a campaign page in its editor', () => {
  const blocks = [{ id: 7, title: 'بستهٔ یلدا', published: true }, { id: 8, title: 'بستهٔ زمستان', published: false }];
  const value = { partsPageId: null, partsFirst: false, listTitle: '' };

  it('offers the blocks, says when one is not published, and asks the place only with a block', () => {
    const onChange = vi.fn();
    const { rerender } = render(<StorefrontCampaignParts value={value} blocks={blocks} onChange={onChange} />);
    expect((screen.getByRole('checkbox', { name: 'بخش‌ها بالای فهرست محصولات بیاید' }) as HTMLInputElement).disabled).toBe(true);
    const select = screen.getByLabelText('بستهٔ بخش‌ها') as HTMLSelectElement;
    expect([...select.options].map(o => o.textContent)).toEqual(['بی بخش', 'بستهٔ یلدا', 'بستهٔ زمستان (منتشرنشده)']);
    fireEvent.change(select, { target: { value: '8' } });
    expect(onChange).toHaveBeenLastCalledWith({ ...value, partsPageId: 8 });
    rerender(<StorefrontCampaignParts value={{ ...value, partsPageId: 8 }} blocks={blocks} onChange={onChange} />);
    expect(screen.getByText(/هنوز منتشر نشده/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'بخش‌ها بالای فهرست محصولات بیاید' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...value, partsPageId: 8, partsFirst: true });
    fireEvent.change(screen.getByLabelText('عنوان فهرست محصولات (اختیاری)'), { target: { value: 'همهٔ هدیه‌ها' } });
    expect(onChange).toHaveBeenLastCalledWith({ ...value, partsPageId: 8, listTitle: 'همهٔ هدیه‌ها' });
    rerender(<StorefrontCampaignParts value={{ ...value, partsPageId: 99 }} blocks={blocks} onChange={onChange} />);
    expect(screen.getByText(/این بسته دیگر در «صفحه‌های سایت» نیست/)).toBeTruthy();
  });
});
