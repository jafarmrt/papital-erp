import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';
import type { TreasuryImportResult, TreasuryImportRow } from '../../lib/historyImport/treasuryHistoryImport';
import { emptyTreasuryMapping, type ParsedTreasuryRow } from '../../lib/historyImport/treasurySheet';

// v12, request 13: the treasury import window shows a wages row's two amounts and sends the advance the user ticked

const URL = '/accounting/treasury/history-import';
type Body = { commit: boolean; rows: TreasuryImportRow[] };
/** answers as the server does: a wages row is held until its advance is accepted */
const fetchJson = vi.fn(async (url: string, init?: RequestInit): Promise<unknown> => {
  if (url !== URL) return [];
  const { commit, rows } = JSON.parse(String(init?.body)) as Body;
  const splits: Record<number, TreasuryImportResult['rows'][number]['wages']> = {
    2: { payslips: [{ payrollNumber: 'PAY-7', month: '1405/05', amount: '100' }], advance: '3', notes: [] },
    // request 27: a row its payslip takes in full has no advance
    4: { payslips: [{ payrollNumber: 'PAY-9', month: '1405/04', amount: '70' }], advance: '0', notes: [] },
    3: { payslips: [], advance: '50', notes: ['فیش PAY-8 این همکار هنوز پیش‌نویس است.'] },
  };
  const out = rows.map(r => ({
    rowNo: r.rowNo, sheet: r.sheet, wages: splits[r.rowNo],
    ...((r.advanceAccepted ?? '0') === splits[r.rowNo]?.advance ? { status: 'ok' as const } : { status: 'error' as const, message: 'منتظر تیک' }),
  }));
  const okCount = out.filter(o => o.status === 'ok').length;
  return { committed: commit && okCount === rows.length, rows: out, okCount, errorCount: rows.length - okCount, duplicateCount: 0,
    accounts: [{ bankAccountId: 1, currency: 'IRR', opening: '100', days: [{ date: '2026-08-21', balance: '-53' }], lowest: { date: '2026-08-21', balance: '-53' }, shortfall: { date: '2026-08-21', amount: '53', sheet: rows[0].sheet, rowNo: 3 }, leftOut: 0 }],
  } satisfies TreasuryImportResult;
});
vi.mock('../../api', () => ({ fetchJson: (url: string, init?: RequestInit) => fetchJson(url, init), ApiError: class extends Error {} }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ userPermissions: { isAdmin: true, permissions: [] } }) }));
const wages = (rowNo: number, amount: string): ParsedTreasuryRow => ({
  sheet: 'دریافت و پرداخت', rowNo, shape: 'moves', date: '1405-05-30', typeText: 'پرداخت', bankName: 'بانک الف', partyName: 'همکار یک', amount, invoiceRef: '', costCenter: '', description: 'حقوق مرداد', contraCode: '', rate: '',
});
vi.mock('../../components/historyImport/treasuryImportWorkbook', async () => ({
  ...await vi.importActual<typeof import('../../components/historyImport/treasuryImportWorkbook')>('../../components/historyImport/treasuryImportWorkbook'),
  readTreasuryWorkbook: vi.fn(async () => ({ rows: [wages(2, '103'), wages(3, '50')], sheets: ['دریافت و پرداخت'] })),
  loadSavedMapping: () => ({
    ...emptyTreasuryMapping(),
    banks: { 'بانک الف': { kind: 'bank', bankAccountId: 1 } },
    parties: { 'همکار یک': { kind: 'personnel', personnelId: 7, name: 'همکار یک' } },
  }),
  saveMapping: vi.fn(),
}));

import { readTreasuryWorkbook } from '../../components/historyImport/treasuryImportWorkbook';
import { TreasuryHistoryImportModal } from '../../components/historyImport/TreasuryHistoryImportModal';

afterEach(() => { cleanup(); fetchJson.mockClear(); });
const sent = () => fetchJson.mock.calls.filter(([u]) => u === URL).map(([, init]) => JSON.parse(String(init?.body)) as Body);
const tick = (amount: string) => screen.getByRole('checkbox', { name: new RegExp(`^${amount}.*مساعده ثبت شود`) });

