import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { NoticeDetail, NoticeList, NoticeListRow } from '../../lib/storefront/storefrontNoticeContracts';
import { emptyNotice, noticeName, type NoticeValues } from '../../lib/storefront/storefrontNoticeRules';

/**
 * v12 phase 10g (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): «اعلان‌های سایت» in the ERP: the list with
 * where each notice stands today, a new «نوار اعلان» or «پاپ‌آپ», the editor (the rules run before a save; a save
 * under the version the screen read), the switch that turns a saved notice on, the removal, and the screen for a
 * holder of the view key alone. Before this phase the ERP had no such screen.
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

const StorefrontNoticesPage = (await import('../../pages/StorefrontNoticesPage')).default;

const BAR: NoticeValues = { ...emptyNotice('bar'), text: 'ارسال رایگان تا پایان هفته' };
const POPUP: NoticeValues = { ...emptyNotice('popup'), title: 'خوش آمدید', text: 'ده درصد تخفیف خرید نخست' };
const rowOf = (id: number, notice: NoticeValues, over: Partial<NoticeListRow> = {}): NoticeListRow => ({
  id, kind: notice.kind, name: noticeName(notice), enabled: false, startsOn: notice.startsOn, endsOn: notice.endsOn, state: 'off', updatedAt: '2026-11-29T08:00:00.000Z', updatedBy: 'owner', version: 4, ...over,
});
const detailOf = (notice: NoticeValues = BAR, over: Partial<NoticeDetail> = {}): NoticeDetail => ({ ...rowOf(3, notice), notice, imageTitle: '', imageUsable: false, codeLive: false, ...over });
const LIST: NoticeList = {
  data: [
    rowOf(5, { ...BAR, text: 'نوار یلدا', startsOn: '2026-12-20', endsOn: '2026-12-22' }, { enabled: true, state: 'waiting' }), rowOf(3, BAR, { enabled: true, state: 'live' }),
    rowOf(4, POPUP), rowOf(2, { ...BAR, text: 'نوار پیشین' }, { enabled: true, state: 'behind' }), rowOf(1, { ...BAR, text: 'نوار پارسال', endsOn: '2025-12-22' }, { enabled: true, state: 'ended' }),
  ],
  max: 30, today: '2026-11-29',
};
const LINK_OPTIONS = { data: { categories: [], collections: [], campaigns: [], pages: [], news: [], products: [] } };

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  permissions.current = [];
});

type Call = [string, { method?: string; body?: string } | undefined];
const sent = (method: string) => (fetchJson.mock.calls as Call[]).filter(([, init]) => init?.method === method).map(([url, init]) => ({ url, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null }));

function open(at: string, detail: NoticeDetail = detailOf(), list: NoticeList = LIST) {
  let current = detail;
  fetchJson.mockImplementation(async (url: string, init?: { method?: string; body?: string }) => {
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    if (url === '/storefront/notices' && !init?.method) return list;
    if (url === '/storefront/notices' && init?.method === 'POST') return { data: detailOf(emptyNotice(body.kind === 'popup' ? 'popup' : 'bar'), { id: 9, version: 1 }) };
    if (url === `/storefront/notices/${detail.id}` && !init?.method) return { data: current };
    if (url === `/storefront/notices/${detail.id}` && init?.method === 'PUT') {
      const { version, ...notice } = body as unknown as NoticeValues & { version: number };
      current = { ...current, notice, name: noticeName(notice), version: version + 1 };
      return { data: current };
    }
    if (url === `/storefront/notices/${detail.id}/enabled` && init?.method === 'PUT') {
      current = { ...current, enabled: body.enabled === true, state: body.enabled === true ? 'live' : 'off', version: Number(body.version) + 1 };
      return { data: current };
    }
    if (url.startsWith(`/storefront/notices/${detail.id}?version=`) && init?.method === 'DELETE') return { success: true };
    if (url === '/storefront/menus/link-options') return LINK_OPTIONS;
    throw new Error(`unexpected call ${init?.method ?? 'GET'} ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[at]}><StorefrontNoticesPage /></MemoryRouter></QueryClientProvider>);
  return {
    /** a colleague saves the notice elsewhere, and this screen reads it again */
    colleagueSaves: async (text: string) => {
      current = { ...current, notice: { ...current.notice, text }, name: text, version: current.version + 1 };
      await client.invalidateQueries();
    },
  };
}
const field = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const saveButton = () => screen.getByRole('button', { name: 'ذخیرهٔ اعلان' }) as HTMLButtonElement;
const theSwitch = () => screen.getByRole('checkbox', { name: 'این اعلان روشن باشد' }) as HTMLInputElement;

