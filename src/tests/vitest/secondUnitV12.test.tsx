import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { toast } from 'react-hot-toast';
import { DocItemsTable, type DocItemRow } from '../../components/documents/DocItemsTable';
import { ItemFormModal } from '../../components/items/ItemFormModal';
import { createStockDocumentItemActions } from '../../hooks/documents/stockDocumentItemActions';
import type { StockDocumentForm } from '../../hooks/documents/useStockDocumentForm';
import type { StockDocumentReferenceData } from '../../hooks/documents/useStockDocumentReferenceData';
import { useStockDocumentSubmit } from '../../hooks/documents/useStockDocumentSubmit';
import { useAuditSheet } from '../../hooks/inventoryAudit/useAuditSheet';
import { itemReservationSummary } from '../../lib/documents/stockReservations';
import { fin } from '../../lib/financialDecimal';
import { buildAuditPayload, summarizeAudit } from '../../lib/inventoryAudit/auditSheet';
import { enteredText, priceInMainUnit, priceInSecondUnit, quantityInMainUnit, ratioFrom, ratioReading, ratioText, secondUnitProblem, turnedApart } from '../../lib/units/secondUnit';
import type { Item, User } from '../../types';
import { QueryWrapper } from './helpers/queryWrapper';
import { sheetSource } from './helpers/sheetSource';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({}), useHasPermission: () => false, useHasAnyPermission: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { toast: t, default: t };
});
const fetchJson = vi.fn(async (_url: string, _opts?: { method?: string; body?: string }): Promise<unknown> => ({ success: true }));
vi.mock('../../api', () => ({ fetchJson: (url: string, opts?: { method?: string; body?: string }) => fetchJson(url, opts) }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

// a string of 30 beads, 3.3333 strings in stock: a hundred beads and nothing more
const BEADS = { id: 3, type: 'raw_material', name: 'مهره', code: 'RM-3', unit: 'رشته', secondUnit: 'دانه', secondUnitRatio: 30, current_stock: 3.3333, stocks: { WH1: 3.3333 }, purchase_price: 3000 } as unknown as Item;
const sent = (url: string) => fetchJson.mock.calls.filter(([to, opts]) => to === url && opts?.body).map(([, opts]) => JSON.parse(opts?.body ?? '{}') as Record<string, unknown>);

// v12 (request 7 of the 1405 data entry): a second unit for writing quantities
describe('second unit of an item', () => {
  it('turns a quantity and keeps the amount of the line', () => {
    const main = quantityInMainUnit(100, 30);
    expect(main.toString()).toBe('3.3333');
    expect(main.multiply(priceInMainUnit('7001', 100, main)).round(4).toString()).toBe('700100');
    // a euro price of three decimals
    const euro = quantityInMainUnit(2001, 44);
    expect(euro.multiply(priceInMainUnit('0.345', 2001, euro)).round(4).toString()).toBe('690.345');
  });

  it('takes the whole stock when only rounding parts the two, never when a real part of a unit does', () => {
    expect(quantityInMainUnit(30, 3, '9.9999').toString()).toBe('9.9999');
    expect(quantityInMainUnit(30, 3, '9.9').toString()).toBe('10');
    // a gram of a kilogram is a real quantity
    expect(quantityInMainUnit(999, 1000, 1).toString()).toBe('0.999');
    expect(quantityInMainUnit(9999, 10000, 1).toString()).toBe('0.9999');
    expect(quantityInMainUnit(1, ratioFrom(12, false), '12.0003').toString()).toBe('12');
    // stock bought in the main unit that is no number of pieces: only its own rounding is given up
    expect(quantityInMainUnit(100, 30, '3.334').toString()).toBe('3.3333');
  });

  it.each([24, 30, 36, 44, 60, 144, 7])('pieces of %i to a unit moved one by one add up to whole units and leave zero', ratio => {
    let stock = fin(0);
    for (let i = 0; i < ratio; i++) stock = stock.add(quantityInMainUnit(1, ratio, stock, 'in'));
    expect(stock.toString()).toBe('1');
    for (let i = 0; i < ratio; i++) {
      const used = quantityInMainUnit(1, ratio, stock, 'out');
      expect(used.subtract(quantityInMainUnit(1, ratio)).abs().greaterThan(turnedApart(ratio))).toBe(false);
      stock = stock.subtract(used);
    }
    expect(stock.toString()).toBe('0');
  });

  it.each([[1000, 10.2], [500, 10.2], [600, 10.2], [300, 10.1], [453.592, 10.1], [44, 10.01]])('a part of a piece is not rounded away: %d to a unit, %d at a time', (ratio, each) => {
    let stock = fin(0);
    for (let i = 0; i < 100; i++) stock = stock.add(quantityInMainUnit(each, ratio, stock, 'in'));
    expect(stock.subtract(fin(each).multiply(100).divide(ratio, 8)).abs().greaterThan('0.0001')).toBe(false);
    // ten used of 10.2 leave the fifth of a piece
    const part = quantityInMainUnit(10.2, ratio);
    expect(part.greaterThan(quantityInMainUnit(10, ratio, part, 'out'))).toBe(true);
  });

  it('gives the price of the other unit without loss, and refuses a second unit too large to be told apart', () => {
    expect(priceInSecondUnit(300_000_000, 30).toString()).toBe('10000000');
    expect(priceInSecondUnit(100, ratioFrom(12, false)).toString()).toBe('1200');
    expect(turnedApart(1000).toString()).toBe('0');
    expect(secondUnitProblem('عدد', 'محموله', ratioFrom(500_000, false))).toBeNull();
    expect(secondUnitProblem('عدد', 'محموله', ratioFrom(1_500_000, false))).toMatch(/حداکثر ۵۰۰٬۰۰۰/);
    expect(secondUnitProblem('گرم', 'تن', ratioFrom(1_000_000, false))).toBeNull();
  });

  it('half pieces, a voided line in between and a count keep to the pieces of the stock', () => {
    let stock = fin(0);
    const bought = Array.from({ length: 9 }, () => { const main = quantityInMainUnit(2.5, 30, stock, 'in'); stock = stock.add(main); return main; });
    stock = stock.subtract(bought[4]);
    for (let i = 0; i < 8; i++) stock = stock.subtract(quantityInMainUnit(2.5, 30, stock, 'out'));
    expect(stock.toString()).toBe('0');
    expect(quantityInMainUnit(20, 3, '6.6666', 'count').toString()).toBe('6.6666');
    expect(quantityInMainUnit(19, 3, '6.6666', 'count').toString()).toBe('6.3333');
  });

  it('reads a ratio from the side of the larger unit, and back', () => {
    expect(ratioReading(30)).toEqual({ mainIsLarger: true, count: '30' });
    const carton = ratioFrom(12, false);
    expect(ratioReading(carton)).toEqual({ mainIsLarger: false, count: '12' });
    expect(quantityInMainUnit(5, carton).toString()).toBe('60');
    // not a multiple of twelve decimals of 1/144
    expect(quantityInMainUnit(100_000, ratioFrom(144, false)).toString()).toBe('14400000');
    expect(ratioReading(0.7)).toEqual({ mainIsLarger: true, count: '0.7' });
    expect(ratioText('رشته', { unit: 'دانه', ratio: '30' })).toBe('هر رشته ۳۰ دانه');
    expect(ratioText('عدد', { unit: 'کارتن', ratio: carton })).toBe('هر کارتن ۱۲ عدد');
  });

  it('refuses the main unit again, a missing ratio and a wrong standard one', () => {
    expect(secondUnitProblem('رشته', 'دانه', 30)).toBeNull();
    expect(secondUnitProblem('رشته', '', null)).toBeNull();
    expect(secondUnitProblem('رشته', ' رشته', 30)).toMatch(/همان واحد اصلی/);
    expect(secondUnitProblem('رشته', 'دانه', null)).toMatch(/بزرگ‌تر از صفر/);
    expect(secondUnitProblem('رشته', '', 30)).toMatch(/نام واحد دوم/);
    expect(secondUnitProblem('کیلوگرم', 'گرم', 100)).toMatch(/هر کیلوگرم ۱٬۰۰۰ گرم/);
  });

  it('tells what was typed on a recorded line', () => {
    expect(enteredText({ enteredQuantity: 100, enteredUnit: 'دانه' })).toBe('۱۰۰ دانه');
    expect(enteredText({ enteredQuantity: null, enteredUnit: null })).toBeNull();
  });
});

/** The state of the stock form behind its item actions */
function stockForm(actionType: 'in' | 'out', docItems: DocItemRow[] = []) {
  const state = { docItems, unitPrice: '' as number | '', enteredUnit: '', quantity: '' as number | '', selectedItemObj: null as Item | null };
  const form = () => ({
    ...state, actionType, docType: actionType === 'in' ? 'receipt' : 'remittance', location: 'WH1', selectedItem: state.selectedItemObj ? '3' : '',
    getItemReservationSummary: (it: Item) => itemReservationSummary([], it, '', 'WH1'), selectedProjectReservedItems: [],
    setDocItems: (next: DocItemRow[] | ((prev: DocItemRow[]) => DocItemRow[])) => { state.docItems = typeof next === 'function' ? next(state.docItems) : next; },
    setSelectedItem: vi.fn(), setSelectedItemObj: (item: Item | null) => { state.selectedItemObj = item; },
    setQuantity: (v: number | '') => { state.quantity = v; }, setUnitPrice: (v: number | '') => { state.unitPrice = v; }, setEnteredUnit: (v: string) => { state.enteredUnit = v; },
  }) as unknown as StockDocumentForm;
  return { state, actions: () => createStockDocumentItemActions(form(), [BEADS]) };
}

describe('unit of a line in the stock form', () => {
  it('a price the form filled in follows the unit, a typed one stays', () => {
    const { state, actions } = stockForm('in');
    actions().handleItemSelect('3', BEADS);
    expect(state.unitPrice).toBe(3000);
    actions().handleUnitSelect('دانه');
    expect(state).toMatchObject({ unitPrice: 100, enteredUnit: 'دانه' });
    state.unitPrice = 101;
    actions().handleUnitSelect('');
    expect(state.unitPrice).toBe(101);
    state.quantity = 90;
    state.enteredUnit = 'دانه';
    actions().handleAddItem();
    expect(state.docItems).toEqual([{ item: BEADS, quantity: 90, unitPrice: 101, enteredUnit: 'دانه' }]);
  });

  it('the exit limit is read in the main unit: all of the stock goes, one bead more does not', () => {
    const { state, actions } = stockForm('out');
    const add = (quantity: number, enteredUnit: string) => { Object.assign(state, { selectedItemObj: BEADS, quantity, enteredUnit }); actions().handleAddItem(); };
    add(101, 'دانه');
    expect(state.docItems).toEqual([]);
    expect(vi.mocked(toast.error)).toHaveBeenCalledTimes(1);
    add(60, 'دانه');
    add(40, 'دانه');
    expect(state.docItems).toMatchObject([{ quantity: 100, enteredUnit: 'دانه' }]);
    // the same item in the other unit is not added up
    add(1, '');
    expect(state.docItems).toHaveLength(1);
    expect(vi.mocked(toast.error).mock.calls.at(-1)?.[0]).toContain('با واحد «دانه»');
    // a hundred strings are not there
    actions().handleUpdateItemUnit(0, '');
    expect(state.docItems[0].enteredUnit).toBe('دانه');
    actions().handleUpdateItemQty(0, 3);
    actions().handleUpdateItemUnit(0, '');
    expect(state.docItems[0]).toMatchObject({ quantity: 3, enteredUnit: undefined });
  });

  it('the row offers the two units and says how much of the main one it is; an item without a second unit shows its unit', () => {
    const onUpdateItemUnit = vi.fn();
    const plain = { ...BEADS, id: 4, name: 'سیم', unit: 'متر', secondUnit: null, secondUnitRatio: null } as Item;
    render(<DocItemsTable docItems={[{ item: BEADS, quantity: 60, unitPrice: 100, enteredUnit: 'دانه' }, { item: plain, quantity: 1, unitPrice: 5 }]} actionType="in" currencyLabel="IRR" totalSum={6005}
      getItemReservationSummary={() => ({ reservedForSelectedProject: 0, reservedForOtherProjects: 0 })} onUpdateItemQty={vi.fn()} onUpdateItemPrice={vi.fn()} onRemove={vi.fn()} onUpdateItemUnit={onUpdateItemUnit} docType="receipt" />);
    expect(screen.getByText('برابر ۲ رشته')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: 'واحد مقدار مهره' }), { target: { value: '' } });
    expect(onUpdateItemUnit).toHaveBeenCalledWith(0, '');
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
  });

  it('sends the typed quantity and price with their unit and ratio', async () => {
    const noop = vi.fn();
    const setters = Object.fromEntries(['setIsSaving', 'setDocItems', 'setReturnVatPercent', 'setBuyerName', 'setReceiverPersonnelId', 'setSelectedSupplierObj', 'setNotes', 'setDueDate', 'setSelectedItem', 'setSelectedItemObj',
      'setUnitPrice', 'setQuantity', 'setSelectedProjectId', 'setSelectedProjectObj', 'setAttachments', 'setCurrency', 'setExchangeRate', 'changeReturnInvoiceRef', 'fetchNextRef'].map(name => [name, noop]));
    const form = {
      ...setters, actionType: 'out', docType: 'remittance', refNumber: 'RM-1', date: '1405/07/11', location: 'WH1', buyerName: 'گیرنده', currency: 'IRR', exchangeRate: 0, returnInvoiceId: null, notes: '',
      attachments: [], selectedProjectId: '', selectedProjectObj: null, docItems: [{ item: BEADS, quantity: 100, unitPrice: 0, enteredUnit: 'دانه' }, { item: { ...BEADS, id: 5 }, quantity: 2, unitPrice: 0 }],
      getItemReservationSummary: (it: Item) => itemReservationSummary([], it, '', 'WH1'),
    } as unknown as StockDocumentForm;
    const refData = { warehouses: [{ id: 1, name: 'WH', code: 'WH1' }], reservedRead: { known: true }, warehousesRead: { known: true } } as unknown as StockDocumentReferenceData;
    const { result } = renderHook(() => useStockDocumentSubmit(form, refData, { id: 1, username: 'u' } as User), { wrapper: QueryWrapper });
    await act(async () => { await result.current.handleSubmit({ preventDefault: noop } as unknown as React.FormEvent); });
    expect(sent('/documents')[0].items).toEqual([{ itemId: 3, quantity: 100, unit_price: 0, enteredUnit: 'دانه', enteredRatio: '30' }, { itemId: 5, quantity: 2, unit_price: 0 }]);
  });
});

