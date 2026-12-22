import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';

/**
 * v12 (full review fixes, package 2): the salary section of the personnel form. A raise is a new row with its start day, a
 * stored salary changes only through «اصلاح», and a user the server hides the salary from sends neither it nor the flags.
 */
type FetchOpts = { method?: string; body?: string };
const fetchJson = vi.fn<(url: string, opts?: FetchOpts) => Promise<unknown>>();
vi.mock('../../api', () => ({ fetchJson: (url: string, opts?: FetchOpts) => fetchJson(url, opts) }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: toastError }, toast: { success: vi.fn(), error: toastError } }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 1 } }), useHasPermission: () => true, useHasAnyPermission: () => true }));
vi.mock('../../components/common/JalaliDateInput', () => ({
  JalaliDateInput: ({ id, value, onChange }: { id?: string; value: string; onChange: (iso: string) => void }) => (
    <input id={id} value={value} onChange={e => onChange(e.target.value)} />
  ),
}));

import { PersonnelPage } from '../../pages/PersonnelPage';

const ADD = 'تغییر حقوق از تاریخ';
const FROM = 'تاریخ شروع این حقوق';
const AMOUNT = 'مبلغ حقوق ماهانه (ریال)';
const TYPE = 'مدل حقوق';

const PERSON = {
  id: 7, version: 3, firstName: 'نرگس', lastName: 'زرگر', fullName: 'نرگس زرگر', personnelCode: 'P-7', employmentStatus: 'فعال', userId: null,
  isInsuranceCovered: 1, isTaxCovered: 1, isEidiCovered: 0, salaryType: 'monthly_fixed', monthlySalary: '300000000.0000', salaryTerms: [] as unknown[],
};

let detail: Record<string, unknown>;
let sent: Array<{ url: string; method: string; body: Record<string, unknown> }>;
let saveAnswer: unknown;

beforeEach(() => {
  detail = { ...PERSON };
  sent = [];
  saveAnswer = { status: 'ok', payslipSalaryDifferences: [] };
  fetchJson.mockImplementation(async (url, opts) => {
    if (opts?.method === 'PUT' || opts?.method === 'POST') {
      sent.push({ url, method: opts.method, body: JSON.parse(opts.body ?? '{}') as Record<string, unknown> });
      return saveAnswer;
    }
    if (url === '/personnel/7') return detail;
    if (url.startsWith('/personnel?')) return { data: [detail], total: 1, page: 1, limit: 15, stats: { total: 1, active: 1, terminated: 0, onLeave: 0, usersCount: 0 } };
    return [];
  });
});
afterEach(() => { cleanup(); fetchJson.mockReset(); toastError.mockReset(); });

async function openEdit(): Promise<HTMLElement> {
  renderWithQuery(<PersonnelPage />);
  fireEvent.click(await screen.findByTitle('عملیات بیشتر'));
  fireEvent.click(within(screen.getByRole('menu')).getByText('ویرایش مشخصات'));
  return screen.findByRole('dialog');
}
const submit = (dialog: HTMLElement) => fireEvent.submit(dialog.querySelector('form') as HTMLFormElement);