describe('the notices of the site in the ERP', () => {
  it('lists each notice with its kind, its days and where it stands today', async () => {
    permissions.current = ['site_content.manage'];
    open('/site-notices');
    const list = await screen.findByRole('list', { name: 'اعلان‌ها' });
    const lines = within(list).getAllByRole('listitem').map(item => item.textContent ?? '');
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('نوار یلدا');
    expect(lines[0]).toContain('در انتظار روز آغاز');
    expect(lines[0]).toMatch(/نوار اعلان، از .+ تا .+/);
    expect(lines[1]).toContain('روی سایت');
    expect(lines[2]).toContain('پاپ‌آپ، بی تاریخ');
    expect(lines[2]).toContain('خاموش');
    expect(lines[3]).toContain('پشت اعلانی تازه‌تر');
    expect(lines[4]).toContain('پایان‌یافته');
    expect(within(list).getByRole('button', { name: 'ویرایش خوش آمدید' })).toBeTruthy();
  });

  it('makes a new notice of the kind asked for, off, and opens it', async () => {
    permissions.current = ['site_content.manage'];
    open('/site-notices');
    fireEvent.click(await screen.findByRole('button', { name: 'ساختن پاپ‌آپ' }));
    await waitFor(() => expect(sent('POST')).toEqual([{ url: '/storefront/notices', body: { kind: 'popup' } }]));
  });

  it('offers no new notice once there are as many as may be', async () => {
    permissions.current = ['site_content.manage'];
    open('/site-notices', detailOf(), { ...LIST, max: 5 });
    expect(((await screen.findByRole('button', { name: 'ساختن نوار اعلان' })) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/شمار اعلان‌ها به سقف رسیده است/)).toBeTruthy();
  });

  it('saves a bar under the version it read, with nothing of a pop-up in it', async () => {
    permissions.current = ['site_content.manage'];
    open('/site-notices?notice=3');
    const text = await screen.findByLabelText('متن نوار') as HTMLInputElement;
    expect(text.value).toBe(BAR.text);
    expect(text.maxLength).toBe(120);
    // a bar has no title, image, code, place or seconds to set
    for (const name of ['عنوان', 'کد تخفیف', 'کجا نشان داده شود', 'چند ثانیه پس از باز شدن صفحه']) expect(screen.queryByLabelText(name), name).toBeNull();
    expect(saveButton().disabled).toBe(true);
    fireEvent.change(text, { target: { value: 'ارسال رایگان تا یلدا' } });
    fireEvent.change(field('رنگ نوار'), { target: { value: 'cream' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(sent('PUT')).toHaveLength(1));
    expect(sent('PUT')[0]).toEqual({ url: '/storefront/notices/3', body: { ...BAR, text: 'ارسال رایگان تا یلدا', color: 'cream', version: 4 } });
    await waitFor(() => expect(saveButton().disabled).toBe(true));
  });

  it('turns a saved notice on under its version, and not while there are unsaved changes or nothing to read', async () => {
    permissions.current = ['site_content.manage'];
    open('/site-notices?notice=3');
    await screen.findByLabelText('متن نوار');
    expect(theSwitch().checked).toBe(false);
    expect(screen.getByText('تا این کلید خاموش است، سایت این اعلان را نشان نمی‌دهد.')).toBeTruthy();
    fireEvent.change(field('متن نوار'), { target: { value: 'متن دیگر' } });
    expect(theSwitch().disabled).toBe(true);
    expect(screen.getByText('نخست اعلان را ذخیره کنید.')).toBeTruthy();
    fireEvent.change(field('متن نوار'), { target: { value: BAR.text } });
    fireEvent.click(theSwitch());
    await waitFor(() => expect(sent('PUT')).toEqual([{ url: '/storefront/notices/3/enabled', body: { enabled: true, version: 4 } }]));
    await screen.findByText('اکنون روی سایت است.');
    expect(theSwitch().checked).toBe(true);
    cleanup();
    fetchJson.mockReset();
    open('/site-notices?notice=3', detailOf(emptyNotice('bar')));
    await screen.findByLabelText('متن نوار');
    expect(theSwitch().disabled).toBe(true);
    expect(screen.getByText('متن نوار را بنویسید.')).toBeTruthy();
  });

  it('says where a notice that is on stands: waiting, past, behind another, or held back by its code', async () => {
    permissions.current = ['site_content.manage'];
    const cases: Array<[Partial<NoticeDetail>, NoticeValues, RegExp]> = [
      [{ enabled: true, state: 'waiting' }, BAR, /از روز آغازش روی سایت می‌آید/],
      [{ enabled: true, state: 'ended' }, BAR, /روز پایانش گذشته است/],
      [{ enabled: true, state: 'behind' }, BAR, /سایت اکنون نوار اعلان دیگری را نشان می‌دهد/],
      [{ enabled: true, state: 'live', codeLive: false }, { ...POPUP, discountCode: 'YALDA' }, /کد تخفیف آن اکنون قابل استفاده نیست/],
      [{ enabled: true, state: 'live', codeLive: true }, { ...POPUP, discountCode: 'YALDA' }, /^اکنون روی سایت است\.$/],
    ];
    for (const [over, notice, words] of cases) {
      open('/site-notices?notice=3', detailOf(notice, over));
      expect((await screen.findByRole('region', { name: 'اعلان روی سایت' })).textContent, String(words)).toMatch(new RegExp(words.source.replace(/^\^|\$$/g, '')));
      cleanup();
      fetchJson.mockReset();
    }
  });

  it('gives a pop-up a button or a code, never both, and runs the rules before a save', async () => {
    permissions.current = ['site_content.manage'];
    open('/site-notices?notice=3', detailOf({ ...POPUP, link: { kind: 'path', target: '/products', itemId: null, campaignId: null, pageId: null, newsId: null }, linkLabel: 'دیدن محصولات' }));
    expect(((await screen.findByLabelText('عنوان')) as HTMLInputElement).value).toBe('خوش آمدید');
    expect(field('متن دکمه').value).toBe('دیدن محصولات');
    // the seconds are the app's shared number field (Persian digits are read), never a number-type input
    expect(field('چند ثانیه پس از باز شدن صفحه').type).not.toBe('number');
    // a button without words is said before anything is sent
    fireEvent.change(field('متن دکمه'), { target: { value: '' } });
    expect((await screen.findByRole('alert')).textContent).toContain('متن دکمه را بنویسید');
    expect(saveButton().disabled).toBe(true);
    // choosing a code empties the button
    fireEvent.change(field('پاپ‌آپ چه دارد'), { target: { value: 'code' } });
    expect(screen.queryByLabelText('متن دکمه')).toBeNull();
    fireEvent.change(field('کد تخفیف'), { target: { value: 'yalda-10' } });
    expect(field('کد تخفیف').value).toBe('YALDA-10');
    fireEvent.change(field('چند ثانیه پس از باز شدن صفحه'), { target: { value: '3' } });
    // (the field says its own bound too; the notice's rule is what holds the save back)
    expect((await screen.findAllByRole('alert')).map(el => el.textContent ?? '').some(words => words.includes('دست‌کم ۵'))).toBe(true);
    expect(saveButton().disabled).toBe(true);
    fireEvent.change(field('چند ثانیه پس از باز شدن صفحه'), { target: { value: '۱۵' } });
    fireEvent.change(field('کجا نشان داده شود'), { target: { value: 'home' } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(sent('PUT')).toHaveLength(1));
    expect(sent('PUT')[0].body).toEqual({ ...POPUP, link: null, linkLabel: '', discountCode: 'YALDA-10', delaySeconds: 15, scope: 'home', version: 4 });
    // and back: choosing the button empties the code
    fireEvent.change(field('پاپ‌آپ چه دارد'), { target: { value: 'link' } });
    expect(screen.queryByLabelText('کد تخفیف')).toBeNull();
    expect(screen.getByText(/هر بازدیدکننده پاپ‌آپ را هر ۷ روز یک بار می‌بیند/)).toBeTruthy();
  });

  it('keeps unsaved words when a colleague saves meanwhile, and says so', async () => {
    permissions.current = ['site_content.manage'];
    const page = open('/site-notices?notice=3');
    fireEvent.change(await screen.findByLabelText('متن نوار'), { target: { value: 'متن من' } });
    await page.colleagueSaves('متن همکار');
    expect((await screen.findByRole('alert')).textContent).toContain('همکار دیگری این اعلان را در همین فاصله عوض کرده است');
    expect(field('متن نوار').value).toBe('متن من');
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'خواندن نسخهٔ تازه و دور ریختن تغییرهای من' }));
    await waitFor(() => expect(field('متن نوار').value).toBe('متن همکار'));
    expect(sent('PUT')).toHaveLength(0);
  });

  it('asks before a removal and sends it under the version', async () => {
    permissions.current = ['site_content.manage'];
    open('/site-notices?notice=3', detailOf(BAR, { enabled: true, state: 'live' }));
    fireEvent.click(await screen.findByRole('button', { name: 'حذف اعلان' }));
    const asking = screen.getByRole('group', { name: 'تأیید حذف اعلان' });
    expect(asking.textContent).toContain('از روی سایت هم برداشته می‌شود');
    expect(sent('DELETE')).toHaveLength(0);
    fireEvent.click(within(asking).getByRole('button', { name: 'بله، حذف شود' }));
    await waitFor(() => expect(sent('DELETE')).toEqual([{ url: '/storefront/notices/3?version=4', body: null }]));
  });

  it('shows a holder of the view key the notice, with nothing to change it by', async () => {
    permissions.current = ['site_content.view'];
    open('/site-notices?notice=3');
    const text = await screen.findByLabelText('متن نوار') as HTMLInputElement;
    expect(text.closest('fieldset')?.disabled).toBe(true);
    for (const name of ['ذخیرهٔ اعلان', 'حذف اعلان']) expect(screen.queryByRole('button', { name }), name).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'این اعلان روشن باشد' })).toBeNull();
    cleanup();
    fetchJson.mockReset();
    open('/site-notices');
    await screen.findByRole('button', { name: 'دیدن خوش آمدید' });
    expect(screen.queryByRole('button', { name: /ساختن/ })).toBeNull();
    expect(screen.getByText(/شما فقط می‌توانید ببینید/)).toBeTruthy();
  });
});
