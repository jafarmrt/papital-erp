import { money } from '../../lib/money.js';
import { ITEM_WAC_COLUMN } from '../../lib/items/excelPriceColumns.js';
import { ITEM_EXCEL_TYPE_LABELS } from '../../lib/items/itemExcelCells.js';
import { warehouseStockLabel } from '../../lib/items/itemExcelColumns.js';
import type { ItemImportChange, ItemImportValue } from '../../lib/items/itemImportPreview.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { itemFieldText, quantityText, shownPrice, type ItemFieldKey } from './itemExportStamp.js';
import type { RowPriceChange, StockChange, Warehouse } from './itemExcelRow.js';

/** v12 full review, package 5: the changes of one row of an item Excel file in the words of the preview («از … به …») */

export const FIELD_LABELS: Record<ItemFieldKey, string> = {
  name: 'نام', type: 'نوع کالا', unit: 'واحد', category: 'دسته‌بندی', reorderPoint: 'حد نقطه سفارش', weightedAverageCost: ITEM_WAC_COLUMN,
  color: 'رنگ', size: 'سایز', weight: 'وزن', material: 'جنس', image: 'تصویر', collections: 'کالکشن', designYear: 'سال طراحی',
  transferCode: 'کد ترنسفر', productDescription: 'توضیح محصول', technicalNotes: 'نکته‌های فنی',
};

export function fieldChange(key: ItemFieldKey, from: unknown, to: unknown, isNew: boolean): ItemImportChange {
  const shown = (value: unknown) => {
    const text = itemFieldText(key, value);
    if (key === 'type') return { value: ITEM_EXCEL_TYPE_LABELS[text as keyof typeof ITEM_EXCEL_TYPE_LABELS] ?? text };
    return { value: key === 'designYear' ? toPersianDigits(text) : text };
  };
  const numeric = key === 'reorderPoint' || key === 'weightedAverageCost' || key === 'weight';
  return { kind: 'field', label: FIELD_LABELS[key], ...(numeric ? { numeric } : {}), from: isNew ? null : shown(from), to: shown(to) };
}

export function stockChanges(whs: readonly Warehouse[], stock: readonly StockChange[], byCode: Record<string, number>, isNew: boolean): ItemImportChange[] {
  return stock.map((s) => {
    const before = byCode[s.whCode] ?? 0;
    return {
      kind: 'stock',
      label: warehouseStockLabel(whs.find(w => w.code === s.whCode) ?? { code: s.whCode, name: s.whCode }, whs),
      numeric: true,
      from: isNew ? null : { value: quantityText(before) },
      to: { value: quantityText(before + s.diff) },
    };
  });
}

function priceValue(rows: RowPriceChange['replaces']): ItemImportValue | null {
  const shown = shownPrice(rows);
  return shown ? { value: money(shown.price).toString(), currency: shown.currency || 'IRR' } : null;
}

export function priceChanges(prices: readonly RowPriceChange[]): ItemImportChange[] {
  return prices.map(p => ({
    kind: 'price',
    label: `قیمت ${p.title}`,
    numeric: true,
    from: priceValue(p.replaces),
    to: { value: money(p.price.price).toString(), currency: p.price.currency },
  }));
}
