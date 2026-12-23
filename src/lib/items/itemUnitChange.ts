import { formatPersianNumber } from '../../utils/persianNumber';
import { UNIT_QTY_PLACES } from '../units/standardUnits';

/** The server's answer to a new unit for an item that has quantities in the present one (`src/services/items/itemUnitUse.ts`) */
export const ITEM_UNIT_CHANGE_UNCONFIRMED = 'ITEM_UNIT_CHANGE_UNCONFIRMED';

/** The unit an edit asks for and what the item has in the present one */
export interface ItemUnitChange {
  from: string;
  to: string;
  stock: number;
  /** numbers of its documents that are not final yet, purchase orders included */
  openDocuments: string[];
  /** codes of the purchase requisitions that still ask for it */
  openRequisitions: string[];
}

/** «۷ جفت می‌شود ۷ عدد»: the number stays and only the name changes; empty for an item without stock */
export function unitChangeMeaning({ stock, from, to }: ItemUnitChange): string {
  if (stock === 0) return '';
  const quantity = formatPersianNumber(stock, UNIT_QTY_PLACES);
  return `${quantity} ${from} می‌شود ${quantity} ${to}`;
}

export function itemUnitChangeFromError(err: unknown): ItemUnitChange | null {
  const e = err as { code?: unknown; details?: Partial<ItemUnitChange> } | null;
  if (e?.code !== ITEM_UNIT_CHANGE_UNCONFIRMED || !e.details) return null;
  const { from, to, stock, openDocuments, openRequisitions } = e.details;
  return {
    from: String(from ?? ''), to: String(to ?? ''), stock: Number(stock) || 0,
    openDocuments: Array.isArray(openDocuments) ? openDocuments.map(String) : [],
    openRequisitions: Array.isArray(openRequisitions) ? openRequisitions.map(String) : [],
  };
}
