/** The server's answer to a quantity written in another unit than the item's (`itemUnitCheck.ts`) */
export const PURCHASE_UNIT_MISMATCH = 'PURCHASE_UNIT_MISMATCH';

/**
 * v12: the unit each refused item has now. A requisition keeps the unit of its day; when the item's unit is changed after the
 * approval, the split form reads it here, shows it beside the quantity and sends it, so the approved requisition is not stuck.
 */
export function itemUnitsFromError(err: unknown): Record<number, string> | null {
  const e = err as { code?: unknown; details?: { items?: unknown } } | null;
  if (e?.code !== PURCHASE_UNIT_MISMATCH || !Array.isArray(e.details?.items)) return null;
  const rows = (e.details.items as Array<{ itemId?: unknown; itemUnit?: unknown }>).filter(row => Number(row.itemId) > 0 && row.itemUnit);
  return Object.fromEntries(rows.map(row => [Number(row.itemId), String(row.itemUnit)]));
}
