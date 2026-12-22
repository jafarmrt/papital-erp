import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { ItemImportRowOutcome } from '../../components/excel/ItemImportRowOutcome';
import { ItemImportSummary } from '../../components/excel/ItemImportSummary';
import { changedParts } from '../../components/common/ImportChangeLine';
import { validateExcelRows } from '../../components/excel/excelImportValidation';
import type { PreviewRow } from '../../components/excel/types';
import { previewRowProblems, useItemImportPreview } from '../../components/excel/useItemImportPreview';
import { ITEM_EXPORT_STAMP_COLUMN, ITEM_REORDER_POINT_COLUMN, warehouseStockColumn } from '../../lib/items/itemExcelColumns';
import { itemImportPreviewCounts, itemImportValueText, type ItemImportPreview, type ItemImportPreviewRow } from '../../lib/items/itemImportPreview';
import { nearestCategory } from '../../lib/items/nearestCategory';
import { cellDecision, itemExportStamp, itemFieldText, priceText, quantityText, readItemExportStamp } from '../../services/items/itemExportStamp';

const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('../../api', async original => ({ ...await original<object>(), fetchJson }));

afterEach(cleanup);

const serverRow = (over: Partial<ItemImportPreviewRow>): ItemImportPreviewRow => ({
  row: 2, code: 'A-1', name: 'item', action: 'none', changes: [], errors: [], notes: [], stockIgnored: false, fingerprint: 'f', ...over,
});
const windowRow = (over: Partial<PreviewRow> = {}): PreviewRow => ({
  index: 0, sheetRow: 2, code: 'A-1', name: 'item', category: '', type: 'product', expectedPrefix: '', raw: {}, issues: [],
  hasPrefixMismatch: false, isDuplicateInBatch: false, isDuplicateInDb: false, hasCellError: false, ...over,
});
const previewOf = (...rows: ItemImportPreviewRow[]): ItemImportPreview => ({ rows, unstampedRows: 0 });

describe('the mark of an exported item row (v12 full review, package 5)', () => {
  const item = { id: 7, code: 'A-7', name: 'item', unit: 'عدد', reorderPoint: 2, weightedAverageCost: '1500.5000', collections: ['بهار', 'ماه'], designYear: 1405 };
  const stamp = itemExportStamp({ item, total: 7, stock: [{ code: 'main', column: 'موجودی انبار اصلی', quantity: 5 }, { code: 'shop', column: 'موجودی فروشگاه', quantity: 2 }], prices: [{ title: 'قیمت فروشگاه', price: '900', currency: 'IRR' }] }, '2026-12-22T10:00:00.000Z');
  const base = () => {
    const read = readItemExportStamp({ [ITEM_EXPORT_STAMP_COLUMN]: stamp });
    if (!read || read === 'broken') throw new Error('unreadable mark');
    return read;
  };

  it('tells an untouched cell, a change by the user, a change in the app and a change by both apart', () => {
    const exported = base().stock('main');
    expect(cellDecision(quantityText(5), quantityText(5), exported)).toBe('same');
    expect(cellDecision(quantityText(5), quantityText(3), exported)).toBe('kept');
    expect(cellDecision(quantityText(8), quantityText(5), exported)).toBe('set');
    expect(cellDecision(quantityText(8), quantityText(3), exported)).toBe('conflict');
    expect(cellDecision(quantityText(8), quantityText(3), null)).toBe('set');
  });

  it('reads one value the same from the item and from the file', () => {
    expect(itemFieldText('weightedAverageCost', '1500.5')).toBe(itemFieldText('weightedAverageCost', '1500.5000'));
    expect(itemFieldText('productDescription', 'a\r\nb ')).toBe(itemFieldText('productDescription', 'a\nb'));
    expect(cellDecision(itemFieldText('collections', ['بهار', 'ماه']), 'other', base().field('collections'))).toBe('kept');
    expect(cellDecision(itemFieldText('color', ''), 'red', base().field('color'))).toBe('kept');
  });

  it('a warehouse opened after the export held nothing; a changed mark is not read', () => {
    expect(cellDecision(quantityText(0), quantityText(4), base().stock('later'))).toBe('kept');
    expect(readItemExportStamp({})).toBeNull();
    for (const text of ['7', stamp.replace('v1|7', 'v2|7'), stamp.slice(0, -1), `${stamp}ab`]) expect(readItemExportStamp({ [ITEM_EXPORT_STAMP_COLUMN]: text })).toBe('broken');
  });
});

