import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { Item, ProductionProject, ProjectInventoryControlItemResult, ProjectInventoryControlSectionData, ProjectProductItem, PurchaseListItem } from '../../types';
import { buildConsolidatedPurchaseList, buildSectionPurchaseList, projectShortages, purchaseQtyInUnit, purchaseQtyOf } from '../../components/project/projectPurchaseList';
import { buildMaterialAvailabilityView, type MaterialAvailabilityItem } from '../../lib/projects/materialAvailability';
import { quantityInUnit, sameUnit, standardUnitRate } from '../../lib/units/standardUnits';
import { rowConvertedQty } from '../../lib/projects/materialQuantity';
import { QueryWrapper } from './helpers/queryWrapper';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({}), useHasPermission: () => false, useHasAnyPermission: () => false }));
vi.mock('../../hooks/useEntitySelectors', () => ({ useSupplierSelectOptions: () => ({ suppliers: [], isLoading: false }) }));
vi.mock('react-hot-toast', () => ({ toast: { success: vi.fn(), error: vi.fn() }, default: { success: vi.fn(), error: vi.fn() } }));
const fetchJson = vi.fn(async (url: string, _opts?: { body?: string }): Promise<unknown> => (url.includes('/requisitions') ? { success: true, data: { id: 9, code: 'PR-9' } } : []));
vi.mock('../../api', () => ({ fetchJson: (url: string, opts?: { body?: string }) => fetchJson(url, opts) }));

import { toast } from 'react-hot-toast';
import { CreatePurchaseOrderModal } from '../../components/project/CreatePurchaseOrderModal';
import { useProjectInventory } from '../../hooks/useProjectInventory';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

type Row = Partial<ProjectInventoryControlItemResult>;
const CLAY = { id: 1, code: 'CL-1', name: 'خاک', unit: 'کیلوگرم', category: 'مواد', current_stock: 0, weightedAverageCost: 500 } as unknown as Item;
const clay = (row: Row): ProjectInventoryControlItemResult => ({ itemId: `m${Math.random()}`, itemCode: 'CL-1', name: 'خاک', unit: 'گرم', status: 'needs_procurement', ...row });
const inKg = (requiredQty: number, extra: Row = {}): Row => ({ requiredQty, convertedUnit: 'کیلوگرم', conversionRate: 1000, convertedQty: Math.round(requiredQty / 100) / 10, ...extra });
const whole = (...rows: Row[]): ProjectInventoryControlSectionData[] => [{ id: 's', title: 'بدنه', checkType: 'global', globalItems: rows.map(clay) }] as unknown as ProjectInventoryControlSectionData[];
const perProduct = (row: Row): ProjectInventoryControlSectionData[] => [{ id: 'p', title: 'کد به کد', checkType: 'per_item', perItemResults: { p1: { a: clay(row) } } }] as unknown as ProjectInventoryControlSectionData[];
const PRODUCTS = [{ id: 'p1', item_name: 'کاسه', quantity: 10 }] as unknown as ProjectProductItem[];

const viewOf = (sections: ProjectInventoryControlSectionData[], items: Item[], figures: Partial<MaterialAvailabilityItem> = {}) => buildMaterialAvailabilityView({
  sections, products: PRODUCTS, manualPurchaseItems: [], stockItems: items, status: 'ready',
  report: { projectId: 1, items: items.map(i => ({ itemId: i.id, stock: 0, reservedByOthers: 0, issuedToProject: 0, freeForProject: 0, ...figures })) },
});
const listOf = (sections: ProjectInventoryControlSectionData[], items: Item[] = [CLAY]) => buildConsolidatedPurchaseList(sections, PRODUCTS, items, []);

// v12 full review, package 5: units and quantities of the project's purchase list
describe('units with a fixed size', () => {
  it('knows weight, length and volume, in any spelling, and nothing else', () => {
    expect(standardUnitRate('گرم', 'کیلوگرم')).toBe(1000);
    expect(standardUnitRate('کیلوگرم', 'گرم')).toBe(0.001);
    expect(standardUnitRate('سانتی متر', 'متر')).toBe(100);
    expect(quantityInUnit(40, 'گرم', 'كيلو گرم')).toBe(0.04);
    expect(quantityInUnit(2.5, 'لیتر', 'میلی‌لیتر')).toBe(2500);
    expect(sameUnit('كيلوگرم', 'kg')).toBe(true);
    for (const [from, to] of [['گرم', 'متر'], ['ریسه', 'متر'], ['عدد', 'بسته']]) expect(quantityInUnit(1, from, to)).toBeNull();
    expect(quantityInUnit(3, 'ریسه', ' ریسه ')).toBe(3);
  });
});

