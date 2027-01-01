import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: () => true }));

import { FixedAssetsTab } from '../../components/accounting/FixedAssetsTab';
import type { DepreciationOverview, FixedAssetDetail, FixedAssetOpenVoucher, FixedAssetSetup } from '../../lib/accounting/fixedAssets';
import { renderWithQuery } from './helpers/queryWrapper';

// v12 evaluation: the page «دارایی‌های ثابت»: what each window sends, and what it refuses before sending

const MACHINES = 'ماشین‌آلات';
const KILN = 'کورهٔ آزمون';
const PAYMENT = 'خرید دستگاه آزمون';
const REGISTER = 'ثبت دارایی';
const BUYER = 'خریدار آزمون';
const SETUP: FixedAssetSetup = {
  groups: [{ id: 1, name: MACHINES, assetAccountId: 21, assetAccountCode: '2001', assetAccountName: 'حساب ماشین', accumulatedAccountId: 31, accumulatedAccountCode: '2101', accumulatedAccountName: 'انباشته', usefulLifeMonths: 120, minCost: 400_000_000, isActive: true, version: 1, assetCount: 1 }],
  assetAccounts: [{ id: 21, code: '2001', name: 'حساب ماشین' }], accumulatedAccounts: [{ id: 31, code: '2101', name: 'انباشته' }],
  expenseAccount: { id: 70, code: '7015', name: 'هزینه استهلاک' }, openingMonth: '1405/01', today: '2027-01-01',
};
const ASSET: FixedAssetDetail = {
  id: 5, name: KILN, note: '', groupId: 1, groupName: MACHINES, purchaseDate: '2026-10-02', cost: 1_200_000_000, openingAccumulated: 0, usefulLifeMonths: 120, firstMonth: '1405/08', isOld: false,
  accumulated: 20_000_000, bookValue: 1_180_000_000, monthlyAmount: 10_000_000, lastPostedMonth: '1405/09', status: 'active', disposal: null, version: 3,
  vouchers: [{ kind: 'purchase', voucherId: 9, voucherNumber: 12, date: '2026-10-02', amount: 1_200_000_000, description: '' }],
  months: [{ month: '1405/09', amount: 10_000_000, runId: 2, voucherNumber: 15, voucherMonth: '1405/09', voucherStatus: 'draft' }],
};
const FREE: FixedAssetOpenVoucher = { voucherId: 44, voucherNumber: 18, date: '2026-12-11', description: PAYMENT, accountId: 21, accountName: 'حساب ماشین', amount: 650_000_000, remaining: 650_000_000 };
const CHEAP = 30_000_000;
const RECEIPT: FixedAssetOpenVoucher = { ...FREE, voucherId: 50, voucherNumber: 20, description: 'پول فروش', amount: 1_200_000_000, remaining: 1_200_000_000 };
const OVERVIEW: DepreciationOverview = {
  pending: [{ month: '1405/09', amount: 10_000_000, assetCount: 1, otherMonths: ['1405/08'] }], waitingMonths: [], totalRuns: 1,
  runs: [{ id: 2, month: '1405/07', amount: 20_000_000, assetCount: 1, otherMonths: [], isAutomatic: true, voucherId: 7, voucherNumber: 15, voucherStatus: 'draft' }],
};

const sent = () => fetchJson.mock.calls.filter(call => ['POST', 'PUT'].includes(String((call[1] as { method?: string } | undefined)?.method)))
  .map(call => ({ url: String(call[0]), body: JSON.parse(String((call[1] as { body: string }).body)) as Record<string, unknown> }));
