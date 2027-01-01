import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { renderWithQuery } from './helpers/queryWrapper';

const sent: Array<{ url: string; body: Record<string, unknown> }> = [];
const answers = new Map<string, unknown>();
vi.mock('../../api', () => ({
  fetchJson: async (url: string, options?: { method?: string; body?: string }) => {
    if (options?.method) { sent.push({ url, body: JSON.parse(options.body ?? '{}') as Record<string, unknown> }); return {}; }
    const answer = [...answers].find(([start]) => url.startsWith(start))?.[1];
    if (answer instanceof Error) throw answer;
    return answer ?? {};
  },
}));
const toasts: string[] = [];
vi.mock('react-hot-toast', () => {
  const t = Object.assign((text: string) => toasts.push(text), { success: (text: string) => toasts.push(text), error: (text: string) => toasts.push(text) });
  return { toast: t, default: t };
});
const held = { current: [] as string[] };
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: (key: string) => held.current.includes(key), useViewerIdentity: () => ({ id: 3, isAdmin: false }) }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'TOMAN', useRialDisplay: () => rialDisplayOf('TOMAN') };
});

import { CommissionTermsModal } from '../../components/salesCommission/CommissionTermsModal';
import { PayrollDraftEditModal } from '../../components/piecework/PayrollDraftEditModal';
import { PayrollStatutoryRatesTab } from '../../components/settings/PayrollStatutoryRatesTab';
import MyCommissionPage from '../../pages/MyCommissionPage';
import MyPayslipsPage from '../../pages/MyPayslipsPage';
import SalesCommissionPage from '../../pages/SalesCommissionPage';
import type { CommissionMonth, SellerMonthDetail, SellerMonthFigures } from '../../lib/salesCommission/commissionReport';
import type { PieceworkPayroll } from '../../types';

/** v12 evaluation: «پورسانت فروش» on screen; the figures themselves are the server's (regression sales_commission) */
afterEach(() => { cleanup(); sent.length = 0; toasts.length = 0; answers.clear(); held.current = []; });