describe('final purchase list of a project: converted quantities', () => {
  it('counts a converted row once, in a whole-order section and in a per-product one', () => {
    for (const sections of [whole(inKg(1000)), perProduct(inKg(1000)), perProduct(inKg(1000, { qtyPerUnit: 100 }))]) {
      const [line, ...rest] = listOf(sections);
      expect(rest).toEqual([]);
      expect(line).toMatchObject({ totalRequiredQty: 1000, unit: 'گرم', toPurchaseQty: 1000, convertedRequiredQty: 1, convertedToPurchaseQty: 1, convertedUnit: 'کیلوگرم', conversionRate: 1000 });
    }
  });

  it('keeps 40 grams as 0.04 kilograms, also when nobody pressed the conversion', () => {
    for (const row of [inKg(40), { requiredQty: 40 }]) {
      expect(purchaseQtyOf(listOf(whole(row))[0])).toEqual({ qty: 0.04, unit: 'کیلوگرم' });
    }
    expect(rowConvertedQty({ conversionRate: 1000, convertedQty: 0.1 }, 40)).toBe(0.04);
  });

  it('adds a converted row and a row in the item unit of one material', () => {
    const lines = listOf(whole(inKg(1000), { requiredQty: 3, unit: 'کیلوگرم' }));
    expect(lines).toHaveLength(1);
    expect(purchaseQtyOf(lines[0])).toEqual({ qty: 4, unit: 'کیلوگرم' });
    expect(lines[0]).toMatchObject({ totalRequiredQty: 4, unit: 'کیلوگرم' });
  });

  it('takes the stock off in the item unit, never kilograms off grams', () => {
    const stocked = { ...CLAY, current_stock: 0.5 } as Item;
    expect(listOf(whole(inKg(1000)), [stocked])[0]).toMatchObject({ warehouseStockQty: 0.5, warehouseUnit: 'کیلوگرم', convertedToPurchaseQty: 0.5, toPurchaseQty: 500 });
    const figures = { stock: 1, reservedByOthers: 0.8, issuedToProject: 0.1 };
    const sections = whole(inKg(1000));
    expect(purchaseQtyOf(buildConsolidatedPurchaseList(sections, PRODUCTS, [stocked], [], viewOf(sections, [stocked], figures))[0])).toEqual({ qty: 0.7, unit: 'کیلوگرم' });
  });

  it('leaves a need in a unit without a known size on its own line, without taking stock off it', () => {
    const beads = { id: 2, code: 'BD-1', name: 'مهره', unit: 'عدد', current_stock: 5 } as unknown as Item;
    const lines = listOf(whole({ itemCode: 'BD-1', name: 'مهره', unit: 'ریسه', requiredQty: 2 }, { itemCode: 'BD-1', name: 'مهره', unit: 'عدد', requiredQty: 30 }), [beads]);
    expect(lines.map(l => [purchaseQtyOf(l).qty, purchaseQtyOf(l).unit])).toEqual([[2, 'ریسه'], [25, 'عدد']]);
    expect(new Set(lines.map(l => l.id)).size).toBe(2);
    expect(purchaseQtyInUnit(lines[0], 'عدد')).toBeNull();
  });

  it('asks for the same quantity as the order button of the section', () => {
    for (const rows of [[inKg(1000)], [{ requiredQty: 40 }], [inKg(1000), { requiredQty: 3, unit: 'کیلوگرم' }], [inKg(1000), { requiredQty: 40 }]]) {
      const sections = whole(...rows);
      const view = viewOf(sections, [CLAY], { stock: 0.01 });
      const all = buildConsolidatedPurchaseList(sections, PRODUCTS, [CLAY], [], view).map(purchaseQtyOf);
      expect(all).toHaveLength(1);
      expect(buildSectionPurchaseList(sections[0], 0, [CLAY], view).map(purchaseQtyOf)).toEqual(all);
    }
  });

  it('gives a section what the project still lacks when two sections share the free stock', () => {
    const sections = [...whole({ requiredQty: 500 }), ...whole({ requiredQty: 500 }).map(sec => ({ ...sec, id: 's2' }))];
    const view = viewOf(sections, [CLAY], { stock: 0.6, freeForProject: 0.6 });
    expect(buildConsolidatedPurchaseList(sections, PRODUCTS, [CLAY], [], view).map(purchaseQtyOf)).toEqual([{ qty: 0.4, unit: 'کیلوگرم' }]);
    const lacking = projectShortages(sections, PRODUCTS, [CLAY], view);
    expect(sections.map((sec, i) => buildSectionPurchaseList(sec, i, [CLAY], view, lacking).map(purchaseQtyOf))).toEqual([[{ qty: 0.4, unit: 'کیلوگرم' }], [{ qty: 0.4, unit: 'کیلوگرم' }]]);
  });

  it('orders nothing for a section when the project does not lack the item, also in a unit without a known size', () => {
    const beads = { id: 2, code: 'BD-1', name: 'مهره', unit: 'عدد', current_stock: 500 } as unknown as Item;
    const sections = whole({ itemCode: 'BD-1', name: 'مهره', unit: 'ریسه', requiredQty: 2, status: 'available' });
    const view = viewOf(sections, [beads], { stock: 500, freeForProject: 500 });
    expect(buildConsolidatedPurchaseList(sections, PRODUCTS, [beads], [], view)).toEqual([]);
    expect(buildSectionPurchaseList(sections[0], 0, [beads], view, projectShortages(sections, PRODUCTS, [beads], view))).toEqual([]);
  });
});

