import { Category, Item } from '../../types';
import { codeInText } from '../../utils';
import { PreviewRow } from './types';
import { ITEM_EXCEL_TYPE_LABELS, newItemStockWithoutCost, newItemTypeOf, parseItemTypeCell, parseNumberCell, stockColumnsOf, type ItemExcelType } from '../../lib/items/itemExcelCells';
import { ITEM_WAC_COLUMN, WAC_COLUMNS } from '../../lib/items/excelPriceColumns';
import { ITEM_EXPORT_STAMP_COLUMN, REORDER_POINT_COLUMNS } from '../../lib/items/itemExcelColumns';
import { PRODUCT_CODE_FORMAT_HINT, PRODUCT_CODE_PATTERN, RAW_MATERIAL_CODE_FORMAT_HINT, RAW_MATERIAL_CODE_PATTERN } from '../../lib/items/itemCodeFormat';

export interface ParsedExcelItem {
  index: number;
  sheetRow: number;
  raw: Record<string, unknown>;
  code: string;
  name: string;
  category: string;
  type: string;
}

/**
 * v10.0.2 (TD-1011): سلول‌های عددی که سرور رد می‌کند؛ ستون‌های موجودی از سرستون خوانده می‌شوند
 * v12 full review, package 5: a negative number of an older record is no error while its cell is as exported, which only the
 * server can tell, so it judges the negative numbers of an exported row
 */
function numberCellErrors(raw: Record<string, unknown>, exported: boolean): Array<string | undefined> {
  const groups: Array<readonly string[]> = [WAC_COLUMNS, ...stockColumnsOf(raw).map(h => [h])];
  return [
    ...groups.map(headers => parseNumberCell(raw, headers).error),
    ...[REORDER_POINT_COLUMNS, ['وزن', 'weight']].map(headers => parseNumberCell(raw, headers, { nonNegative: !exported }).error),
  ];
}

/**
 * v11 phase 6.1j (N2): the server refuses a type change of an item with stock or a stock movement (phase 3.2, S1). An
 * item with stock is refused here too; for one without stock the preview cannot see its movements, so it warns.
 */
function typeChangeIssue(item: Item | undefined, newType: ItemExcelType | undefined): { error?: string; warning?: string } {
  if (!item?.type || !newType || newType === item.type) return {};
  const from = ITEM_EXCEL_TYPE_LABELS[item.type] ?? item.type;
  const to = ITEM_EXCEL_TYPE_LABELS[newType];
  if (Number(item.current_stock ?? item.currentStock ?? 0) !== 0) {
    return { error: `نوع کالای «${item.name}» از «${from}» به «${to}» عوض نمی‌شود، چون موجودی دارد. ستون «نوع کالا» را خالی بگذارید یا «${from}» بنویسید.` };
  }
  return { warning: `نوع کالا از «${from}» به «${to}» عوض می‌شود؛ اگر این کالا گردش انبار داشته باشد، ثبت این ردیف رد می‌شود.` };
}

/** The item an exported row was taken from, or null for a row without the export mark */
function markedItemId(raw: Record<string, unknown> | undefined): number | null {
  const found = /^v\d+\|(\d+)\|/.exec(String(raw?.[ITEM_EXPORT_STAMP_COLUMN] ?? ''));
  return found ? Number(found[1]) : null;
}

