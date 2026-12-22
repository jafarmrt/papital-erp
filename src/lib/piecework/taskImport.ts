/**
 * v12 full review, package 5: what one row of a piecework task Excel file would do, shared by the server, which plans it
 * (`planTaskImport`), and the preview of the import window. Nothing is written before the user has seen it.
 */
export type TaskImportMode = 'upsert' | 'replace' | 'append';
export const TASK_IMPORT_MODE_LABELS: Record<TaskImportMode, string> = { upsert: 'افزودن و به‌روزرسانی', replace: 'جایگزینی کامل', append: 'فقط افزودن' };
export type TaskImportField = 'title' | 'category' | 'defaultRate' | 'unit' | 'description';

export interface TaskImportChange {
  field: TaskImportField;
  /** null: a new task */
  from: string | null;
  to: string;
}

export interface TaskImportPlanRow {
  /** the row's own number in the sheet when the window sent it, else its place under the header */
  row: number;
  code: string;
  title: string;
  action: 'create' | 'update' | 'none' | 'refused';
  changes: TaskImportChange[];
  /** why nothing of the row is saved */
  error?: string;
  notes: string[];
}

/** A task the full replacement takes out of the list, because no row of the file names it */
export interface TaskImportRemoval {
  id: number;
  code: string;
  title: string;
  /** colleagues with their own rate for it */
  personalRates: number;
}

export interface TaskImportPreview {
  rows: TaskImportPlanRow[];
  removed: TaskImportRemoval[];
  /** sent back with the confirmation: the file is saved only while it would still do exactly this */
  fingerprint: string;
}

/** Column headers of each value, the export's own first */
const COLUMNS = {
  code: ['کد کار', 'کد', 'کد کاری', 'Code', 'code'],
  title: ['عنوان کار', 'عنوان', 'عنوان کاری', 'نام کار', 'Title', 'title', 'Task', 'task'],
  category: ['دسته‌بندی', 'دسته', 'گروه', 'بخش', 'Category', 'category'],
  rate: ['نرخ پایه', 'نرخ', 'نرخ پیش‌فرض', 'دستمزد', 'مبلغ', 'Rate', 'rate', 'defaultRate'],
  unit: ['واحد سنجش', 'واحد', 'Unit', 'unit'],
  description: ['توضیحات', 'شرح', 'Description', 'description'],
} as const;

export interface TaskImportCells {
  code: string;
  title: string;
  category: string;
  /** as written, so «0» stays apart from an empty cell */
  rate: unknown;
  unit: string;
  description: string;
  /** nothing at all in the row: it is left out */
  isEmpty: boolean;
}

/** What a new task gets for an empty cell */
export const NEW_TASK_DEFAULTS = { category: 'سایر', unit: 'عدد' } as const;

const isEmpty = (value: unknown): boolean => value === undefined || value === null || String(value).trim() === '';

/** The cells of one row; an empty or missing cell reads as an empty text, which means «no change» for an existing task */
export function readTaskImportCells(row: Record<string, unknown>): TaskImportCells {
  const cell = (columns: readonly string[]): unknown => columns.map(c => row[c]).find(value => !isEmpty(value));
  const text = (columns: readonly string[]): string => String(cell(columns) ?? '').replace(/\r\n?/g, '\n').trim();
  return {
    code: text(COLUMNS.code),
    title: text(COLUMNS.title),
    category: text(COLUMNS.category),
    rate: cell(COLUMNS.rate),
    unit: text(COLUMNS.unit),
    description: text(COLUMNS.description),
    isEmpty: Object.values(row).every(isEmpty),
  };
}

/** A full replacement removes what the file does not name, so a file with an unreadable row removes nothing */
export const replaceNeedsWholeFile = (mode: TaskImportMode, rows: readonly TaskImportPlanRow[]): boolean =>
  mode === 'replace' && rows.some(r => r.action === 'refused');

export function taskImportCounts(preview: TaskImportPreview | null) {
  const of = (action: TaskImportPlanRow['action']) => preview?.rows.filter(r => r.action === action).length ?? 0;
  const rateChanged = preview?.rows.filter(r => r.action === 'update' && r.changes.some(c => c.field === 'defaultRate')).length ?? 0;
  return { created: of('create'), updated: of('update'), unchanged: of('none'), refused: of('refused'), rateChanged, removed: preview?.removed.length ?? 0 };
}