describe('the mark of a row and what older data holds', () => {
  const state = (prices: Array<{ title: string; price: string; currency: string | null }>) =>
    itemExportStamp({ item: { id: 7, code: ' A-7 ', reorderPoint: null }, total: 5, stock: [{ code: 'w1', column: 'موجودی انبار قدیم', quantity: 5 }], prices }, 't');
  const read = (stamp: string) => readItemExportStamp({ [ITEM_EXPORT_STAMP_COLUMN]: stamp }) as Exclude<ReturnType<typeof readItemExportStamp>, null | 'broken'>;

  it('knows the code and the warehouse of each column it was exported with', () => {
    const base = read(state([]));
    expect([base.hasCode('A-7'), base.hasCode('A-8')]).toEqual([true, false]);
    expect([base.stockColumn('موجودی انبار قدیم')?.isOf('w1'), base.stockColumn('موجودی انبار قدیم')?.holds(5), base.stockColumn('موجودی انبار تازه')]).toEqual([true, true, null]);
    expect([base.knowsWarehouse('w1'), base.knowsWarehouse('w2')]).toEqual([true, false]);
  });

  it('a missing number is the 0 the export writes, and of several prices the newest is the shown one', () => {
    const base = read(state([{ title: 'عمده', price: '900', currency: 'usd' }, { title: 'عمده', price: '950.5000', currency: 'usd' }]));
    expect(cellDecision(itemFieldText('reorderPoint', 0), 'other', base.field('reorderPoint'))).toBe('kept');
    expect(cellDecision(priceText(950.5, 'USD'), 'other', base.price('عمده'))).toBe('kept');
    expect(cellDecision(priceText(900, 'USD'), 'other', base.price('عمده'))).toBe('conflict');
  });

  it('two warehouses of one name have columns of their own', () => {
    const all = [{ code: 'w1', name: 'فروشگاه' }, { code: 'w2', name: 'فروشگاه ' }, { code: 'w3', name: 'کارگاه' }];
    expect(all.map(w => warehouseStockColumn(w, all))).toEqual(['موجودی انبار فروشگاه (w1)', 'موجودی انبار فروشگاه (w2)', 'موجودی انبار کارگاه']);
  });
});

describe('the check of the rows in the window', () => {
  const check = (raw: Record<string, unknown>) => validateExcelRows(
    [{ index: 0, sheetRow: 2, raw, code: 'OLD-1', name: 'یکتا', category: '', type: '' }], [], [{ id: 7, code: 'NEW-1', name: 'یکتا' }] as never,
  )[0];

  it('a file from before a change of the code is left to the server; without the mark the same name is a duplicate', () => {
    expect(check({ [ITEM_EXPORT_STAMP_COLUMN]: 'v1|7|t|x|y|' }).isDuplicateInDb).toBe(false);
    expect(check({ [ITEM_EXPORT_STAMP_COLUMN]: 'v1|8|t|x|y|' }).isDuplicateInDb).toBe(true);
    expect(check({}).isDuplicateInDb).toBe(true);
  });

  it('no rule of a new item, and nothing only the server can tell, stops an exported row of a live item', () => {
    const cells = { 'موجودی کل': 5, [ITEM_REORDER_POINT_COLUMN]: -2 };
    expect(check({ ...cells, [ITEM_EXPORT_STAMP_COLUMN]: 'v1|7|t|x|y|' })).toMatchObject({ hasPrefixMismatch: false, hasCellError: false, issues: [] });
    expect(check({ ...cells, [ITEM_EXPORT_STAMP_COLUMN]: 'v1|8|t|x|y|' })).toMatchObject({ hasPrefixMismatch: true, hasCellError: true });
  });

  it('a negative reorder point or weight is refused', () => {
    expect(check({ [ITEM_REORDER_POINT_COLUMN]: -1 }).hasCellError).toBe(true);
    expect(check({ 'وزن': '-۲' }).hasCellError).toBe(true);
    expect(check({ 'وزن': '۲' }).hasCellError).toBe(false);
  });
});

describe('a change inside a long text', () => {
  it('cuts both texts around the first difference', () => {
    const start = 'الف'.repeat(40);
    const [from, to] = changedParts(`${start} قرمز و باقی متن بلند است`, `${start} آبی`);
    expect(from).toContain('قرمز');
    expect(to).toContain('آبی');
    expect(from.length).toBeLessThan(70);
    expect(changedParts('قرمز', 'آبی')).toEqual(['قرمز', 'آبی']);
    expect(changedParts('', 'ب'.repeat(80))[1]).toBe(`${'ب'.repeat(60)}…`);
  });
});

describe('the nearest category of an unknown name', () => {
  const known = ['گردنبند', 'مهره‌ها', 'دستبند', 'نخ'];
  it('is a name one slip away, and nothing for a word of its own', () => {
    const slips: Array<[string, string | null]> = [['گردنبندد', 'گردنبند'], ['مهره هاا', 'مهره‌ها'], ['دست بند', 'دستبند'], ['نح', 'نخ'], ['انگشتر', null], ['', null]];
    for (const [name, nearest] of slips) expect(nearestCategory(name, known)).toBe(nearest);
  });
});