export function validateExcelRows(
  rows: ParsedExcelItem[],
  catsList: Category[],
  dbItems: Item[],
  typeFilter = ''
): PreviewRow[] {
  // Count names in batch
  const nameCountsInBatch = new Map<string, number>();
  rows.forEach(r => {
    const cleanName = r.name.trim().toLowerCase();
    if (cleanName) {
      nameCountsInBatch.set(cleanName, (nameCountsInBatch.get(cleanName) || 0) + 1);
    }
  });

  // Create DB name lookup map (name -> item)
  const dbNameMap = new Map<string, Item>();
  dbItems.forEach(it => {
    if (it.name) dbNameMap.set(it.name.trim().toLowerCase(), it);
  });

  // v9.0.155 (TD-650): کالای موجود با کد شناخته می‌شود و قالب کد فقط برای کالای تازه سنجیده می‌شود (مثل سرور)
  const dbIds = new Set(dbItems.map(it => Number(it.id)));
  const dbByCode = new Map(dbItems.map(it => [String(it.code ?? '').trim(), it]));

  // Create category lookup
  const catMap = new Map<string, Category>();
  catsList.forEach(c => {
    if (c.name) catMap.set(c.name.trim().toLowerCase(), c);
  });

  return rows.map(r => {
    const cleanCode = r.code.trim();
    const cleanName = r.name.trim();
    const cleanCat = r.category.trim();

    const matchedCat = catMap.get(cleanCat.toLowerCase());
    const expectedPrefix = matchedCat?.prefix?.trim() || '';

    const itemOfCode = cleanCode ? dbByCode.get(cleanCode) : undefined;
    // v12 full review, package 5: a file taken before a change of the item's code still names the same item, which the server
    // finds by its earlier code; no rule of a new item is for such a row
    const marked = markedItemId(r.raw);
    const exported = marked !== null && dbIds.has(marked);
    const isNew = cleanCode !== '' && !itemOfCode && !exported;
    const issues: string[] = [];
    let hasPrefixMismatch = false;
    let isDuplicateInBatch = false;
    let isDuplicateInDb = false;

    // v10.0.1 (TD-1010): نوع کالای تازه با قاعده سرور (ستون نوع، وگرنه پالایش صفحه، وگرنه محصول)؛ پیش‌تر از دسته
    // خوانده می‌شد و پیش‌نمایش کدی را درست می‌دید که سرور با قالب نوع دیگر رد می‌کرد
    const typeCell = parseItemTypeCell(r.raw ?? {});
    const cellErrors = [typeCell.error, ...numberCellErrors(r.raw ?? {}, exported)].filter((e): e is string => !!e);
    // v10.0.13 (TD-1012): کالای تازه با موجودی و بی میانگین موزون بها، مثل سرور
    if (isNew && newItemStockWithoutCost(r.raw ?? {}, WAC_COLUMNS)) {
      cellErrors.push(`کالای تازه موجودی دارد ولی «${ITEM_WAC_COLUMN}» ندارد؛ موجودی بی‌بها وارد انبار نمی‌شود.`);
    }
    // the server knows whether the type of an exported row is the user's change or the one the app had then
    const typeChange = exported ? {} : typeChangeIssue(itemOfCode, typeCell.value);
    if (typeChange.error) cellErrors.push(typeChange.error);
    issues.push(...cellErrors);
    if (typeChange.warning) issues.push(typeChange.warning);
    const itemType = newItemTypeOf(typeCell.value, typeFilter);

    // 1. Format & Prefix Validation

    if (!cleanCode) {
      hasPrefixMismatch = true;
      issues.push(`کد کالا خالی است.`);
    } else if (isNew) {
      if (itemType === 'product') {
        if (!PRODUCT_CODE_PATTERN.test(cleanCode)) {
          hasPrefixMismatch = true;
          issues.push(`قالب کد درست نیست؛ ${PRODUCT_CODE_FORMAT_HINT}.`);
        }
      } else {
        if (!RAW_MATERIAL_CODE_PATTERN.test(cleanCode)) {
          hasPrefixMismatch = true;
          issues.push(`قالب کد درست نیست؛ ${RAW_MATERIAL_CODE_FORMAT_HINT}.`);
        }
      }

      if (expectedPrefix) {
        const basePrefix = expectedPrefix.toLowerCase().replace(/-$/, '');
        if (!cleanCode.toLowerCase().includes(basePrefix)) {
          hasPrefixMismatch = true;
          issues.push(`کد «${codeInText(cleanCode)}» شامل پیشوند دسته‌بندی «${expectedPrefix}» نیست.`);
        }
      }
    }

    // 2. Duplicate Name in Batch
    if (cleanName && (nameCountsInBatch.get(cleanName.toLowerCase()) || 0) > 1) {
      isDuplicateInBatch = true;
      issues.push(`نام محصول «${cleanName}» در ردیف‌های فایل اکسل تکراری است.`);
    }

    // 3. Duplicate Name in Database with different code
    const dbMatch = dbNameMap.get(cleanName.toLowerCase());
    if (dbMatch && dbMatch.code !== cleanCode && marked !== Number(dbMatch.id)) {
      isDuplicateInDb = true;
      issues.push(`کالایی با نام «${cleanName}» قبلاً با کد «${codeInText(dbMatch.code)}» در سامانه ثبت شده است.`);
    }

    return {
      ...r,
      code: cleanCode,
      name: cleanName,
      category: cleanCat,
      expectedPrefix,
      hasPrefixMismatch,
      isDuplicateInBatch,
      isDuplicateInDb,
      hasCellError: cellErrors.length > 0,
      hasTypeChange: !!typeChange.warning,
      issues
    };
  });
}