const PROJECT = { id: 5, project_code: 'PRJ-5', title: 'سفارش' } as unknown as ProductionProject;
const manual = (extra: Partial<PurchaseListItem>): PurchaseListItem => ({
  id: 'manual_1', itemCode: '', itemName: 'خاک', category: 'اقلام دستی', unit: 'گرم', totalRequiredQty: 40, warehouseStockQty: 0, toPurchaseQty: 40, ...extra,
});
const openModal = (lines: PurchaseListItem[], items: Item[]) => {
  render(<CreatePurchaseOrderModal isOpen onClose={vi.fn()} project={PROJECT} purchaseList={lines} warehouseItems={items} onOrderCreated={vi.fn()} />, { wrapper: QueryWrapper });
  return within(screen.getByRole('dialog'));
};
const submit = () => fireEvent.submit(screen.getByRole('dialog').querySelector('form') as HTMLFormElement);
const sentRows = () => {
  const call = fetchJson.mock.calls.find(([url]) => url === '/api/procurement/requisitions');
  return call ? (JSON.parse(call[1]?.body ?? '{}') as { items: Array<{ requestedQty: number; unit: string }> }).items : null;
};

describe('order window of a project: the item unit', () => {
  it('sends the quantity in the item unit and shows the need of the project beside it', async () => {
    const dialog = openModal([manual({})], [CLAY]);
    expect(dialog.getByText('نیاز پروژه ۴۰ گرم است')).toBeTruthy();
    submit();
    await waitFor(() => expect(sentRows()).toMatchObject([{ requestedQty: 0.04, unit: 'کیلوگرم' }]));
  });

  it('warns about a stored rate that contradicts the size of the two units', () => {
    const wrongRate = openModal(listOf(whole({ requiredQty: 40, convertedUnit: 'کیلوگرم', conversionRate: 1, convertedQty: 40 })), [CLAY]);
    expect(wrongRate.getByText(/۴۰ گرم برابر ۰٫۰۴ کیلوگرم است/)).toBeTruthy();
    cleanup();
    expect(openModal(listOf(whole(inKg(40))), [CLAY]).queryByText(/برابر/)).toBeNull();
    cleanup();
    // the order button of the section opens the same window with the same line
    const sections = whole({ requiredQty: 40, convertedUnit: 'کیلوگرم', conversionRate: 1, convertedQty: 40 });
    const view = viewOf(sections, [CLAY]);
    const fromSection = openModal(buildSectionPurchaseList(sections[0], 0, [CLAY], view, projectShortages(sections, PRODUCTS, [CLAY], view)), [CLAY]);
    expect(fromSection.getByText(/۴۰ گرم برابر ۰٫۰۴ کیلوگرم است/)).toBeTruthy();
  });

  it('asks for the quantity when the unit of the need has no known size', async () => {
    const dialog = openModal([manual({ unit: 'بسته', toPurchaseQty: 3, totalRequiredQty: 3 })], [CLAY]);
    expect(dialog.getByText('نیاز پروژه ۳ بسته است؛ مقدار خرید را به کیلوگرم بنویسید')).toBeTruthy();
    const box = dialog.getByRole<HTMLInputElement>('checkbox');
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    submit();
    expect(vi.mocked(toast.error)).toHaveBeenCalledWith('مقدار خرید «خاک» را به کیلوگرم بنویسید.');
    expect(sentRows()).toBeNull();
    fireEvent.change(dialog.getByLabelText('مقدار خرید خاک'), { target: { value: '2.5' } });
    submit();
    await waitFor(() => expect(sentRows()).toMatchObject([{ requestedQty: 2.5, unit: 'کیلوگرم' }]));
  });
});

describe('unit conversion window: the rate of units with a fixed size', () => {
  it('opens with 1000 for grams in kilograms and keeps four decimals', async () => {
    const project = {
      id: 7, version: 1, title: 'x', status: 'planned', products: [],
      inventory_control: { sections: [{ id: 's', title: 'بدنه', checkType: 'global', globalItems: [clay({ itemId: 'm1', requiredQty: 40 })] }] },
    } as unknown as ProductionProject;
    const { result } = renderHook(() => useProjectInventory(project), { wrapper: QueryWrapper });
    await waitFor(() => expect(result.current.sections[0]?.globalItems?.[0]).toBeTruthy());
    act(() => result.current.handleOpenUnitConversionModal(0, 'm1', undefined, 0, 'خاک', 'CL-1', 40, 'گرم', 'کیلوگرم'));
    expect(result.current.conversionForm).toMatchObject({ targetUnit: 'کیلوگرم', rate: 1000 });
    act(() => result.current.handleApplyUnitConversion({ preventDefault: () => undefined } as unknown as React.FormEvent));
    expect(result.current.sections[0].globalItems?.[0]).toMatchObject({ convertedUnit: 'کیلوگرم', conversionRate: 1000, convertedQty: 0.04 });
  });
});
