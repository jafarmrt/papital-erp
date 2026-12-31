import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StockImportPreview } from '../../components/historyImport/StockImportPreview';
import { TreasuryImportPreview } from '../../components/historyImport/TreasuryImportPreview';
import type { ResolvedStockRow } from '../../lib/historyImport/stockSheet';
import type { ResolvedTreasuryRow } from '../../lib/historyImport/treasurySheet';
import { rialDisplayOf } from '../../lib/rialDisplay';

// request 21: the previews of the history import show a euro invoice and the money that settles it in euros
const rial = rialDisplayOf('IRR');
const text = (el: HTMLElement) => (el.textContent ?? '').replace(/\s+/g, ' ');
afterEach(cleanup);

describe('euro amounts in the history import previews', () => {
  it('lists each euro invoice with its lines, euros, rate and rials, and the euro price of a line', () => {
    const row = {
      status: 'ready', parsed: { sheet: 'اقلام فاکتور', rowNo: 2, quantity: '2', code: 'P-001', date: '1405-05-10' },
      row: { rowNo: 2, sheet: 'اقلام فاکتور', date: '1405-05-10', kind: 'sale', itemCode: 'P-001', quantity: '2', invoiceRef: '812', unitPrice: '250.5', currency: 'EUR', exchangeRate: '1640000' },
    } as unknown as ResolvedStockRow;
    render(<StockImportPreview resolved={[row]} accepted={new Set()} warehouseTitle={() => 'اصلی'} rialText={a => rial.amount(a)} onAccept={vi.fn()} onMapCode={vi.fn()}
      result={{ committed: false, okCount: 1, errorCount: 0, duplicateCount: 0, rows: [{ rowNo: 2, sheet: 'اقلام فاکتور', status: 'ok' }],
        advances: [], euroInvoices: [{ invoiceRef: '812', lines: 3, total: '1000.5', exchangeRate: '1640000', rialTotal: '1640820000' }] }} />);
    const list = text(screen.getByRole('list', { name: 'فاکتورهای یورویی' }));
    for (const part of ['۸۱۲', '۳ ردیف', '۱,۰۰۰.۵ یورو', '۱,۶۴۰,۰۰۰ ریال', '۱,۶۴۰,۸۲۰,۰۰۰ ریال']) expect(list.replace(/٬/g, ',').replace(/٫/g, '.')).toContain(part);
    expect(text(screen.getByRole('table')).replace(/٫/g, '.')).toContain('هر واحد ۲۵۰.۵ یورو');
  });

  it('shows a euro receipt in euros, and what the rials of a euro invoice come to', () => {
    const receipt = (rowNo: number, bankAccountId: number, amount: string) => ({
      status: 'ready', personnel: false, parsed: { sheet: 'دریافت و پرداخت', rowNo, amount, date: '1405-05-15', partyName: 'مشتری', bankName: 'بانک' },
      row: { rowNo, sheet: 'دریافت و پرداخت', date: '1405-05-15', kind: 'receipt', bankAccountId, amount },
    }) as unknown as ResolvedTreasuryRow;
    render(<TreasuryImportPreview resolved={[receipt(2, 1, '400'), receipt(3, 2, '360000000')]} uses={{}} accepted={new Set()} bankTitle={id => `حساب ${id}`}
      bankCurrency={id => (id === 1 ? 'EUR' : 'IRR')} amountText={a => rial.amount(a)} onUse={vi.fn()} onAccept={vi.fn()} advances={{}} onAdvance={vi.fn()} awaited={{}} onAwait={vi.fn()}
      result={{ committed: false, okCount: 2, errorCount: 0, duplicateCount: 0, accounts: [], rows: [
        { rowNo: 2, sheet: 'دریافت و پرداخت', status: 'ok', settled: [{ refNumber: '1405-1', amount: 400, currency: 'EUR' }] },
        { rowNo: 3, sheet: 'دریافت و پرداخت', status: 'ok', settled: [{ refNumber: '1405-1', amount: 200, currency: 'EUR' }], settlement: { currency: 'EUR', rate: '1800000', amount: '200' }, notice: '۵۰ یورو علی‌الحساب می‌ماند.' },
      ] }} />);
    const [, euro, rials] = screen.getAllByRole('row').map(r => text(r).replace(/٬/g, ','));
    expect(euro).toContain('۴۰۰ یورو');
    expect(euro).not.toContain('ریال');
    expect(rials).toContain('۳۶۰,۰۰۰,۰۰۰ ریال');
    expect(rials).toContain('۵۰ یورو علی‌الحساب می‌ماند.');
    expect(rials).toContain('برابر با ۲۰۰ یورو، با نرخ هر واحد ۱,۸۰۰,۰۰۰ ریال');
    // a remark is something to look at, so the filter of the rows with a problem keeps its row
    fireEvent.click(screen.getByRole('checkbox', { name: 'فقط ردیف‌های دارای ایراد یا هشدار' }));
    expect(screen.getAllByRole('row').slice(1).map(text).join(' ')).toContain('۵۰ یورو علی‌الحساب می‌ماند.');
    expect(screen.getAllByRole('row')).toHaveLength(2);
  });
});
