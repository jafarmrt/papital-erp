import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { LedgerCheckPanel } from '../../components/reports/LedgerCheckPanel';
import { voidedDocumentTitle, voidedLedgerSheets, type ReportLedgerCheck, type VoidedLedgerDocument } from '../../lib/reports/ledgerCheck';
import { toPersianDigits } from '../../utils';

/** v12: the line «هم‌خوانی با دفتر کل» of the sales and purchase reports names the voided documents behind a difference. */

afterEach(cleanup);

const money = { label: 'ریال', format: (value: unknown) => toPersianDigits(String(value)) } as unknown as Parameters<typeof LedgerCheckPanel>[0]['money'];
const texts = { matched: 'برابر است.', otherReasons: 'سند دستی ثبت شده است.', filtered: 'بی پالایه سنجیده می‌شود.' };
const voidedInvoice: VoidedLedgerDocument = {
  id: 7, type: 'invoice', refNumber: 'INV-12', party: 'مشتری نمونه', date: '2026-11-10', voidedOn: '2026-12-20', ledger: '3000', vouchers: [{ number: 41, status: 'approved', date: '2026-11-10' }],
};
const ledger = (over: Partial<ReportLedgerCheck> = {}): ReportLedgerCheck => ({
  reportNet: '1000', approved: '1000', draft: '0', ledgerTotal: '1000', difference: '0', accounts: [{ code: '5001', name: 'فروش' }],
  voided: { rows: [], rowCount: 0, difference: '0' }, unexplained: '0', tolerance: 1, ...over,
});
const voidedLedger = (over: Partial<ReportLedgerCheck> = {}) => ledger({
  approved: '4000', ledgerTotal: '4000', difference: '-3000', voided: { rows: [voidedInvoice], rowCount: 1, difference: '-3000' }, ...over,
});
const show = (check: ReportLedgerCheck | null, unavailable: 'no_access' | 'filtered' | null = null) =>
  render(<LedgerCheckPanel ledger={check} unavailable={unavailable} money={money} texts={texts} />).container.textContent ?? '';

