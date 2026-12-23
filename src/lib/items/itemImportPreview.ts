import { formatPersianNumber, formatPersianPrice } from '../../utils/persianNumber.js';

/**
 * v12 full review, package 5: what one row of an item Excel file would do, shared by the server, which computes it
 * (`planItemFile`), and the preview of the import window. Nothing is written before the user has seen it.
 */
export type ItemImportAction = 'create' | 'update' | 'none' | 'refused';

export interface ItemImportValue {
  /** plain text, or a plain decimal when the change is `numeric` */
  value: string;
  /** a price's currency code */
  currency?: string;
}

export interface ItemImportChange {
  kind: 'field' | 'stock' | 'price';
  label: string;
  numeric?: boolean;
  /** null: nothing was there before */
  from: ItemImportValue | null;
  to: ItemImportValue;
}

export interface ItemImportPreviewRow {
  /** the row's number in the sheet (the header is row 1) */
  row: number;
  code: string;
  name: string;
  action: ItemImportAction;
  changes: ItemImportChange[];
  /** why the row, or a part of it, is not saved */
  errors: string[];
  notes: string[];
  /** the file changes this existing item's stock, but the stock tick is off */
  stockIgnored: boolean;
  /** sent back with the confirmation: the row is saved only while it would still do exactly this */
  fingerprint: string;
}

export interface ItemImportPreview {
  rows: ItemImportPreviewRow[];
  /** rows of existing items without the export mark (an own file, a file from before this version, a removed column) */
  unstampedRows: number;
}

/** A value of a change as the preview shows it; an empty text reads «خالی» */
export function itemImportValueText(value: ItemImportValue | null, numeric: boolean | undefined): string {
  if (!value || value.value === '') return 'خالی';
  if (value.currency) return formatPersianPrice(value.value, value.currency, 4);
  return numeric ? formatPersianNumber(value.value, 4) : value.value;
}

export interface ItemImportPreviewCounts {
  created: number;
  updated: number;
  unchanged: number;
  refused: number;
  /** rows that write something */
  writing: number;
  /** existing items whose stock the file changes */
  stockItems: number;
  stockIgnored: number;
}

export function itemImportPreviewCounts(preview: ItemImportPreview | null): ItemImportPreviewCounts {
  const rows = preview?.rows ?? [];
  const of = (action: ItemImportAction) => rows.filter(r => r.action === action).length;
  const created = of('create');
  const updated = of('update');
  return {
    created,
    updated,
    unchanged: of('none'),
    refused: of('refused'),
    writing: created + updated,
    stockItems: rows.filter(r => r.action === 'update' && r.changes.some(c => c.kind === 'stock')).length,
    stockIgnored: rows.filter(r => r.stockIgnored).length,
  };
}