describe('salary section of the personnel form', () => {
  it('shows a stored salary as text and saves a raise as a second salary with its day', async () => {
    const dialog = await openEdit();
    expect(within(dialog).getByText('از آغاز همکاری')).toBeTruthy();
    expect(within(dialog).queryByLabelText(AMOUNT)).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: ADD }));
    fireEvent.change(within(dialog).getByLabelText(AMOUNT), { target: { value: '420000000' } });
    submit(dialog);
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
    expect(String(toastError.mock.calls[0][0])).toContain('تاریخ شروع');
    expect(sent).toHaveLength(0);

    fireEvent.change(within(dialog).getByLabelText(FROM), { target: { value: '2026-06-22' } });
    submit(dialog);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].method).toBe('PUT');
    expect(sent[0].body.salaryTerms).toEqual([
      { effectiveFrom: '', salaryType: 'monthly_fixed', monthlySalary: '300000000' },
      { effectiveFrom: '2026-06-22', salaryType: 'monthly_fixed', monthlySalary: '420000000' },
    ]);
    expect(sent[0].body).toMatchObject({ version: 3, isInsuranceCovered: true, isTaxCovered: true, isEidiCovered: false });
    expect(sent[0].body).not.toHaveProperty('monthlySalary');
    expect(sent[0].body).not.toHaveProperty('salaryType');
  });

  it('asks for the amount of a raise and does not send an empty one', async () => {
    const dialog = await openEdit();
    fireEvent.click(within(dialog).getByRole('button', { name: ADD }));
    fireEvent.change(within(dialog).getByLabelText(FROM), { target: { value: '2026-06-22' } });
    submit(dialog);
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(String(toastError.mock.calls[0][0])).toContain('مبلغ حقوق');
    expect(sent).toHaveLength(0);
  });

  it('does not send a stored fixed salary whose amount was emptied, and drops the amount of a piecework one', async () => {
    const dialog = await openEdit();
    fireEvent.click(within(dialog).getByRole('button', { name: 'اصلاح حقوق از آغاز همکاری' }));
    fireEvent.change(within(dialog).getByLabelText(AMOUNT), { target: { value: '' } });
    submit(dialog);
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(String(toastError.mock.calls[0][0])).toContain('مبلغ حقوق');
    expect(sent).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText(AMOUNT), { target: { value: '300000000' } });
    fireEvent.change(within(dialog).getByLabelText(TYPE), { target: { value: 'piecework' } });
    submit(dialog);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.salaryTerms).toEqual([{ effectiveFrom: '', salaryType: 'piecework', monthlySalary: '0' }]);
  });

  it('sends no salary when it was not touched', async () => {
    const dialog = await openEdit();
    submit(dialog);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).not.toHaveProperty('salaryTerms');
    expect(sent[0].body.isInsuranceCovered).toBe(true);
  });

  it('corrects a stored salary through its correct button and removes a dated one', async () => {
    detail = { ...PERSON, monthlySalary: '420000000', salaryTerms: [
      { effectiveFrom: '', salaryType: 'monthly_fixed', monthlySalary: '300000000' },
      { effectiveFrom: '2026-06-22', salaryType: 'monthly_fixed', monthlySalary: '420000000' },
    ] };
    const dialog = await openEdit();
    fireEvent.click(within(dialog).getByRole('button', { name: 'اصلاح حقوق از آغاز همکاری' }));
    fireEvent.change(within(dialog).getByLabelText(AMOUNT), { target: { value: '310000000' } });
    expect(within(dialog).queryByRole('button', { name: 'حذف حقوق از آغاز همکاری' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: /^حذف حقوق از ۱۴۰۵/ }));
    submit(dialog);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.salaryTerms).toEqual([{ effectiveFrom: '', salaryType: 'monthly_fixed', monthlySalary: '310000000' }]);
  });

  it('hides the salary from a user the server does not send it to, and sends neither it nor the coverage flags', async () => {
    detail = Object.fromEntries(Object.entries(PERSON).filter(([key]) => !['salaryType', 'monthlySalary', 'salaryTerms', 'isInsuranceCovered', 'isTaxCovered', 'isEidiCovered'].includes(key)));
    const dialog = await openEdit();
    expect(within(dialog).queryByRole('button', { name: ADD })).toBeNull();
    expect(within(dialog).queryByLabelText('مشمول بیمه')).toBeNull();
    submit(dialog);
    await waitFor(() => expect(sent).toHaveLength(1));
    for (const key of ['salaryTerms', 'salaryType', 'monthlySalary', 'isInsuranceCovered', 'isTaxCovered', 'isEidiCovered']) expect(sent[0].body).not.toHaveProperty(key);
  });

  it('starts with open fields for a person whose salary was never set, and for a new person', async () => {
    detail = { ...PERSON, salaryType: 'none', monthlySalary: '0' };
    const dialog = await openEdit();
    fireEvent.change(within(dialog).getByLabelText(TYPE), { target: { value: 'mixed' } });
    fireEvent.change(within(dialog).getByLabelText(AMOUNT), { target: { value: '200000000' } });
    submit(dialog);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body.salaryTerms).toEqual([{ effectiveFrom: '', salaryType: 'mixed', monthlySalary: '200000000' }]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(screen.getByText('ثبت پرسنل جدید'));
    const create = await screen.findByRole('dialog');
    expect((within(create).getByLabelText(TYPE) as HTMLSelectElement).value).toBe('none');
    fireEvent.change(create.querySelector('input[id$="-first-name"]') ?? within(create).getByLabelText(/^نام/), { target: { value: 'سارا' } });
    submit(create);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toMatchObject({ method: 'POST', body: { salaryTerms: [{ effectiveFrom: '', salaryType: 'none', monthlySalary: '0' }] } });
  });

  it('names the months whose payslips hold another salary after a save', async () => {
    saveAnswer = { status: 'ok', payslipSalaryDifferences: [{ month: '1405/01', payslips: ['PAY-12'], difference: '50000000' }] };
    const LESS = /ماهی کمتر پرداخت شده/;
    const MORE = /ماهی بیشتر حساب شده/;
    const dialog = await openEdit();
    fireEvent.click(within(dialog).getByRole('button', { name: 'اصلاح حقوق از آغاز همکاری' }));
    fireEvent.change(within(dialog).getByLabelText(AMOUNT), { target: { value: '250000000' } });
    submit(dialog);
    const month = await screen.findByText('فروردین ۱۴۰۵');
    expect(month.closest('li')?.textContent).toMatch(/۵۰٬۰۰۰٬۰۰۰ ریال بیشتر \(فیش PAY-۱۲\)/);
    expect([screen.queryByText(LESS) !== null, screen.queryByText(MORE) !== null]).toEqual([false, true]);
    // the question whether the salary of that time is missing comes before the months
    const missing = screen.getByText(/حقوق آن زمان در فهرست حقوق نیست/);
    expect(missing.compareDocumentPosition(month) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'متوجه شدم' }));
    await waitFor(() => expect(screen.queryByText('فروردین ۱۴۰۵')).toBeNull());

    saveAnswer = { status: 'ok', payslipSalaryDifferences: [{ month: '1405/02', payslips: ['PAY-13', 'PAY-14'], difference: '-20000000' }] };
    fireEvent.click(screen.getByTitle('عملیات بیشتر'));
    fireEvent.click(within(screen.getByRole('menu')).getByText('ویرایش مشخصات'));
    submit(await screen.findByRole('dialog'));
    const less = await screen.findByText('اردیبهشت ۱۴۰۵');
    expect(less.closest('li')?.textContent).toMatch(/۲۰٬۰۰۰٬۰۰۰ ریال کمتر \(فیش PAY-۱۳، PAY-۱۴\)/);
    expect([screen.queryByText(LESS) !== null, screen.queryByText(MORE) !== null]).toEqual([true, false]);
  });
});