describe('v12 wages rows of the treasury import window', () => {
  it('shows the split, keeps the rows on screen while they are ticked, and posts after a preview with the accepted amounts', async () => {
    renderWithQuery(<TreasuryHistoryImportModal isOpen onClose={() => undefined} lists={{ banks: [{ id: 1, title: 'بانک الف' }] as never, customers: [], personnel: [] }} />);
    fireEvent.change(screen.getByLabelText('پرونده اکسل'), { target: { files: [new File(['x'], 'mordad.xlsx')] } });
    fireEvent.click(await screen.findByText('پیش‌نمایش'));
    await screen.findByText(/پرداخت فیش PAY-۷ \(مرداد ۱۴۰۵\): ۱۰۰/);
    expect(sent()[0].rows.map(r => [r.kind, r.advanceAccepted])).toEqual([['payslip', undefined], ['payslip', undefined]]);
    expect(screen.getByText(/هنوز پیش‌نویس است/)).toBeTruthy();
    expect(screen.queryByText(/ثبت نهایی/)).toBeNull();
    // request 19: the daily balances of the answer, with the first day the money runs out
    expect(screen.getByText(/۵۳ .*کم است، از ردیف ۳ برگهٔ/)).toBeTruthy();
    expect(screen.queryByText(/پس از تیک‌های تازه/)).toBeNull();

    // both rows are ticked on one preview: the first tick does not take the other row's answer off the screen
    fireEvent.click(tick('۳'));
    fireEvent.click(tick('۵۰'));
    expect(screen.getByText(/پس از تیک‌های تازه/)).toBeTruthy();
    expect((tick('۳') as HTMLInputElement).checked && (tick('۵۰') as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText(/ثبت نهایی/)).toBeNull();
    fireEvent.click(screen.getByText('پیش‌نمایش'));
    fireEvent.click(await screen.findByText(/ثبت نهایی/));
    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent()[2]).toMatchObject({ commit: true, rows: [{ rowNo: 2, amount: '103', advanceAccepted: '3' }, { rowNo: 3, amount: '50', advanceAccepted: '50' }] });
    await screen.findByText(/همه ردیف‌های این ماه ثبت شد/);
  });

  it('names the payslip and its month also on a row without an advance, and asks for no tick', async () => {
    vi.mocked(readTreasuryWorkbook).mockResolvedValueOnce({ rows: [wages(4, '70')], sheets: ['دریافت و پرداخت'] } as never);
    renderWithQuery(<TreasuryHistoryImportModal isOpen onClose={() => undefined} lists={{ banks: [{ id: 1, title: 'بانک الف' }] as never, customers: [], personnel: [] }} />);
    fireEvent.change(screen.getByLabelText('پرونده اکسل'), { target: { files: [new File(['x'], 'mordad.xlsx')] } });
    fireEvent.click(await screen.findByText('پیش‌نمایش'));
    await screen.findByText(/پرداخت فیش PAY-۹ \(تیر ۱۴۰۵\): ۷۰/);
    expect(screen.queryByText(/^مساعده:/)).toBeNull();
    expect(screen.queryByRole('checkbox', { name: /مساعده ثبت شود/ })).toBeNull();
    expect(screen.getByText(/ثبت نهایی/)).toBeTruthy();
  });

  it('a tick taken back, or another use of the row, holds the post again', async () => {
    renderWithQuery(<TreasuryHistoryImportModal isOpen onClose={() => undefined} lists={{ banks: [{ id: 1, title: 'بانک الف' }] as never, customers: [], personnel: [] }} />);
    fireEvent.change(screen.getByLabelText('پرونده اکسل'), { target: { files: [new File(['x'], 'mordad.xlsx')] } });
    fireEvent.click(await screen.findByText('پیش‌نمایش'));
    await screen.findByText(/پرداخت فیش PAY-۷ \(مرداد ۱۴۰۵\): ۱۰۰/);
    fireEvent.click(tick('۳'));
    fireEvent.click(tick('۳'));
    fireEvent.click(screen.getByText('پیش‌نمایش'));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1].rows[0].advanceAccepted).toBeUndefined();
    await screen.findByText(/پرداخت فیش PAY-۷ \(مرداد ۱۴۰۵\): ۱۰۰/);
    // another use changes what the row is, so its old answer goes
    fireEvent.change(screen.getByLabelText('کاربرد ردیف ۲'), { target: { value: 'advance' } });
    expect(screen.queryByText(/پرداخت فیش PAY-۷/)).toBeNull();
    expect(screen.queryByText('ماندهٔ روزانهٔ حساب‌ها')).toBeNull();
    fireEvent.click(screen.getByText('پیش‌نمایش'));
    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent()[2].rows[0]).toMatchObject({ kind: 'payment', purpose: 'advance' });
  });

  it('holds the month and the ticks while the server answers, so an answer never belongs to another month', async () => {
    renderWithQuery(<TreasuryHistoryImportModal isOpen onClose={() => undefined} lists={{ banks: [{ id: 1, title: 'بانک الف' }] as never, customers: [], personnel: [] }} />);
    fireEvent.change(screen.getByLabelText('پرونده اکسل'), { target: { files: [new File(['x'], 'mordad.xlsx')] } });
    fireEvent.click(await screen.findByText('پیش‌نمایش'));
    expect(screen.getByLabelText('ماه').matches(':disabled')).toBe(true);
    await screen.findByText(/پرداخت فیش PAY-۷ \(مرداد ۱۴۰۵\): ۱۰۰/);
    expect(screen.getByLabelText('ماه').matches(':disabled')).toBe(false);
    fireEvent.click(tick('۳'));
    fireEvent.click(screen.getByText('پیش‌نمایش'));
    expect(tick('۵۰').matches(':disabled')).toBe(true);
    await waitFor(() => expect(tick('۵۰').matches(':disabled')).toBe(false));
  });
});