describe('a count in the second unit', () => {
  const row = { id: 3, code: 'RM-3', name: 'مهره', category: '', unit: 'رشته', secondUnit: 'دانه', secondUnitRatio: 30, system_stock_computed: 3.3333 };

  it('has no difference when it agrees, and is sent as it was typed', () => {
    const agreed = { ...row, physical_stock: '۱۰۰', enteredUnit: 'دانه' };
    expect(summarizeAudit([agreed])).toMatchObject({ matched: 1, surplus: 0, shortage: 0 });
    expect(fin(summarizeAudit([{ ...agreed, physical_stock: '70' }]).shortageQty).round(4).toNumber()).toBe(1);
    expect(buildAuditPayload([agreed], { location: 'WH1', notes: '', user: null }).items).toEqual([{ itemId: 3, system_stock: 3.3333, physical_stock: 100, quantity: 100, location: 'WH1', enteredUnit: 'دانه', enteredRatio: '30' }]);
  });

  it('the unit can be chosen before the count and is kept in the review', async () => {
    const { result } = renderHook(() => useAuditSheet({ source: sheetSource([row]), selectedLocation: 'WH1', locationLabel: 'WH', nextRef: '1', user: null, onLocationChange: vi.fn() }), { wrapper: QueryWrapper });
    act(() => result.current.handleCountUnitChange(3, 'دانه'));
    expect(result.current.auditedItemsMap).toEqual({});
    act(() => result.current.handlePhysicalChange(3, '100'));
    expect(result.current.auditedItemsMap[3]).toMatchObject({ physical_stock: '100', enteredUnit: 'دانه' });
    act(() => result.current.handleFinishCount());
    await waitFor(() => expect(result.current.reviewing).toBe(true));
    expect(result.current.filteredItems[0]).toMatchObject({ physical_stock: '100', enteredUnit: 'دانه', system_stock_computed: 3.3333 });
    act(() => result.current.handleSubmitAudit());
    expect(result.current.pendingAuditSummary).toMatchObject({ matched: 1, surplus: 0, shortage: 0 });
  });
});