describe('ledger check line', () => {
  it('says the report equals the ledger, also with a difference of rounding only', () => {
    expect(show(ledger())).toContain('برابر است.');
    cleanup();
    expect(show(ledger({ difference: '-2', unexplained: '-2', tolerance: 2 }))).toContain('برابر است.');
    cleanup();
    expect(show(ledger({ difference: '1.5', unexplained: '1.5' }))).toContain('تفاوت یعنی سند دستی ثبت شده است.');
  });

  it('gives the voided documents as the reason, with number, days, voucher and amount, and no other reason', () => {
    const text = show(voidedLedger());
    expect(text).toContain('از سندهای باطل‌شده: -۳۰۰۰');
    expect(text).toContain('برگشت سند را در روز ابطال ثبت می‌کند');
    expect(text).not.toContain('سند دستی ثبت شده است.');
    expect(text).not.toContain('برابر است.');
    const row = within(screen.getByTestId('ledger-check-voided')).getAllByRole('row')[1];
    expect(Array.from(row.querySelectorAll('td'), td => td.textContent)).toEqual(['فاکتور فروش INV-۱۲', '۳۰۰۰', 'مشتری نمونه', '۱۴۰۵/۰۸/۱۹', '۱۴۰۵/۰۹/۲۹', '۴۱']);
    expect(voidedDocumentTitle({ type: 'proforma', refNumber: 'P-1' })).toBe('فاکتور فروش P-۱');
  });

  it('keeps the part the voided documents do not explain apart', () => {
    const text = show(voidedLedger({ difference: '-3250', unexplained: '-250' }));
    expect(text).toContain('بقیهٔ تفاوت: -۲۵۰');
    expect(text).toContain('بقیهٔ تفاوت یعنی سند دستی ثبت شده است.');
  });

  it('is no match when a voided document and another reason cancel each other out', () => {
    const text = show(voidedLedger({ difference: '0', unexplained: '3000' }));
    expect(text).not.toContain('برابر است.');
    expect(text).toContain('بقیهٔ تفاوت: ۳۰۰۰');
  });

  it('says that voided documents cancel each other out when the report equals the ledger', () => {
    const back = { ...voidedInvoice, id: 8, type: 'return', ledger: '-3000', vouchers: [{ number: 42, status: 'draft', date: '2026-11-10' }] };
    const text = show(ledger({ voided: { rows: [voidedInvoice, back], rowCount: 2, difference: '0' } }));
    expect(text).toContain('همدیگر را خنثی می‌کنند');
    expect(text).toContain('سندهای باطل‌شده در دفتر کل این بازه');
    expect(text).not.toContain('در این تفاوت');
    expect(text).toContain('برگشت از فروش INV-۱۲');
    expect(text).toContain('۴۲ (پیش‌نویس)');
    cleanup();
    // one voided document within the rounding cancels nothing
    const single = show(ledger({ difference: '-2', tolerance: 2, voided: { rows: [{ ...voidedInvoice, ledger: '2' }], rowCount: 1, difference: '-2' } }));
    expect(single).toContain('برابر است.');
    expect(single).not.toContain('خنثی');
  });

  it('names a foreign document without a rate among the reasons only when there is one', () => {
    const check = ledger({ difference: '-500', unexplained: '-500' });
    expect(show(check)).not.toContain('سند ارزی بی نرخ');
    cleanup();
    expect(render(<LedgerCheckPanel ledger={check} unavailable={null} money={money} texts={texts} hasUnconverted />).container.textContent).toContain('ممکن است در دفتر کل ردیف داشته باشد');
  });

  it('says how many voided documents are left out of the page', () => {
    expect(show(voidedLedger({ voided: { rows: [voidedInvoice], rowCount: 35, difference: '-9000' } }))).toContain('۱ سند بزرگ‌تر از ۳۵؛ همه در خروجی اکسل');
  });

  it('shows nothing without the key and a note with a narrowed report', () => {
    expect(show(null, 'no_access')).toBe('');
    cleanup();
    expect(show(null, 'filtered')).toBe('بی پالایه سنجیده می‌شود.');
  });

  it('adds a sheet of the voided documents to the Excel file only when there are some', () => {
    const range = { from: '2026-10-23', to: '2026-11-21' };
    expect(voidedLedgerSheets(range, 'ریال', null)).toEqual([]);
    expect(voidedLedgerSheets(range, 'ریال', ledger())).toEqual([]);
    const [sheet] = voidedLedgerSheets(range, 'ریال', voidedLedger());
    expect(sheet.rows).toEqual([['فاکتور فروش INV-۱۲', 3000, 'مشتری نمونه', '۱۴۰۵/۰۸/۱۹', '۱۴۰۵/۰۹/۲۹', '۴۱']]);
    expect(sheet.title).toBe('سندهای باطل‌شده در دفتر کل این بازه');
    expect(sheet.columns).toEqual(['سند', 'در دفتر کل این بازه (ریال)', 'طرف حساب', 'تاریخ سند', 'روز ابطال', 'سند حسابداری']);
    // a report of one day (the stock value) says the day, not a range
    const [ofDay] = voidedLedgerSheets({ asOf: '2026-11-21' }, 'ریال', voidedLedger());
    expect(ofDay.title).toBe('سندهای باطل‌شده در دفتر کل تا این روز');
    expect(ofDay.meta).toEqual([['تاریخ گزارش', '۱۴۰۵/۰۸/۳۰']]);
    expect(ofDay.columns[1]).toBe('در دفتر کل تا این روز (ریال)');
  });

  it('speaks of the day, not of a range, in a report of one day', () => {
    const text = render(<LedgerCheckPanel ledger={voidedLedger()} unavailable={null} money={money} texts={texts} ofDay />).container.textContent ?? '';
    expect(text).toContain('دفتر کل آن را تا روز ابطال نگه می‌دارد');
    expect(text).toContain('در دفتر کل تا این روز');
    expect(text).not.toContain('این بازه');
    expect(text).not.toContain('در ماهی دیگر');
  });
});
