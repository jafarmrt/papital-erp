/** Other warehouses shown before the rest goes behind «انبار دیگر» */
export const OTHER_WAREHOUSES_SHOWN = 3;

export interface WarehouseStockRow {
  code: string;
  name: string;
  quantity: number;
  isMain: boolean;
}

/**
 * The warehouses an item's row names: the main one always, every other one only while the item has stock in it. A
 * quantity other than zero counts, so a negative one stays in sight. The main warehouse is the first of the active
 * list, which the server orders by id (the default warehouse of docs/rules/inventory.md).
 */
export function warehouseStockRows(
  warehouses: ReadonlyArray<{ code: string; name: string }>,
  quantityOf: (code: string) => unknown,
): WarehouseStockRow[] {
  return warehouses
    .map((w, index) => ({ code: w.code, name: w.name, quantity: Number(quantityOf(w.code) ?? 0) || 0, isMain: index === 0 }))
    .filter(row => row.isMain || row.quantity !== 0);
}

/** What fits in the cell, and how many wait behind the button; the button never stands for a single warehouse */
export function splitWarehouseStockRows(rows: WarehouseStockRow[]): { shown: WarehouseStockRow[]; hiddenCount: number } {
  const fits = 1 + OTHER_WAREHOUSES_SHOWN;
  if (rows.length <= fits) return { shown: rows, hiddenCount: 0 };
  const shown = rows.slice(0, fits - 1);
  return { shown, hiddenCount: rows.length - shown.length };
}
