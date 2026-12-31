import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AwaitingInvoices } from '../../components/historyImport/AwaitingInvoices';
import { awaitingMarkOf, sheetAwaitingMarks, withAwaitingMarks, type AwaitingMark } from '../../lib/historyImport/awaitingApproval';
import { parseStockSheet, type ResolvedStockRow } from '../../lib/historyImport/stockSheet';
import type { StockImportRow } from '../../lib/historyImport/stockHistoryImport';

// request 23: the optional column «منتظر تأیید» of the sales sheet, and the tick of each invoice in the preview
const HEADER = ['شماره فاکتور', 'تاریخ', 'کد کالا', 'نام کالا', 'تعداد', 'قیمت', 'مشتری'];
afterEach(cleanup);

describe('the column that marks an invoice as waiting', () => {
  it('reads a yes, a no and a reason', () => {
    for (const no of ['', ' ', 'خیر', 'نه', '0', '۰', 'FALSE', '-', 'قطعی', 'تأیید', 'تأیید شده است']) expect(awaitingMarkOf(no), no).toEqual({ awaiting: false, reason: '' });
    for (const yes of ['بله', 'بلی', '1', '۱', 'TRUE', '✓', 'x', 'منتظر تأیید', 'منتظر تایید', 'منتظر‌تأیید']) expect(awaitingMarkOf(yes), yes).toEqual({ awaiting: true, reason: '' });
    expect(awaitingMarkOf(' نرخ یورو نامعلوم ')).toEqual({ awaiting: true, reason: 'نرخ یورو نامعلوم' });
    expect(awaitingMarkOf('ی'.repeat(600)).reason).toHaveLength(500);
  });

  it('marks the whole invoice from any of its lines, and a sheet without the column marks none', () => {
    const line = (ref: number, mark: unknown) => [ref, '1405-05-01', 'P-001', 'کالا', 1, 1000, 'مشتری', mark];
    const rows = parseStockSheet('اقلام فاکتور', [[...HEADER, 'منتظر تایید'], line(50, ''), line(50, 'بله'), line(50, 'قیمت'), line(51, 'خیر')]);
    expect(rows).toHaveLength(4);
    expect(Object.fromEntries(sheetAwaitingMarks(rows))).toEqual({ 50: { awaiting: true, reason: 'قیمت' }, 51: { awaiting: false, reason: '' } });
    const plain = parseStockSheet('اقلام فاکتور', [HEADER, line(50, '').slice(0, 7)]);
    expect([...sheetAwaitingMarks(plain).values()].some(m => m.awaiting)).toBe(false);
  });

  it('is sent with every line of a ticked sale and with nothing else', () => {
    const row = (kind: StockImportRow['kind'], invoiceRef: string): StockImportRow => ({ rowNo: 2, sheet: 's', date: '1405-05-01', kind, itemCode: 'P', quantity: '1', invoiceRef });
    const marks: Record<string, AwaitingMark> = { 50: { awaiting: true, reason: ' قیمت ' }, 51: { awaiting: false, reason: 'x' }, 52: { awaiting: true, reason: '' } };
    const sent = withAwaitingMarks([row('sale', '50'), row('sale', '51'), row('sale', '52'), row('return', '50')], ref => marks[ref]);
    expect(sent.map(r => [r.awaitingApproval, r.awaitingReason])).toEqual([[true, 'قیمت'], [undefined, undefined], [true, undefined], [undefined, undefined]]);
  });
});

describe('the list of invoices in the preview', () => {
  const resolved = (invoiceRef: string, kind = 'sale') => ({ status: 'ready', parsed: { customerName: 'مشتری الف' }, row: { kind, invoiceRef } }) as unknown as ResolvedStockRow;

  it('lists each sales invoice once with its tick and takes the reason of a ticked one', () => {
    const onMark = vi.fn();
    const marks: Record<string, AwaitingMark> = { 50: { awaiting: true, reason: 'قیمت' } };
    render(<AwaitingInvoices resolved={[resolved('50'), resolved('50'), resolved('51'), resolved('9', 'return')]} markOf={ref => marks[ref] ?? { awaiting: false, reason: '' }} onMark={onMark} readOnly={false} />);
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map(b => b.checked)).toEqual([true, false]);
    expect(screen.getByText(/فاکتور ۵۰/).textContent).toContain('۲ ردیف');
    fireEvent.click(boxes[1]);
    expect(onMark).toHaveBeenLastCalledWith('51', { awaiting: true, reason: '' });
    fireEvent.change(screen.getByLabelText('دلیل منتظر تأیید بودن فاکتور ۵۰'), { target: { value: 'نرخ' } });
    expect(onMark).toHaveBeenLastCalledWith('50', { awaiting: true, reason: 'نرخ' });
  });

  it('is not shown without a sales invoice, and only read once the month is recorded', () => {
    const { container, rerender } = render(<AwaitingInvoices resolved={[resolved('9', 'return')]} markOf={() => ({ awaiting: false, reason: '' })} onMark={vi.fn()} readOnly={false} />);
    expect(container.textContent).toBe('');
    rerender(<AwaitingInvoices resolved={[resolved('50')]} markOf={() => ({ awaiting: true, reason: '' })} onMark={vi.fn()} readOnly />);
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
  });
});
