import type { DbExecutor } from '../../db/drizzle.js';
import type { FinancialDecimal } from '../../lib/financialDecimal.js';
import type { StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import { turnedApart } from '../../lib/units/secondUnit.js';
import { linesInMainUnit } from '../inventory/enteredUnits.js';

interface UnitRow {
  row: Pick<StockImportRow, 'unit'>;
  itemId: number;
  quantity: string;
  written: { quantity: string; enteredUnit?: string };
  apart?: FinancialDecimal;
}

/**
 * v12 (request 7): a row whose «واحد» is the second unit of its item is checked for duplicates in the main one and goes to its
 * document as written; a unit the item does not have refuses the row. A post runs over the same rows twice, so what was written stays.
 */
export async function inItemUnits<R extends UnitRow>(tx: DbExecutor, rows: R[], refuse: (row: R, message: string) => void): Promise<R[]> {
  const lines = rows.map(p => ({ prepared: p, itemId: p.itemId, quantity: p.written.quantity, enteredUnit: p.row.unit }));
  const refused = new Set<R>();
  const turned = await linesInMainUnit(tx, lines, undefined, (line, error) => {
    refused.add(line.prepared);
    refuse(line.prepared, error.message);
  });
  for (const [place, main] of turned) {
    rows[place].quantity = main.quantity;
    rows[place].apart = turnedApart(main.entered.enteredRatio);
    rows[place].written = { quantity: String(main.entered.enteredQuantity), enteredUnit: main.entered.enteredUnit };
  }
  return rows.filter(p => !refused.has(p));
}