const figures = (over: Partial<SellerMonthFigures> = {}): SellerMonthFigures => ({
  personnelId: 7, fullName: 'فروشنده نمونه', sales: '2000000000', percent: '3', target: '2000000000', targetBonus: '20000000', targetReached: true,
  base: '1600000000', commission: '48000000', bonus: '20000000', total: '68000000', left: '68000000', ...over,
});
const month = (over: Partial<CommissionMonth> = {}): CommissionMonth => ({ year: 1405, month: 7, countedTo: '2026-10-22', monthOver: true, sellers: [figures()], unplaced: [], unplacedCount: 0, ...over });
const detail = (over: Partial<SellerMonthDetail> = {}): SellerMonthDetail => ({
  year: 1405, month: 7, countedTo: '2026-10-22', monthOver: true, seller: figures(), payslips: [], terms: [], invoicesWithoutRate: [],
  invoices: [{ invoiceId: 1, refNumber: 'INV-1', customer: 'خریدار', date: '2026-09-25', sales: '800000000', returned: true, base: '400000000', commission: '12000000' }], ...over,
});
const draft: PieceworkPayroll = {
  id: 1, payrollNumber: 'PAY-1', personnelId: 7, personnelName: 'فروشنده نمونه', startDate: '2026-09-23', endDate: '2026-10-22', title: 'فیش',
  totalPieceworkAmount: 0, totalFixedAmount: 50_000_000, totalBonuses: 0, totalDeductions: 0, netPayable: 50_000_000, paidAmount: 0, status: 'draft', version: 2,
};
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('the page of every seller', () => {
  it('shows each seller, and money that sits on no invoice; the numbers are offered only to their permission', async () => {
    answers.set('/sales-commission?', month({ unplaced: [{ kind: 'cheque', id: 4, number: '123', date: '2026-10-10', party: 'مشتری', amount: '700', left: '400', currency: 'IRR' }], unplacedCount: 140 }));
    renderWithQuery(<MemoryRouter><SalesCommissionPage /></MemoryRouter>);
    const row = (await screen.findByText('فروشنده نمونه')).closest('tr') as HTMLElement;
    expect(within(row).getAllByText('۶٬۸۰۰٬۰۰۰').length).toBe(2);
    expect(within(row).getByText('۳ درصد')).toBeTruthy();
    expect(screen.getByText('دریافت‌هایی که روی فاکتور ننشسته (۱۴۰)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /هدف و درصد/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'فروشندهٔ تازه' })).toBeNull();
    answers.set('/sales-commission/sellers/7?', detail());
    fireEvent.click(button('فاکتورهای فروشنده نمونه'));
    expect(await screen.findByText('برگشت دارد')).toBeTruthy();
  });

  it('a failed read is said, and is not «nobody sold»', async () => {
    answers.set('/sales-commission?', new Error('no answer'));
    renderWithQuery(<MemoryRouter><SalesCommissionPage /></MemoryRouter>);
    expect(await screen.findByText('پورسانت این ماه خوانده نشد')).toBeTruthy();
  });
});

describe('the seller\'s own page', () => {
  it('is offered on «فیش‌های حقوقی من» only to a seller', async () => {
    answers.set('/piecework/payrolls/mine', []);
    answers.set('/sales-commission/mine', detail({ seller: null, invoices: [] }));
    renderWithQuery(<MemoryRouter><MyPayslipsPage /></MemoryRouter>);
    await screen.findByText('هنوز فیش حقوقی برای شما صادر نشده است.');
    expect(screen.queryByRole('link', { name: 'پورسانت فروش من' })).toBeNull();
    cleanup();
    answers.set('/sales-commission/mine', detail());
    renderWithQuery(<MemoryRouter><MyPayslipsPage /></MemoryRouter>);
    expect((await screen.findByRole<HTMLAnchorElement>('link', { name: 'پورسانت فروش من' })).getAttribute('href')).toBe('/my-commission');
  });

  it('says what is taken back next time, and the changed payslip with its reason', async () => {
    answers.set('/sales-commission/mine', detail({ seller: figures({ left: '-3000000' }), payslips: [{ id: 3, payrollNumber: 'PAY-9', status: 'paid', endDate: '2026-10-22', calculated: '10', paid: '20', reason: 'توافق' }] }));
    renderWithQuery(<MyCommissionPage />);
    expect(await screen.findByText(/۳۰۰٬۰۰۰ تومان بیش از پورسانت در فیش‌ها آمده است/)).toBeTruthy();
    expect(screen.getByText(/دلیل تغییر: توافق/)).toBeTruthy();
  });
});

describe('the numbers of a seller', () => {
  const url = '/sales-commission/sellers/7/terms';
  it('adds a change from a day beside the old row and sends the version it read', async () => {
    answers.set(url, { personnelId: 7, fullName: 'فروشنده نمونه', version: '4.1', terms: [{ effectiveFrom: '2026-09-23', percent: '3', monthlyTarget: '100', targetBonus: '5' }] });
    const onClose = vi.fn();
    renderWithQuery(<CommissionTermsModal personnelId={7} fullName="فروشنده نمونه" onClose={onClose} />);
    await screen.findByLabelText('درصد پورسانت');
    expect(button('ذخیره').disabled).toBe(true);
    fireEvent.click(button('افزودن درصد و هدف از تاریخ'));
    expect(screen.getByText('تاریخ شروع هر ردیف را وارد کنید.')).toBeTruthy();
    expect(button('ذخیره').disabled).toBe(true);
    fireEvent.click(screen.getAllByText('حذف ردیف')[1]);
    fireEvent.change(screen.getByLabelText('درصد پورسانت'), { target: { value: '۲٫۵' } });
    fireEvent.click(button('ذخیره'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sent).toEqual([{ url, body: { version: '4.1', terms: [{ effectiveFrom: '2026-09-23', percent: '2.5', monthlyTarget: '100', targetBonus: '5' }] } }]);
  });
});

describe('«پورسانت فروش» of a draft payslip', () => {
  const open = (payroll: PieceworkPayroll) => renderWithQuery(<PayrollDraftEditModal payroll={payroll} onClose={vi.fn()} onSaved={vi.fn()} />);
  const box = () => screen.findByLabelText<HTMLInputElement>('پورسانت فروش (ریال)');
  const save = () => button('ذخیره فیش پیش‌نویس');

  it('starts with the calculated amount; another one needs a reason', async () => {
    answers.set('/piecework/commission-preview', { calculated: '30', ofPeriod: '40', earlier: '-10', carried: '0' });
    open(draft);
    expect((await box()).value.replace(/[^۰-۹0-9]/g, '')).toMatch(/^(30|۳۰)$/);
    fireEvent.change(await box(), { target: { value: '35' } });
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('دلیل تغییر پورسانت'), { target: { value: 'توافق' } });
    fireEvent.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect([sent[0].body.salesCommission, sent[0].body.salesCommissionReason]).toEqual(['35', 'توافق']);
  });

  it('an amount changed before is kept, and «مبلغ محاسبه‌شده» asks for the calculation again', async () => {
    answers.set('/piecework/commission-preview', { calculated: '30', ofPeriod: '30', earlier: '0', carried: '0' });
    open({ ...draft, salesCommission: '35.0000', salesCommissionCalculated: '30.0000', salesCommissionReason: 'توافق' });
    await box();
    expect(screen.getByLabelText<HTMLInputElement>('دلیل تغییر پورسانت').value).toBe('توافق');
    fireEvent.click(button(/مبلغ محاسبه‌شده/));
    fireEvent.click(save());
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.salesCommission).toBeNull();
  });

  it('is not there for someone without a percent, and a failed calculation stops the save', async () => {
    answers.set('/piecework/commission-preview', { calculated: null, ofPeriod: '0', earlier: '0', carried: '0' });
    open(draft);
    await waitFor(() => expect(save().disabled).toBe(false));
    expect(screen.queryByLabelText('پورسانت فروش (ریال)')).toBeNull();
    cleanup();
    answers.set('/piecework/commission-preview', new Error('no answer'));
    open(draft);
    expect(await screen.findByText(/پورسانت فروش این فیش حساب نشد/)).toBeTruthy();
    expect(save().disabled).toBe(true);
  });
});

it('the year\'s rates hold whether the commission counts for insurance and tax', async () => {
  answers.set('/piecework/statutory-rates', []);
  renderWithQuery(<PayrollStatutoryRatesTab />);
  const insured = await screen.findByLabelText<HTMLInputElement>('پورسانت فروش در دستمزد مشمول بیمه حساب شود');
  expect(insured.checked).toBe(true);
  await waitFor(() => expect(insured.closest('fieldset')?.disabled).toBe(false));
  fireEvent.click(insured);
  fireEvent.change(screen.getByLabelText('نرخ پله ۱'), { target: { value: '10' } });
  fireEvent.click(button(/ذخیره نرخ‌های سال/));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect([sent[0].body.commissionInsured, sent[0].body.commissionTaxed]).toEqual([false, true]);
});
