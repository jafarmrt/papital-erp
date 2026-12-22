import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { ItemImportRowOutcome } from '../../components/excel/ItemImportRowOutcome';
import { ItemImportSummary } from '../../components/excel/ItemImportSummary';
import type { PreviewRow } from '../../components/excel/types';
import { previewRowProblems, useItemImportPreview } from '../../components/excel/useItemImportPreview';
import { ITEM_EXPORT_STAMP_COLUMN } from '../../lib/items/itemExcelColumns';
import { itemImportPreviewCounts, itemImportValueText, type ItemImportPreview, type ItemImportPreviewRow } from '../../lib/items/itemImportPreview';
import { nearestCategory } from '../../lib/items/nearestCategory';
import { cellDecision, itemExportStamp, itemFieldText, quantityText, readItemExportStamp } from '../../services/items/itemExportStamp';

const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('../../api', async original => ({ ...await original<object>(), fetchJson }));

afterEach(cleanup);

const serverRow = (over: Partial<ItemImportPreviewRow>): ItemImportPreviewRow => ({
  row: 2, code: 'A-1', name: 'item', action: 'none', changes: [], errors: [], notes: [], stockIgnored: false, fingerprint: 'f', ...over,
});
const windowRow = (over: Partial<PreviewRow> = {}): PreviewRow => ({
  index: 0, code: 'A-1', name: 'item', category: '', type: 'product', expectedPrefix: '', raw: {}, issues: [],
  hasPrefixMismatch: false, isDuplicateInBatch: false, isDuplicateInDb: false, hasCellError: false, ...over,
});
const previewOf = (...rows: ItemImportPreviewRow[]): ItemImportPreview => ({ rows, unstampedRows: 0 });

describe('the mark of an exported item row (v12 full review, package 5)', () => {
  const item = { id: 7, name: 'item', unit: 'عدد', reorderPoint: 2, weightedAverageCost: '1500.5000', collections: ['بهار', 'ماه'], designYear: 1405 };
  const stamp = itemExportStamp({ item, total: 7, stock: { main: 5, shop: 2 }, prices: [{ title: 'قیمت فروشگاه', price: '900', currency: 'IRR' }] }, '2026-12-22T10:00:00.000Z');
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

describe('the nearest category of an unknown name', () => {
  const known = ['گردنبند', 'مهره‌ها', 'دستبند', 'نخ'];
  it.each([['گردنبندد', 'گردنبند'], ['مهره هاا', 'مهره‌ها'], ['دست بند', 'دستبند'], ['نح', 'نخ'], ['انگشتر', null], ['', null]])('%s', (name, nearest) => {
    expect(nearestCategory(name, known)).toBe(nearest);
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