describe('second unit in the item form', () => {
  const open = (item: Partial<Item>) => render(<ItemFormModal isOpen onClose={vi.fn()} editingItem={{ id: 5, version: 3, type: 'raw_material', name: 'مهره', code: 'RM-005', unit: 'عدد', current_stock: 0, ...item } as unknown as Item} allCategories={[]} type="raw_material" />, { wrapper: QueryWrapper });
  const submit = () => fireEvent.submit(screen.getByRole('dialog').querySelector('form') as HTMLFormElement);

  it('sends the ratio of a larger second unit, and an empty one clears it', async () => {
    open({ secondUnit: null, secondUnitRatio: null });
    expect(screen.queryByLabelText('نسبت دو واحد')).toBeNull();
    fireEvent.change(screen.getByLabelText('واحد دوم (اختیاری)'), { target: { value: 'کارتن' } });
    submit();
    expect(sent('/items/5')).toEqual([]);
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain('نسبت «کارتن»');
    fireEvent.change(screen.getByLabelText('کدام واحد بزرگ‌تر است'), { target: { value: 'second' } });
    fireEvent.change(screen.getByLabelText('نسبت دو واحد'), { target: { value: '12' } });
    submit();
    await waitFor(() => expect(sent('/items/5')).toMatchObject([{ second_unit: 'کارتن', second_unit_ratio: '0.083333333333' }]));
    cleanup();
    open({ secondUnit: 'کارتن', secondUnitRatio: 0.083333333333 });
    expect(screen.getByLabelText<HTMLInputElement>('نسبت دو واحد').value).toBe('۱۲');
    fireEvent.change(screen.getByLabelText('واحد دوم (اختیاری)'), { target: { value: '' } });
    submit();
    await waitFor(() => expect(sent('/items/5')[1]).toMatchObject({ second_unit: '', second_unit_ratio: null }));
  });

  it('knows the ratio of gram and kilogram, and says nothing of a unit it was not given', async () => {
    open({ unit: 'کیلوگرم', secondUnit: 'گرم', secondUnitRatio: 1000 });
    expect(screen.getByText('هر کیلوگرم ۱٬۰۰۰ گرم')).toBeTruthy();
    submit();
    await waitFor(() => expect(sent('/items/5')).toMatchObject([{ second_unit: 'گرم', second_unit_ratio: '1000' }]));
    cleanup();
    open({});
    submit();
    await waitFor(() => expect(sent('/items/5')).toHaveLength(2));
    expect(sent('/items/5')[1]).not.toHaveProperty('second_unit');
  });
});
