import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';
import type { TreasuryImportResult, TreasuryImportRow } from '../../lib/historyImport/treasuryHistoryImport';
import type { PurchaseAdvance } from '../../lib/treasury/purchaseAdvance';
import { emptyTreasuryMapping, type ParsedTreasuryRow } from '../../lib/historyImport/treasurySheet';

// v12, request 18: a supplier payment whose goods have not come in is accepted by a tick that names its numbers, the stock
// preview says what earlier payments settle, and the treasury page lists the payments that still wait

const URL = '/accounting/treasury/history-import';
type Body = { commit: boolean; rows: TreasuryImportRow[] };
let advances: PurchaseAdvance[] = [];
let cameIn = false;
const fetchJson = vi.fn(async (url: string, init?: RequestInit): Promise<unknown> => {
  if (url === '/accounting/treasury/purchase-advances') return advances;
  if (url !== URL) return [];
  const { commit, rows } = JSON.parse(String(init?.body)) as Body;
  const out = rows.map(r => cameIn ? { rowNo: r.rowNo, sheet: r.sheet, ...(r.receiptAwaited ? { status: 'error' as const, message: 'رسید وارد شده است', awaitsReceipt: { refs: [], amount: '0' } } : { status: 'ok' as const }) } : ({
    rowNo: r.rowNo, sheet: r.sheet, awaitsReceipt: { refs: ['15', '16'], amount: '500' },
    ...(r.receiptAwaited === '15+16' ? { status: 'ok' as const } : { status: 'error' as const, message: 'رسید خرید نیست' }),
  }));
  const okCount = out.filter(o => o.status === 'ok').length;
  return { committed: commit && okCount === rows.length, rows: out, okCount, errorCount: rows.length - okCount, duplicateCount: 0, accounts: [] } satisfies TreasuryImportResult;
});
vi.mock('../../api', () => ({ fetchJson: (url: string, init?: RequestInit) => fetchJson(url, init), ApiError: class extends Error {} }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ userPermissions: { isAdmin: true, permissions: [] } }) }));
const paid: ParsedTreasuryRow = {
  sheet: 'هزینه‌ها', rowNo: 4, shape: 'expenses', date: '1405-06-22', typeText: 'خرید مواد', bankName: 'بانک الف', partyName: 'فروشنده', amount: '500', invoiceRef: '15 و 16', costCenter: '', description: '', contraCode: '', rate: '',
};
vi.mock('../../components/historyImport/treasuryImportWorkbook', async () => ({
  ...await vi.importActual<typeof import('../../components/historyImport/treasuryImportWorkbook')>('../../components/historyImport/treasuryImportWorkbook'),
  readTreasuryWorkbook: vi.fn(async () => ({ rows: [paid], sheets: ['هزینه‌ها'] })),
  loadSavedMapping: () => ({
    ...emptyTreasuryMapping(),
    banks: { 'بانک الف': { kind: 'bank', bankAccountId: 1 } },
    expenses: { 'خرید مواد': { kind: 'supplier' } },
    parties: { 'فروشنده': { kind: 'supplier', partyId: 9, name: 'فروشنده' } },
  }),
  saveMapping: vi.fn(),
}));

import { TreasuryHistoryImportModal } from '../../components/historyImport/TreasuryHistoryImportModal';
import { StockImportPreview } from '../../components/historyImport/StockImportPreview';
import { PurchaseAdvances } from '../../components/accounting/treasury/PurchaseAdvances';

afterEach(() => { cleanup(); fetchJson.mockClear(); advances = []; cameIn = false; });
const sent = () => fetchJson.mock.calls.filter(([u]) => u === URL).map(([, init]) => JSON.parse(String(init?.body)) as Body);
const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/g, ' ');

