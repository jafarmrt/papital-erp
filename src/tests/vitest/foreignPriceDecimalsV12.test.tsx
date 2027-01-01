import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { FinancialAmountInput } from '../../components/common/FinancialAmountInput';
import { InvoiceLinePicker } from '../../components/invoices/create/InvoiceLinePicker';
import { PriceHistoryModal } from '../../components/pricing/PriceHistoryModal';
import { JournalBookView } from '../../components/accounting/reports/JournalBookView';
import { BankAccountCard } from '../../components/accounting/treasury/BankAccountCard';
import { VoucherItemsTable, type VoucherItemDraft } from '../../components/accounting/VoucherItemsTable';
import { ConfirmWarehouseDeliveryModal } from '../../components/procurement/ConfirmWarehouseDeliveryModal';
import { ProcurementOrderLines } from '../../components/procurement/ProcurementOrderLines';
import { voucherBalancingAmount } from '../../lib/accounting/voucherFormCurrency';
import { amountDecimalsOf, currencyScale } from '../../lib/currencyScale';
import { fin } from '../../lib/financialDecimal';
import { docAmountFormatOf } from '../../lib/invoices/invoiceListDocuments';
import { priceFieldText, priceSaveUpdate } from '../../lib/items/priceInput';
import { amountsByCurrency } from '../../lib/procurement/procurementNumbers';
import { rialDisplayOf } from '../../lib/rialDisplay';
import { exactLineSplit } from '../../services/woocommerce/exactLineTotal';
import { financialAmountToPersianWords, formatPersianPrice } from '../../utils';
import { renderWithQuery } from './helpers/queryWrapper';

// v12, the owner's rule of 2026-12-31: a euro or dollar price is never rounded within three decimals
afterEach(cleanup);

const EURO = '۱۲٫۳۴۵';

