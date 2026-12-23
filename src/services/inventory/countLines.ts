/**
 * v12: goods a stock count found of an item that had no average cost entered the stock at zero. The line of the count keeps
 * the counted quantity, so the found goods are those of the Kardex row; a count has one line for an item in a warehouse
 * (`assertStockCountLines`), so the row belongs to the line of its warehouse.
 */
export interface CountRow { itemId: number; location: string | null }
export interface CountLine { id: number; itemId: number; location: string | null }

export function countLineOfRow<Line extends CountLine>(row: CountRow, lines: readonly Line[]): Line | undefined {
  const own = lines.filter(line => line.itemId === row.itemId);
  return own.length === 1 ? own[0] : own.find(line => line.location === row.location);
}