describe('v12 supplier payments made before the goods came in', () => {
  it('holds the row until the user says the goods have not come in, then posts it with the numbers it was shown', async () => {
    renderWithQuery(<TreasuryHistoryImportModal isOpen onClose={() => undefined} lists={{ banks: [{ id: 1, title: 'بانک الف' }] as never, customers: [], personnel: [] }} />);
    fireEvent.change(screen.getByLabelText('پرونده اکسل'), { target: { files: [new File(['x'], 'shahrivar.xlsx')] } });
    fireEvent.click(await screen.findByText('پیش‌نمایش'));
    const tick = await screen.findByRole('checkbox', { name: 'کالا هنوز نرسیده؛ علی‌الحساب بماند' });
    expect(sent()[0].rows[0]).toMatchObject({ purchaseRef: '15+16' });
    expect(sent()[0].rows[0].receiptAwaited).toBeUndefined();
    expect(screen.getByText(/منتظر رسید خرید ۱۵، ۱۶: ۵۰۰/)).toBeTruthy();
    expect(screen.queryByText(/ثبت نهایی/)).toBeNull();
    fireEvent.click(tick);
    fireEvent.click(screen.getByText('پیش‌نمایش'));
    fireEvent.click(await screen.findByText(/ثبت نهایی/));
    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent()[2]).toMatchObject({ commit: true, rows: [{ rowNo: 4, receiptAwaited: '15+16' }] });
  });

  it('drops the tick of a row whose receipt came in meanwhile, so the next preview shows where the money goes', async () => {
    renderWithQuery(<TreasuryHistoryImportModal isOpen onClose={() => undefined} lists={{ banks: [{ id: 1, title: 'بانک الف' }] as never, customers: [], personnel: [] }} />);
    fireEvent.change(screen.getByLabelText('پرونده اکسل'), { target: { files: [new File(['x'], 'shahrivar.xlsx')] } });
    fireEvent.click(await screen.findByText('پیش‌نمایش'));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'کالا هنوز نرسیده؛ علی‌الحساب بماند' }));
    cameIn = true;
    fireEvent.click(screen.getByText('پیش‌نمایش'));
    await screen.findByText('رسید وارد شده است');
    expect(screen.queryByText(/ثبت نهایی/)).toBeNull();
    fireEvent.click(screen.getByText('پیش‌نمایش'));
    await screen.findByText(/ثبت نهایی/);
    expect(sent().map(b => b.rows[0].receiptAwaited)).toEqual([undefined, '15+16', undefined]);
  });

  it('says in the stock preview which receipt an earlier payment settles and what stays on account', () => {
    render(<StockImportPreview resolved={[]} accepted={new Set()} warehouseTitle={() => ''} rialText={a => `${a} ریال`} onAccept={vi.fn()} onMapCode={vi.fn()}
      result={{ committed: false, okCount: 1, errorCount: 0, duplicateCount: 0, rows: [], euroInvoices: [],
        advances: [{ slipRef: '15', paymentNumber: 'TRX-7', paymentDate: '2026-09-13', amount: '200', left: '300' }] }} />);
    const list = text(screen.getByRole('list', { name: 'رسیدهایی که از پیش‌پرداخت تسویه می‌شوند' }));
    expect(list).toContain('رسید خرید ۱۵: 200 ریال از پیش‌پرداخت ۱۴۰۵/۰۶/۲۲');
    expect(list).toContain('300 ریال علی‌الحساب می‌ماند');
  });

  it('lists the waiting payments, and shows no button when there is none', async () => {
    const onAllocate = vi.fn();
    const { unmount } = renderWithQuery(<PurchaseAdvances appCurrency="IRR" onAllocate={onAllocate} />);
    await waitFor(() => expect(fetchJson).toHaveBeenCalled());
    expect(screen.queryByRole('button')).toBeNull();
    unmount();
    advances = [
      { treasuryId: 3, transactionNumber: 'TRX-3', date: '2026-09-13', supplierName: 'فروشنده', refs: ['15'], missingRefs: ['15'], currency: 'IRR', amount: 500, left: 500 },
      { treasuryId: 4, transactionNumber: 'TRX-4', date: '2026-09-14', supplierName: 'دیگری', refs: ['20'], missingRefs: [], currency: 'IRR', amount: 900, left: 100 },
    ];
    renderWithQuery(<PurchaseAdvances appCurrency="IRR" onAllocate={onAllocate} />);
    fireEvent.click(await screen.findByRole('button', { name: /پیش‌پرداخت‌های منتظر رسید \(۲\)/ }));
    const [, first, second] = screen.getAllByRole('row');
    expect(text(first)).toContain('۱۴۰۵/۰۶/۲۲فروشنده۱۵۵۰۰ ریال۵۰۰ ریالمنتظر رسید ۱۵');
    expect(text(second)).toContain('رسید آمده و این مبلغ اضافه مانده است');
    fireEvent.click(within(second).getByText('نشاندن روی فاکتورها'));
    expect(onAllocate).toHaveBeenCalledWith(advances[1]);
  });
});