describe('the preview of the item Excel window', () => {
  it('shows the old and the new value, and an empty one by name', () => {
    render(<ItemImportRowOutcome asking={false} blocked={false} problems={[]} server={serverRow({ action: 'update', changes: [
      { kind: 'stock', label: 'موجودی انبار اصلی', numeric: true, from: { value: '7' }, to: { value: '10.5' } },
      { kind: 'field', label: 'رنگ', from: { value: '' }, to: { value: 'آبی' } },
    ] })} />);
    const lines = screen.getAllByRole('listitem').map(li => li.textContent);
    expect(lines).toEqual(['موجودی انبار اصلی: از ۷ به ۱۰٫۵', 'رنگ: از خالی به آبی']);
    expect(itemImportValueText({ value: '1200000', currency: 'IRR' }, true)).toBe('۱٬۲۰۰٬۰۰۰ ریال');
  });

  it('a row the window refuses shows no change of the server and only its own words', () => {
    const blocked = windowRow({ hasPrefixMismatch: true, issues: ['کد نادرست'] });
    const server = serverRow({ action: 'update', errors: ['server words'], changes: [{ kind: 'field', label: 'رنگ', from: null, to: { value: 'آبی' } }] });
    expect(previewRowProblems(blocked, server)).toEqual(['کد نادرست']);
    expect(previewRowProblems(windowRow({ issues: ['window words'] }), server)).toEqual(['server words']);
    render(<ItemImportRowOutcome asking={false} blocked problems={['کد نادرست']} server={server} />);
    expect(screen.queryByRole('listitem')).toBeNull();
    expect(screen.getByText('ثبت نمی‌شود')).toBeTruthy();
  });

  it('counts the rows by what they do', () => {
    const stock = { kind: 'stock', label: 's', numeric: true, from: { value: '1' }, to: { value: '2' } } as const;
    expect(itemImportPreviewCounts(previewOf(
      serverRow({ action: 'create', changes: [stock] }), serverRow({ action: 'update', changes: [stock] }), serverRow({ stockIgnored: true }), serverRow({ action: 'refused' }),
    ))).toEqual({ created: 1, updated: 1, unchanged: 1, refused: 1, writing: 2, stockItems: 1, stockIgnored: 1 });
  });

  it('the stock tick needs the permission of a stock count', () => {
    const summary = (canCountStock: boolean) => (
      <ItemImportSummary totalRows={1} problemCount={0} preview={{ rows: [serverRow({ stockIgnored: true })], unstampedRows: 1 }} previewError={null} onRetry={() => {}}
        counts={itemImportPreviewCounts(previewOf(serverRow({ stockIgnored: true })))} applyStock={false} onApplyStockChange={() => {}} canCountStock={canCountStock} />
    );
    const { rerender } = render(summary(true));
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(false);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    rerender(summary(false));
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
  });
});

describe('asking the server for the preview', () => {
  beforeEach(() => { vi.useFakeTimers(); fetchJson.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });
  const settle = () => act(() => vi.advanceTimersByTimeAsync(500));

  it('an edit or the stock tick drops the shown answer until the new one is there', async () => {
    fetchJson.mockImplementation(async (_url: string, options: { body: string }) => previewOf(serverRow({ name: JSON.parse(options.body).applyStock ? 'with stock' : 'without' })));
    const first = [windowRow()];
    const { result, rerender } = renderHook(({ rows, tick }) => useItemImportPreview(rows, 'all', tick, true), { initialProps: { rows: first, tick: false } });
    expect(result.current.preview).toBeNull();
    await settle();
    expect(result.current.preview?.rows[0].name).toBe('without');
    rerender({ rows: first, tick: true });
    expect(result.current.preview).toBeNull();
    await settle();
    expect(result.current.preview?.rows[0].name).toBe('with stock');
    rerender({ rows: [windowRow({ name: 'edited' })], tick: true });
    expect(result.current.preview).toBeNull();
    await settle();
    expect(JSON.parse(fetchJson.mock.calls.at(-1)?.[1].body).rows).toEqual([{ 'کد کالا': 'A-1', 'نام محصول': 'edited', 'دسته‌بندی': '' }]);
  });

  it('a lost connection is told without saying that something may be saved, and the rows go with their numbers in the sheet', async () => {
    fetchJson.mockRejectedValueOnce(Object.assign(new Error('may have been saved'), { code: 'NETWORK_ERROR' }));
    const rows = [windowRow({ sheetRow: 5 })];
    const { result } = renderHook(() => useItemImportPreview(rows, 'all', false, true));
    await settle();
    expect(result.current.previewError).toContain('چیزی ثبت نشده است');
    expect(JSON.parse(fetchJson.mock.calls[0][1].body).rowNumbers).toEqual([5]);
  });

  it('a failed question is told and asked again on demand', async () => {
    fetchJson.mockRejectedValueOnce(new Error('no answer')).mockResolvedValueOnce(previewOf(serverRow({})));
    const rows = [windowRow()];
    const { result } = renderHook(() => useItemImportPreview(rows, 'all', false, true));
    await settle();
    expect(result.current.previewError).toBe('no answer');
    act(() => result.current.retryPreview());
    expect(result.current.previewError).toBeNull();
    await settle();
    expect(result.current.preview?.rows).toHaveLength(1);
  });
});
