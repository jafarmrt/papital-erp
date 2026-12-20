import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CollectionTextList, CollectionTextRow } from '../../lib/storefront/storefrontCollectionContracts';

/**
 * Collections piece 12-3 (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12.3): «نمایش در سایت» and «ترتیب نمایش» in the
 * form of a collection of «کالکشن‌های سایت», saved with its words, and what the list says of them.
 */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...(args as [])), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});
const permissions = vi.hoisted(() => ({ current: [] as string[] }));
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useHasPermission: (key: string) => permissions.current.includes(key) };
});

const StorefrontCollectionsPage = (await import('../../pages/StorefrontCollectionsPage')).default;

const row = (over: Partial<CollectionTextRow>): CollectionTextRow => ({
  name: 'کاشی', intro: '', imageAssetId: null, imageAlt: '', morePageId: null, count: 4, imageTitle: '', imageUsable: false, morePageTitle: '', morePageLive: false, total: 4,
  headerStyle: 'large', mobileImageAssetId: null, gridImageAssetId: null, gridImageAlt: '', gridCaption: '', partsPageId: null, mobileImageTitle: '', mobileImageUsable: false, gridImageTitle: '', gridImageUsable: false, showOnSite: true, sortOrder: 0, version: 0, ...over,
});
const WRITTEN = row({ name: 'فیروزه', intro: 'سنگ نیشابور', imageAssetId: 31, imageAlt: 'انگشتر فیروزه', morePageId: 8, imageTitle: 'عکس فیروزه', imageUsable: true, morePageTitle: 'داستان فیروزه', morePageLive: true, version: 3, count: 2 });
const PAGES = [{ id: 8, title: 'داستان فیروزه', live: true }, { id: 9, title: 'راهنمای نگهداری', live: false }];
const LIST: CollectionTextList = { data: [row({}), WRITTEN, row({ name: 'قدیمی', intro: 'متنی که مانده', count: 0, total: 0, version: 1 })], pages: PAGES };

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  permissions.current = [];
});


function open(options: { list?: () => CollectionTextList; save?: (body: Record<string, unknown>) => Promise<{ data: CollectionTextRow }> | { data: CollectionTextRow } } = {}) {
  fetchJson.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    if (url === '/storefront/collections' && !init) return options.list ? options.list() : LIST;
    if (url.startsWith('/storefront/pages/image-options') && !init) return { data: [{ id: 40, title: 'عکس تازه', section: 'کالکشن‌ها', itemCode: '', width: 2000, height: 860 }], total: 1, page: 1, limit: 24 };
    if (url === '/storefront/collections' && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      if (options.save) return options.save(body);
      const before = LIST.data.find(r => r.name === body.name) ?? row({});
      return { data: { ...before, ...body, version: Number(body.version) + 1 } as CollectionTextRow };
    }
    throw new Error(`unexpected call ${init?.method ?? 'GET'} ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><StorefrontCollectionsPage /></QueryClientProvider>);
  return client;
}
const openRow = async (name: string) => {
  const list = await screen.findByRole('list', { name: 'کالکشن‌ها' });
  const item = within(list).getAllByRole('listitem').find(li => within(li).queryByText(name)) as HTMLElement;
  fireEvent.click(within(item).getByRole('button', { expanded: false }));
  return within(item).getByRole('form', { name: `متن و تصویر کالکشن ${name}` });
};

describe('collections piece 12-3: the show-on-site switch and the display order', () => {
  it('keeps a collection off the site and gives it a place, saved with its words, and the list says both', async () => {
    permissions.current = ['site_content.manage'];
    const saved: Array<Record<string, unknown>> = [];
    open({
      list: () => ({ data: [row({}), row({ name: 'فیروزه', showOnSite: false, sortOrder: 2, version: 4 })], pages: PAGES }),
      save: (body) => { saved.push(body); return { data: { ...row({}), ...body, version: 1 } as CollectionTextRow }; },
    });
    const list = await screen.findByRole('list', { name: 'کالکشن‌ها' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first.textContent).not.toContain('پنهان از سایت');
    expect(second.textContent).toContain('پنهان از سایت');
    expect(second.textContent).toContain('ترتیب ۲');
    const form = await openRow('کاشی');
    const shown = within(form).getByRole('checkbox', { name: 'نمایش در سایت' }) as HTMLInputElement;
    expect(shown.checked).toBe(true);
    const save = within(form).getByRole('button', { name: 'ذخیره' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(shown);
    // the field says what hiding does, read with it
    const hint = document.getElementById(shown.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toContain('صفحه‌اش باز نمی‌شود');
    fireEvent.change(within(form).getByLabelText('ترتیب نمایش'), { target: { value: '۳' } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(saved).toEqual([expect.objectContaining({ name: 'کاشی', intro: '', showOnSite: false, sortOrder: 3, version: 0 })]));
  });

  it('refuses an order past its highest before sending, even beside another change', async () => {
    permissions.current = ['site_content.manage'];
    const saved: Array<Record<string, unknown>> = [];
    open({
      list: () => ({ data: [row({ sortOrder: 5, version: 2 })], pages: PAGES }),
      save: (body) => { saved.push(body); return { data: { ...row({}), ...body, version: 3 } as CollectionTextRow }; },
    });
    const form = await openRow('کاشی');
    expect((within(form).getByLabelText('ترتیب نمایش') as HTMLInputElement).value).toBe('۵');
    fireEvent.click(within(form).getByRole('checkbox', { name: 'نمایش در سایت' }));
    fireEvent.change(within(form).getByLabelText('ترتیب نمایش'), { target: { value: '10000' } });
    expect(within(form).getByRole('alert').textContent).toContain('«ترتیب نمایش» عددی درست از ۰ تا ۹۹۹۹ است.');
    const save = within(form).getByRole('button', { name: 'ذخیره' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.submit(form);
    fireEvent.change(within(form).getByLabelText('ترتیب نمایش'), { target: { value: '9999' } });
    fireEvent.click(save);
    await waitFor(() => expect(saved).toEqual([expect.objectContaining({ showOnSite: false, sortOrder: 9999, version: 2 })]));
  });
});
