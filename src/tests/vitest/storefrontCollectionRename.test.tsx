import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import type { CollectionRenamePlan, CollectionRenameResult, CollectionTextList, CollectionTextRow } from '../../lib/storefront/storefrontCollectionContracts';

/**
 * Collections in bulk, piece 12-2 (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12.3): a collection is renamed, or merged
 * into one in use, only after the screen has shown what will change and which pages the owner changes by hand; the
 * confirm button follows the name that was checked, and a name changed after the check needs a new check. A merge that
 * widens a sale, a «صفحهٔ ویژه» or a buyer group says so and needs the shop's own key. The message and the pages left by
 * hand stay on the page after the list is read again without the old name.
 */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...(args as [])), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), loading: vi.fn(), dismiss: vi.fn() });
  return { toast: t, default: t };
});
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useHasPermission: (key: string) => ['site_content.view', 'site_content.manage', 'products.edit'].includes(key) };
});

const StorefrontCollectionsPage = (await import('../../pages/StorefrontCollectionsPage')).default;

const row = (name: string): CollectionTextRow => ({
  name, intro: '', imageAssetId: null, imageAlt: '', morePageId: null, count: 1, total: 3, imageTitle: '', imageUsable: false, morePageTitle: '',
  headerStyle: 'large', mobileImageAssetId: null, gridImageAssetId: null, gridImageAlt: '', gridCaption: '', partsPageId: null, mobileImageTitle: '', mobileImageUsable: false, gridImageTitle: '', gridImageUsable: false, morePageLive: false, showOnSite: true, sortOrder: 0, version: 0,
});
const shopKey = { missing: false };
const address = { kept: true };
const places = { fromHidden: false, toHidden: false };
const held = { rename: null as Promise<void> | null };
const PLAN = (to: string, merging: boolean): CollectionRenamePlan => ({
  from: 'لوتوس', to, merging, products: 3, sales: [{ id: 1, title: 'حراج بهار' }], campaigns: [], groups: [{ id: 2, title: 'عمده' }],
  menus: ['footer'], words: merging ? 'keep-both' : 'move', pages: [{ id: 9, title: 'صفحهٔ لوتوس', kind: 'custom' }],
  shopKeyNeeded: merging, shopKeyMissing: merging && shopKey.missing, redirects: address.kept, ...places,
});
type Init = { method?: string; body?: string } | undefined;
const posts = () => (fetchJson.mock.calls as Array<[string, Init]>).filter(([, init]) => init?.method === 'POST').map(([url, init]) => [url, JSON.parse(String(init?.body))]);