const open = () => renderWithQuery(<MemoryRouter><FixedAssetsTab /></MemoryRouter>);
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  fetchJson.mockImplementation(async (url: string, options?: { method?: string }) => {
    if (options?.method) return { data: url.endsWith('/depreciation') ? { vouchers: [{ month: '1405/09', voucherNumber: 30 }] } : { id: 5, voucherNumber: null, result: 20_000_000, months: ['1405/07'] } };
    if (url.includes('/setup')) return { data: SETUP };
    if (url.includes('kind=sale')) return { data: [RECEIPT] };
    if (url.includes('/vouchers')) return { data: [FREE, { ...FREE, voucherId: 45, amount: CHEAP, remaining: CHEAP }] };
    if (url.includes('/depreciation')) return { data: OVERVIEW };
    if (url.endsWith('/5')) return { data: ASSET };
    return { data: { rows: [ASSET], total: 1, page: 1, limit: 25, totals: { cost: 1_200_000_000, accumulated: 20_000_000, bookValue: 1_180_000_000 } } };
  });
});
afterEach(() => { cleanup(); fetchJson.mockReset(); });

describe('the fixed assets page', () => {
  it('registers the asset of a payment that no asset holds yet, from its own notice', async () => {
    open();
    const notice = await screen.findByLabelText('خریدهای بی دارایی');
    await waitFor(() => expect(within(notice).getByRole('button', { name: REGISTER })).toBeTruthy());
    // one below the least cost of the group is no asset by itself: counted with its sum, without a button
    expect(notice.textContent).toMatch(/۱ خرید ارزان‌تر.*۳۰[,٬]۰۰۰[,٬]۰۰۰/);
    fireEvent.click(within(notice).getByRole('button', { name: REGISTER }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: REGISTER }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('نام دارایی');
    type(/نام دارایی/, 'دستگاه پولیش');
    fireEvent.click(within(dialog).getByRole('button', { name: REGISTER }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toEqual({
      url: '/accounting/fixed-assets',
      body: { name: 'دستگاه پولیش', note: '', groupId: 1, purchaseDate: '2026-12-11', usefulLifeMonths: 120, vouchers: [{ voucherId: 44, amount: '650000000' }] },
    });
  });

  it('refuses a part below the least cost of the group, and sends nothing', async () => {
    open();
    fireEvent.click(within(await screen.findByLabelText('خریدهای بی دارایی')).getByRole('button', { name: REGISTER }));
    const dialog = await screen.findByRole('dialog');
    type(/نام دارایی/, 'ارزان');
    type(/چه اندازه از این سند/, '399999999');
    fireEvent.click(within(dialog).getByRole('button', { name: REGISTER }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('هزینهٔ همان ماه');
    expect(sent()).toEqual([]);
  });

  it('makes the vouchers of the missing months, and takes one back with the months after it', async () => {
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'استهلاک ماهانه' }));
    fireEvent.click(await screen.findByRole('button', { name: /ساختن ۱ سند/ }));
    await waitFor(() => expect(sent()).toEqual([{ url: '/accounting/fixed-assets/depreciation', body: {} }]));
    fireEvent.click(screen.getByRole('button', { name: /لغو استهلاک مهر/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText(/ماه‌های بعد/));
    type(/دلیل/, 'اشتباه');
    fireEvent.click(within(dialog).getByRole('button', { name: 'لغو سند' }));
    await waitFor(() => expect(sent()[1]).toEqual({ url: '/accounting/fixed-assets/depreciation/2/void', body: { reason: 'اشتباه', includeLater: true } }));
  });

  it('shows the profit of a sale before it is recorded, and sends the receipt it stands on', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: KILN }));
    fireEvent.click(await screen.findByRole('button', { name: 'فروش یا کنار گذاشتن' }));
    const dialog = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement;
    fireEvent.click(await within(dialog).findByLabelText(/پول فروش/, { selector: 'input[type=checkbox]' }));
    expect(within(dialog).getByText(/سود: ۲۰٬۰۰۰٬۰۰۰|سود: ۲۰,۰۰۰,۰۰۰/)).toBeTruthy();
    type(/خریدار یا توضیح/, BUYER);
    fireEvent.click(within(dialog).getByRole('button', { name: 'ثبت فروش' }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ url: '/accounting/fixed-assets/5/dispose', body: { kind: 'sale', reason: BUYER, version: 3, vouchers: [{ voucherId: 50, amount: '1200000000' }] } });
  });
});