describe('a foreign price keeps three decimals', () => {
  it('in every shared amount format, while rial amounts stay whole', () => {
    expect(formatPersianPrice(12.345, 'EUR')).toBe(`${EURO} یورو`);
    expect(formatPersianPrice('12.3450', 'USD')).toBe(`${EURO} دلار`);
    expect(formatPersianPrice(12.5, 'USD')).toBe('۱۲٫۵ دلار');
    expect(formatPersianPrice(12.345, 'IRR')).toBe('۱۲ ریال');
    const rial = rialDisplayOf('IRR');
    expect(rial.money(12.345, 'EUR')).toBe(`${EURO} یورو`);
    expect([fin('12.345').toDisplayString(), fin('1234.5').toDisplayString(), fin(1000).toDisplayString()]).toEqual(['12.345', '1,234.5', '1,000']);
    expect(docAmountFormatOf('EUR', rial).number(12.345)).toBe(EURO);
    expect(docAmountFormatOf('IRR', rial).number(12.345)).toBe('۱۲');
    expect(['EUR', 'usd', 'IRR', 'ریال', '', null, undefined].map(amountDecimalsOf)).toEqual([4, 4, 0, 0, 0, 0, 0]);
  });

  it('in words, read in thousandths, with cents where cents are enough', () => {
    expect(financialAmountToPersianWords(12.345, 'EUR').words).toBe('دوازده یورو و سیصد و چهل و پنج هزارم یورو');
    expect(financialAmountToPersianWords(0.005, 'USD').words).toBe('پنج هزارم دلار');
    expect(financialAmountToPersianWords('3.0001', 'EUR').words).toBe('سه یورو و یک ده‌هزارم یورو');
    expect(financialAmountToPersianWords(12.35, 'EUR').words).toBe('دوازده یورو و سی و پنج سنت');
    expect(financialAmountToPersianWords(12.99999999, 'EUR').words).toBe('سیزده یورو');
  });

  it('in an amount field, as it is typed', () => {
    const log: number[] = [];
    const Field = () => {
      const [value, setValue] = useState(0);
      return <FinancialAmountInput value={value} currency="EUR" showWordsBadge={false} onChange={n => { log.push(n); setValue(n); }} />;
    };
    render(<Field />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    for (const text of ['12.', '12.3', '12.34', '12.345']) fireEvent.change(input, { target: { value: text } });
    expect(log.at(-1)).toBe(12.345);
    expect(input.value).toBe(EURO);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('in the field of the price page, so a change of the currency alone saves the same price', () => {
    expect(priceFieldText('12.3450')).toBe('12.345');
    expect(priceFieldText(null)).toBe('');
    expect(priceSaveUpdate(1, { title: 'عمده', price: priceFieldText('12.3450'), currency: 'USD' }))
      .toEqual({ update: { itemId: 1, title: 'عمده', price: '12.345', currency: 'USD' } });
  });

  it('in the row that balances a voucher', () => {
    const rows = [{ debit: 12.345, credit: 0, currency: 'EUR', exchangeRate: 1_000_000 }, { debit: 0, credit: 2_345_000, currency: '' }, { debit: 0, credit: 0, currency: 'EUR', exchangeRate: 1_000_000 }];
    expect(voucherBalancingAmount(rows, 1, { currency: 'IRR', rate: '' })).toEqual({ kind: 'amount', side: 'credit', amount: 12_345_000 });
    expect(voucherBalancingAmount([rows[0], { ...rows[1], credit: 1_000 }, rows[2]], 2, { currency: 'IRR', rate: '' })).toEqual({ kind: 'amount', side: 'credit', amount: 12.344 });
    // no floating point noise: 12.345 - 0.1 is 12.245000000000001 in numbers
    expect(voucherBalancingAmount([{ debit: 12.345, credit: 0 }, { debit: 0, credit: 0.1 }, { debit: 0, credit: 0 }], 2, { currency: 'EUR', rate: 1_000_000 })).toEqual({ kind: 'amount', side: 'credit', amount: 12.245 });
  });

  it('in a line of a site order; a price the column cannot hold is still split in cents', () => {
    const split = (total: string, quantity: number) => exactLineSplit(fin(total), quantity, currencyScale('EUR')).map(p => [p.quantity, p.unitPrice.toString()]);
    expect(split('37.035', 3)).toEqual([[3, '12.345']]);
    expect(split('100', 3)).toEqual([[2, '33.33'], [1, '33.34']]);
  });
});

describe('the screens that cut a foreign price to a whole number', () => {
  it('the price list of the invoice line', () => {
    renderWithQuery(<InvoiceLinePicker location="main" status="proforma" editingDocId={null} warehouses={[]} currency="EUR" selectedItem="5" onItemSelect={vi.fn()}
      prices={[{ id: 1, title: 'عمده', price: 12.345, currency: 'EUR' }] as never} quantity={1} onQuantityChange={vi.fn()} unitPrice={0} onUnitPriceChange={vi.fn()}
      discount={0} onDiscountChange={vi.fn()} discountKind="amount" onDiscountKindChange={vi.fn()} invoicePercent={null} onAdd={vi.fn()} />);
    expect(screen.getByRole('option', { name: `عمده - ${EURO} یورو` })).toBeTruthy();
  });

  it('the price history of an item', () => {
    render(<PriceHistoryModal historyItem={{ id: 1, name: 'کالا', code: 'P-1' }} onClose={vi.fn()} historyData={[{ id: 1, title: 'عمده', price: '12.3450', currency: 'EUR', effectiveFrom: '2026-10-01', isRemoval: 0, reason: null, createdAt: null, status: 'current' }]}
      loadingHistory={false} strategyFilter="all" onStrategyFilterChange={vi.fn()} getStrategyCanonicalKey={t => t} formatStrategyDisplayTitle={t => t} canEdit={false} correcting={false} onCorrect={vi.fn()} onWithdraw={vi.fn()} />);
    expect(screen.getByText(`${EURO} یورو`)).toBeTruthy();
  });

  it('the journal book read in one currency', () => {
    const report = {
      reportCurrency: 'EUR', page: 1, limit: 50, total: 1, totalDebit: 12.345, totalCredit: 0,
      items: [{ id: 1, voucherId: 1, voucherNumber: 1, date: '2026-10-01', debit: 12.345, credit: 0, runningBalance: 12.345, currency: 'EUR' }],
    };
    renderWithQuery(<JournalBookView journalLoading={false} read={{ status: 'ready', known: true } as never} journalBookData={report as never} onFetchJournalBook={vi.fn()} onPageChange={vi.fn()} />);
    expect(screen.getAllByText(EURO).length).toBe(3);
  });

  it('the card of a euro account', () => {
    const bank = { id: 1, title: 'صندوق یورو', code: 'B-1', type: 'cash', currency: 'EUR', currentBalance: 12.345, ledgerBalance: 12.345, treasuryBalance: 12.345, totalDebit: 0, totalCredit: 0, syncStatus: 'synced' };
    const nothing = () => undefined;
    renderWithQuery(<BankAccountCard bank={bank as never} appCurrency="IRR" copiedId={null} onCopy={nothing} onEdit={nothing} onDelete={nothing} onReconcile={nothing} />);
    expect(screen.getAllByText(new RegExp(EURO)).length).toBe(3);
  });

  it('a purchase order in another currency', () => {
    const order = { id: 1, refNumber: 'PO-1', supplierName: 'تأمین‌کننده', user: 'کاربر', currency: 'EUR', totalAmount: 24.69, items: [{ id: 1, itemName: 'سنگ', quantity: 2, unit: 'عدد', unitPrice: 12.345, totalPrice: 24.69 }] };
    renderWithQuery(<ProcurementOrderLines order={order as never} />);
    expect(screen.getByText(`${EURO} یورو`)).toBeTruthy();
  });

  it('the delivery window of purchase orders, which adds each currency apart', () => {
    const orders = [{ id: 1, refNumber: 'PO-1', totalAmount: 12.345, currency: 'EUR' }, { id: 2, refNumber: 'PO-2', totalAmount: 5000 }, { id: 3, refNumber: 'PO-3', totalAmount: 0.111, currency: 'EUR' }];
    renderWithQuery(<ConfirmWarehouseDeliveryModal isOpen isSubmitting={false} onClose={vi.fn()} onConfirm={vi.fn()} order={null} bulkOrders={orders} />);
    expect(screen.getByText(`${EURO} یورو`)).toBeTruthy();
    expect(screen.getByText('۵٬۰۰۰ ریال و ۱۲٫۴۵۶ یورو')).toBeTruthy();
    expect(amountsByCurrency([], () => 0)).toEqual([{ currency: 'IRR', amount: 0 }]);
  });

  it('the debit field of a euro voucher row takes 12.345, a rial row still takes no decimal', () => {
    const row = (currency: string): VoucherItemDraft => ({ accountId: '', detailedType: 'none' as VoucherItemDraft['detailedType'], detailedId: null, detailedName: '', debit: 0, credit: 0, description: '', currency });
    let latest: VoucherItemDraft[] = [];
    const Host = () => {
      const [items, setItems] = useState([row('EUR'), row('IRR')]);
      latest = items;
      const refs = useRef(items.map(() => ({ debitRef: { current: null }, creditRef: { current: null } })));
      const nothing = () => undefined;
      return <VoucherItemsTable items={items} selectableAccounts={[]} customers={[]} personnelList={[]} header={{ currency: 'IRR' }} updateItem={(i, patch) => setItems(prev => prev.map((it, n) => (n === i ? { ...it, ...patch } : it)))}
        addRow={nothing} removeRow={nothing} handleAutoBalanceRow={nothing} handleSwapDebitCredit={nothing} rowRefs={refs} />;
    };
    renderWithQuery(<Host />);
    const amounts = screen.getAllByPlaceholderText('۰') as HTMLInputElement[];
    for (const text of ['12', '12.', '12.345']) fireEvent.change(amounts[0], { target: { value: text } });
    expect(amounts[0].value).toBe(EURO);
    for (const text of ['12', '12.']) fireEvent.change(amounts[2], { target: { value: text } });
    expect(latest.map(it => it.debit)).toEqual([12.345, 12]);
    expect(amounts[2].value).toBe('۱۲');
  });

  it('an amount that became rial with its decimals can be shortened key by key, not lengthened', () => {
    const log: number[] = [];
    const Host = () => {
      const [value, setValue] = useState(12.345);
      return <FinancialAmountInput value={value} currency="IRR" showWordsBadge={false} onChange={n => { log.push(n); setValue(n); }} />;
    };
    renderWithQuery(<Host />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    for (const text of ['12.3456', '99.99', '12.39']) fireEvent.change(input, { target: { value: text } });
    expect([input.value, log]).toEqual([EURO, []]);
    for (const text of ['12.34', '12.3', '12.']) fireEvent.change(input, { target: { value: text } });
    expect([input.value, log]).toEqual(['۱۲', [12.34, 12.3, 12]]);
  });
});