async function open(startRename = true) {
  let renamed = false;
  fetchJson.mockImplementation(async (url: string, init?: Init) => {
    if (url === '/storefront/collections' && !init) {
      const list: CollectionTextList = { data: renamed ? [row('نیلوفر'), row('فیروزه')] : [row('لوتوس'), row('فیروزه')], pages: [] };
      return list;
    }
    if (url.startsWith('/storefront/collections/rename-plan?')) {
      const to = new URLSearchParams(url.split('?')[1]).get('to') ?? '';
      return { data: PLAN(to, to === 'فیروزه') };
    }
    if (url === '/storefront/collections/rename' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { from: string; to: string };
      if (held.rename) await held.rename;
      renamed = true;
      const result: CollectionRenameResult = {
        from: body.from, to: body.to, merged: body.to === 'فیروزه', products: 3, sales: 1, campaigns: 0, groups: 1, menus: ['footer'],
        wordsMoved: body.to !== 'فیروزه', wordsKeptApart: body.to === 'فیروزه', redirected: true, pages: PLAN(body.to, false).pages,
      };
      return { success: true, data: result };
    }
    throw new Error(`unexpected call ${init?.method ?? 'GET'} ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><StorefrontCollectionsPage /></QueryClientProvider>);
  const list = await screen.findByRole('list', { name: 'کالکشن‌ها' });
  const item = within(list).getAllByRole('listitem').find(li => within(li).queryByText('لوتوس')) as HTMLElement;
  fireEvent.click(within(item).getByRole('button', { expanded: false }));
  if (startRename) fireEvent.click(within(item).getByRole('button', { name: 'تغییر نام یا یکی کردن با کالکشن دیگر' }));
  return item;
}
const type = (value: string) => fireEvent.change(screen.getByRole('combobox', { name: /نام تازهٔ/ }), { target: { value } });

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  shopKey.missing = false;
  address.kept = true;
  places.fromHidden = false;
  places.toHidden = false;
  held.rename = null;
  vi.mocked(toast.success).mockClear();
});

describe('renaming a collection on the collections screen of the site', () => {
  it('shows what will change and the pages left by hand before anything is sent, then renames', async () => {
    await open();
    type('نیلوفر');
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیش از تغییر' }));
    const confirm = await screen.findByRole('button', { name: 'تغییر نام به «نیلوفر»' });
    expect(posts()).toEqual([]);
    expect(screen.getByText('۳ محصول نام «نیلوفر» را می‌گیرند.')).toBeTruthy();
    expect(screen.getByText('حراج: «حراج بهار»')).toBeTruthy();
    expect(screen.getByText('گروه خریداران: «عمده»')).toBeTruthy();
    expect(screen.getByText('متن و تصویر کالکشن، و «نمایش در سایت» و «ترتیب نمایش» آن، با نام تازه می‌ماند.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('«صفحهٔ لوتوس»');

    fireEvent.click(confirm);
    // the list is read again without «لوتوس»: the message and the pages left by hand stay on the page
    const list = await screen.findByRole('list', { name: 'کالکشن‌ها' });
    await waitFor(() => expect(within(list).queryByText('لوتوس')).toBeNull());
    const done = screen.getByRole('region', { name: 'تغییر نام کالکشن' });
    expect(within(done).getByText('نام کالکشن «لوتوس» به «نیلوفر» تغییر کرد (۳ محصول).')).toBeTruthy();
    expect(within(done).getByRole('status').textContent).toContain('«صفحهٔ لوتوس»');
    expect(posts()).toEqual([['/storefront/collections/rename', { from: 'لوتوس', to: 'نیلوفر' }]]);
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it('says a name in use is a merge, and asks for a new check once the name changes', async () => {
    await open();
    type('فیروزه');
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیش از تغییر' }));
    expect(await screen.findByRole('button', { name: 'یکی کردن با «فیروزه»' })).toBeTruthy();
    expect(screen.getByText('کالکشن «فیروزه» از پیش هست: دو کالکشن یکی می‌شوند.')).toBeTruthy();
    expect(screen.getByText('پس از این کار، حراج‌ها، صفحه‌های ویژه و گروه‌های خریدارانی که نام «لوتوس» یا «فیروزه» را دارند همهٔ محصولات «فیروزه» را در بر می‌گیرند.')).toBeTruthy();

    type('فیروزه ۲');
    expect(screen.queryByRole('button', { name: /یکی کردن با/ })).toBeNull();
    expect(posts()).toEqual([]);
  });

  it('points out a name that only looks like one in use', async () => {
    await open();
    type('فيروزه');
    expect(screen.getByText('«فيروزه» شبیه کالکشن موجود «فیروزه» است ولی یکی نیست؛ برای یکی کردن، همان «فیروزه» را بنویسید.')).toBeTruthy();
  });

  it('holds back a merge that widens a sale or a group from a colleague without the shop key', async () => {
    shopKey.missing = true;
    await open();
    type('فیروزه');
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیش از تغییر' }));
    const confirm = await screen.findByRole('button', { name: 'یکی کردن با «فیروزه»' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('مدیریت فروشگاه سایت');
  });

  it('says where the collection stands on the site after a rename or a merge (piece 12-3)', async () => {
    places.fromHidden = true;
    await open();
    type('نیلوفر');
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیش از تغییر' }));
    expect(await screen.findByText('کالکشن «لوتوس» از سایت پنهان است و با نام تازه هم پنهان می‌ماند.')).toBeTruthy();
    places.fromHidden = false;
    places.toHidden = true;
    type('فیروزه');
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیش از تغییر' }));
    expect(await screen.findByText('کالکشن «فیروزه» از سایت پنهان است: پس از یکی شدن، نام این ۳ محصول هم روی سایت نمی‌آید.')).toBeTruthy();
    expect(screen.getByText('«نمایش در سایت» و «ترتیب نمایش» همان کالکشن «فیروزه» می‌ماند.')).toBeTruthy();
  });

  it('does not promise the old address when the plan says it cannot be kept', async () => {
    address.kept = false;
    await open();
    type('نیلوفر');
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیش از تغییر' }));
    expect(await screen.findByText('نشانی قدیمی این کالکشن را نمی‌توان به نشانی تازه برگرداند.')).toBeTruthy();
  });

  it('asks for the words not saved to be saved or dropped before a rename, which would lose them', async () => {
    const item = await open(false);
    fireEvent.change(item.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'متن تازه' } });
    expect(await within(item).findByText('برای تغییر نام، نخست متن این کالکشن را ذخیره کنید (یا صفحه را دوباره باز کنید تا تغییرهای ذخیره‌نشده کنار بروند).')).toBeTruthy();
    expect(within(item).queryByRole('button', { name: 'تغییر نام یا یکی کردن با کالکشن دیگر' })).toBeNull();
  });

  it('drops a plan checked before the words changed, and asks for it again', async () => {
    const item = await open();
    type('نیلوفر');
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیش از تغییر' }));
    await screen.findByRole('button', { name: 'تغییر نام به «نیلوفر»' });
    const words = item.querySelector('textarea') as HTMLTextAreaElement;
    fireEvent.change(words, { target: { value: 'متن تازه' } });
    await within(item).findByText(/برای تغییر نام، نخست متن این کالکشن را ذخیره کنید/);
    fireEvent.change(words, { target: { value: '' } });
    await waitFor(() => expect(within(item).queryByText(/برای تغییر نام، نخست متن/)).toBeNull());
    expect(screen.queryByRole('button', { name: 'تغییر نام به «نیلوفر»' })).toBeNull();
    expect(screen.getByRole('button', { name: 'بررسی پیش از تغییر' })).toBeTruthy();
  });

  it('ends a rename on its way even when the words change meanwhile', async () => {
    let release = () => {};
    held.rename = new Promise<void>((resolve) => { release = resolve; });
    const item = await open();
    type('نیلوفر');
    fireEvent.click(screen.getByRole('button', { name: 'بررسی پیش از تغییر' }));
    fireEvent.click(await screen.findByRole('button', { name: 'تغییر نام به «نیلوفر»' }));
    expect(await within(item).findByText('در حال تغییر نام…')).toBeTruthy();
    fireEvent.change(item.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'متن تازه' } });
    release();
    const done = await screen.findByRole('region', { name: 'تغییر نام کالکشن' });
    expect(within(done).getByText('نام کالکشن «لوتوس» به «نیلوفر» تغییر کرد (۳ محصول).')).toBeTruthy();
    expect(toast.success).toHaveBeenCalledTimes(1);
  });
});
