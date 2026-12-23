import { describe, expect, it } from 'vitest';
import { reservedByWarehouse, reservedHereAndElsewhere, reservedQuantityText, warehouseSellable } from '../../lib/inventory/warehouseSellable';
import { getSellableStock } from '../../lib/stockAvailability';
import { invoiceItemOptionLabel } from '../../components/invoices/create/InvoiceLinePicker';
import type { WarehouseItem } from '../../hooks/queries/useSettingsQueries';
import type { Item } from '../../types';

// v12 (AGENTS.md §4.6, owner's decision 2026-12-22): a warehouse sells its stock less the reservations that take from it, at
// most the total less every reservation; before, a reservation came off the total only
describe('sellable stock of a warehouse', () => {
  it('takes the reservations of the warehouse off its own stock and all of them off the total', () => {
    const rule = (locationStock: number, totalStock: number, reservedHere: number, reservedTotal: number) =>
      warehouseSellable({ locationStock, totalStock, reservedHere, reservedTotal });
    expect(rule(10, 20, 10, 10)).toBe(0);
    expect(rule(10, 20, 0, 10)).toBe(10);
    // a project's reservation names no warehouse: only the total falls
    expect(rule(2, 10, 0, 7)).toBe(2);
    expect(rule(8, 10, 0, 7)).toBe(3);
    // never below zero, and exact with decimals
    expect(rule(3, 3, 5, 5)).toBe(0);
    expect(rule(0.3, 10, 0.1, 0.1)).toBe(0.2);
  });

  it('adds reservations up by warehouse and leaves out those without one', () => {
    const byCode = reservedByWarehouse([
      { warehouseCode: 'A', reservedQty: 0.1 }, { warehouseCode: 'A', reservedQty: 0.2 }, { warehouseCode: 'B', reservedQty: 4 },
      { warehouseCode: null, reservedQty: 7 }, { reservedQty: 1 },
    ]);
    expect(byCode).toEqual({ A: 0.3, B: 4 });
    expect(reservedHereAndElsewhere(byCode, 'A')).toEqual({ here: 0.3, elsewhere: 4 });
    expect(reservedHereAndElsewhere(undefined, 'A')).toEqual({ here: 0, elsewhere: 0 });
  });

  it('reads the same rule from an item row in the forms', () => {
    const row = { current_stock: 20, stocks: { A: 10, B: 10 }, reserved_stock: 12, reserved_by_warehouse: { A: 10 } };
    expect(getSellableStock(row, 'A')).toEqual({ loc: 10, total: 20, reserved: 12, reservedElsewhere: 0, sellable: 0 });
    expect(getSellableStock(row, 'B')).toEqual({ loc: 10, total: 20, reserved: 12, reservedElsewhere: 10, sellable: 8 });
    // without a chosen warehouse it is the total less every reservation
    expect(getSellableStock(row, '')).toEqual({ loc: 20, total: 20, reserved: 12, reservedElsewhere: 0, sellable: 8 });
  });

  it('says how much of the reservation is held in other warehouses, only when there is some', () => {
    expect(reservedQuantityText(10, 0)).toBe('۱۰');
    expect(reservedQuantityText(12.5, 10)).toBe('۱۲٫۵ (۱۰ از انبارهای دیگر)');
    const item = { id: 1, code: 'P1', name: 'گردنبند', unit: 'عدد', current_stock: 20, stocks: { A: 10, B: 10 }, reserved_stock: 10, reserved_by_warehouse: { A: 10 } } as unknown as Item;
    const warehouses = [{ code: 'A', name: 'مرکزی' }, { code: 'B', name: 'دوم' }] as WarehouseItem[];
    expect(invoiceItemOptionLabel(item, 'A', warehouses)).toContain('(مرکزی: ۱۰ | رزرو: ۱۰ | قابل فروش: ۰ عدد)');
    expect(invoiceItemOptionLabel(item, 'B', warehouses)).toContain('(دوم: ۱۰ | رزرو: ۱۰ (۱۰ از انبارهای دیگر) | قابل فروش: ۱۰ عدد)');
  });
});
