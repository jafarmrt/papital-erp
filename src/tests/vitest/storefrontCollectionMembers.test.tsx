import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import toast from 'react-hot-toast';
import type { CollectionProductList, CollectionProductRow, CollectionTextList, CollectionTextRow } from '../../lib/storefront/storefrontCollectionContracts';
import { collectionHints, lookalikeCollection, typedCollections, withHint, withNamesInUse } from '../../lib/media/collectionNames';

/**
 * Collections in bulk (owner request 2026-12-01, docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12): in «کالکشن‌های سایت»
 * the products of a collection are read only once asked for, a holder of the view keys alone sees them without
 * checkboxes, the product card's keys take several out or put several in with one request, a product with twenty
 * collections cannot be ticked, and a collection is started by its name (a name that looks like one in use is pointed
 * out first). Under every «کالکشن‌ها» field, the names in use are offered and a look-alike name is pointed out.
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
const { CollectionNameHints } = await import('../../components/media/CollectionNameHints');

const text = (over: Partial<CollectionTextRow>): CollectionTextRow => ({
  name: 'ایرانشهر', intro: '', imageAssetId: null, imageAlt: '', morePageId: null, count: 1, total: 2, imageTitle: '', imageUsable: false, morePageTitle: '',
  headerStyle: 'large', mobileImageAssetId: null, gridImageAssetId: null, gridImageAlt: '', gridCaption: '', partsPageId: null, mobileImageTitle: '', mobileImageUsable: false, gridImageTitle: '', gridImageUsable: false, morePageLive: false, showOnSite: true, sortOrder: 0, version: 0, ...over,
});
const LIST: CollectionTextList = { data: [text({})], pages: [] };
const product = (itemId: number, over: Partial<CollectionProductRow> = {}): CollectionProductRow => ({
  itemId, code: `P-${itemId}`, name: `گردنبند ${itemId}`, category: 'گردنبند', picture: null, onSite: itemId === 1, collectionCount: 1, ...over,
});
const MEMBERS: CollectionProductList = { name: 'ایرانشهر', data: [product(1), product(2)], more: false };
const FOUND: CollectionProductList = { name: 'ایرانشهر', data: [product(7), product(8, { collectionCount: 20 })], more: false };

type Init = { method?: string; body?: string } | undefined;
const posts = () => (fetchJson.mock.calls as Array<[string, Init]>).filter(([, init]) => init?.method === 'POST').map(([url, init]) => [url, JSON.parse(String(init?.body))]);
const gets = () => (fetchJson.mock.calls as Array<[string, Init]>).filter(([, init]) => !init).map(([url]) => url);

function open() {
  fetchJson.mockImplementation(async (url: string, init?: Init) => {
    if (url === '/storefront/collections' && !init) return LIST;
    if (url.startsWith('/storefront/collections/products?')) return MEMBERS;
    if (url.startsWith('/storefront/collections/product-search?')) return FOUND;
    if (url === '/media/collections/members' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { name: string; add: number[]; remove: number[] };
      return { success: true, data: { name: body.name, added: body.add.length, removed: body.remove.length, unchanged: 0 } };
    }
    throw new Error(`unexpected call ${init?.method ?? 'GET'} ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><StorefrontCollectionsPage /></QueryClientProvider>);
}

async function openProducts(name = 'ایرانشهر') {
  const list = await screen.findByRole('list', { name: 'کالکشن‌ها' });
  const item = within(list).getAllByRole('listitem').find(li => within(li).queryByText(name)) as HTMLElement;
  fireEvent.click(within(item).getByRole('button', { expanded: false }));
  fireEvent.click(within(item).getByRole('button', { name: 'محصولات این کالکشن (۲)' }));
  return within(item).findByRole('region', { name: `محصولات کالکشن ${name}` });
}

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  permissions.current = [];
  vi.mocked(toast.success).mockClear();
});

describe('the products of a collection on the collections screen of the site', () => {
  it('reads them only when asked, and shows a holder of the view keys alone no way to change them', async () => {
    permissions.current = ['site_content.view'];
    open();
    await screen.findByRole('list', { name: 'کالکشن‌ها' });
    expect(gets().some(url => url.includes('/products?'))).toBe(false);
    expect(screen.queryByRole('form', { name: 'کالکشن تازه' })).toBeNull();
    const panel = await openProducts();
    await within(panel).findByText('گردنبند 1');
    expect(gets()).toContain(`/storefront/collections/products?name=${encodeURIComponent('ایرانشهر')}`);
    expect(within(panel).queryAllByRole('checkbox')).toHaveLength(0);
    expect(within(panel).getByText('روی سایت')).toBeTruthy();
    expect(within(panel).getByText('روی سایت نیست')).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: /افزودن محصول/ })).toBeNull();
  });

  it('takes the ticked products out of the collection with one request', async () => {
    permissions.current = ['site_content.view', 'products.edit'];
    open();
    const panel = await openProducts();
    const first = await within(panel).findByRole('checkbox', { name: /گردنبند 1/ });
    const remove = within(panel).getByRole('button', { name: 'برداشتن از کالکشن' }) as HTMLButtonElement;
    expect(remove.disabled).toBe(true);
    fireEvent.click(first);
    fireEvent.click(within(panel).getByRole('checkbox', { name: /گردنبند 2/ }));
    fireEvent.click(within(panel).getByRole('button', { name: 'برداشتن ۲ محصول از کالکشن' }));
    await waitFor(() => expect(posts()).toEqual([['/media/collections/members', { name: 'ایرانشهر', add: [], remove: [1, 2] }]]));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('۲ محصول از کالکشن «ایرانشهر» برداشته شد'));
  });

  it('drops a tick whose product has left the list after a refusal (review of 12-1)', async () => {
    permissions.current = ['site_content.view', 'products.edit'];
    open();
    let removed = false;
    const base = fetchJson.getMockImplementation() as (url: string, init?: Init) => Promise<unknown>;
    fetchJson.mockImplementation(async (url: string, init?: Init) => {
      if (url.startsWith('/storefront/collections/products?')) return removed ? { ...MEMBERS, data: [product(1)] } : MEMBERS;
      if (url === '/media/collections/members') {
        removed = true;
        throw new Error('some chosen products are gone');
      }
      return base(url, init);
    });
    const panel = await openProducts();
    fireEvent.click(await within(panel).findByRole('checkbox', { name: /گردنبند 2/ }));
    fireEvent.click(within(panel).getByRole('button', { name: 'برداشتن ۱ محصول از کالکشن' }));
    await waitFor(() => expect(within(panel).queryByRole('checkbox', { name: /گردنبند 2/ })).toBeNull());
    expect((within(panel).getByRole('button', { name: 'برداشتن از کالکشن' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('adds the ticked products found by a search, and a product with twenty collections cannot be ticked', async () => {
    permissions.current = ['site_content.view', 'media.manage'];
    open();
    const panel = await openProducts();
    fireEvent.click(within(panel).getByRole('button', { name: 'افزودن محصول به این کالکشن' }));
    fireEvent.change(within(panel).getByLabelText(/جست‌وجوی محصول با کد یا نام/), { target: { value: 'گردن' } });
    await waitFor(() => expect(gets()).toContain(`/storefront/collections/product-search?name=${encodeURIComponent('ایرانشهر')}&q=${encodeURIComponent('گردن')}`));
    const full = await within(panel).findByRole('checkbox', { name: /گردنبند 8/ }) as HTMLInputElement;
    expect(full.disabled).toBe(true);
    expect(within(panel).getByText(/۲۰ کالکشن دارد و کالکشن تازه نمی‌پذیرد/)).toBeTruthy();
    fireEvent.click(within(panel).getByRole('checkbox', { name: /گردنبند 7/ }));
    fireEvent.click(within(panel).getByRole('button', { name: 'افزودن ۱ محصول به کالکشن' }));
    await waitFor(() => expect(posts()).toEqual([['/media/collections/members', { name: 'ایرانشهر', add: [7], remove: [] }]]));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('۱ محصول به کالکشن «ایرانشهر» افزوده شد'));
  });

  it('starts a collection by its name, and first points out a name that looks like one in use', async () => {
    permissions.current = ['site_content.view', 'products.edit'];
    open();
    const form = await screen.findByRole('form', { name: 'کالکشن تازه' });
    await screen.findByRole('list', { name: 'کالکشن‌ها' });
    const name = within(form).getByLabelText('کالکشن تازه');
    fireEvent.change(name, { target: { value: 'ايران شهر' } });
    fireEvent.submit(form);
    expect((await within(form).findByRole('alert')).textContent).toContain('شبیه کالکشن موجود «ایرانشهر»');
    expect(screen.queryByRole('region', { name: /^کالکشن تازه/ })).toBeNull();
    // pressed again with the same name: a separate collection is wanted
    fireEvent.submit(form);
    expect(await screen.findByRole('region', { name: 'کالکشن تازه ايران شهر' })).toBeTruthy();
    fireEvent.change(name, { target: { value: 'لاجورد، فیروزه' } });
    fireEvent.submit(form);
    expect((await within(form).findByRole('alert')).textContent).toContain('«،»');
    fireEvent.change(name, { target: { value: '  لاجورد  ' } });
    fireEvent.submit(form);
    const fresh = await screen.findByRole('region', { name: 'کالکشن تازه لاجورد' });
    // its search is open at once, for its first products
    expect(within(fresh).getByLabelText(/جست‌وجوی محصول با کد یا نام/)).toBeTruthy();
  });
});

describe('the hints under a collections field', () => {
  const inUse = ['ایرانشهر', 'فیروزه', 'لوتوس'];

  it('offers the names in use that hold the words typed last, and puts one in', () => {
    expect(typedCollections(' لوتوس ،، بهار\n')).toEqual(['لوتوس', 'بهار']);
    expect(collectionHints('', inUse)).toEqual([]);
    expect(collectionHints('ايران', inUse)).toEqual(['ایرانشهر']);
    // Arabic letters find the Persian name, and a name already in the field is not offered again
    expect(collectionHints('لوتوس، فير', inUse)).toEqual(['فیروزه']);
    expect(collectionHints('فیروزه، فیرو', inUse)).toEqual([]);
    expect(withHint('لوتوس، فير', 'فیروزه')).toBe('لوتوس، فیروزه، ');
  });

  it('points out a name that looks like one in use, and swaps it for the name in use', () => {
    expect(lookalikeCollection('ايرانشهر', inUse)).toBe('ایرانشهر');
    expect(lookalikeCollection('ایران شهر', inUse)).toBe('ایرانشهر');
    expect(lookalikeCollection('ایرانشهر', inUse)).toBeNull();
    expect(lookalikeCollection('بهار', inUse)).toBeNull();
    expect(withNamesInUse('ايرانشهر، بهار', inUse)).toBe('ایرانشهر، بهار');
  });

  it('shows the names and the warning under the field', async () => {
    fetchJson.mockImplementation(async (url: string) => {
      if (url === '/media/collections/names') return { data: inUse };
      throw new Error(`unexpected call ${url}`);
    });
    function Field() {
      const [value, setValue] = useState('ايرانشهر، لو');
      return <><input aria-label="کالکشن‌ها" value={value} onChange={e => setValue(e.target.value)} /><CollectionNameHints value={value} onChange={setValue} /></>;
    }
    render(<Field />);
    expect((await screen.findByRole('status')).textContent).toContain('«ايرانشهر» شبیه کالکشن موجود «ایرانشهر» است');
    fireEvent.click(within(screen.getByLabelText('کالکشن‌های موجود')).getByRole('button', { name: 'لوتوس' }));
    expect((screen.getByLabelText('کالکشن‌ها') as HTMLInputElement).value).toBe('ايرانشهر، لوتوس، ');
    fireEvent.click(screen.getByRole('button', { name: 'نام‌های موجود را بگذار' }));
    expect((screen.getByLabelText('کالکشن‌ها') as HTMLInputElement).value).toBe('ایرانشهر، لوتوس');
    expect(screen.queryByRole('status')).toBeNull();
  });
});
