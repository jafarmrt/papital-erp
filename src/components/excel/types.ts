export interface UnifiedExcelModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  typeFilter?: 'product' | 'raw_material' | '';
  title?: string;
}

export interface PreviewRow {
  index: number; // 0-based
  /** the row's number in the sheet, empty rows counted (the header is row 1) */
  sheetRow: number;
  raw: Record<string, unknown>;
  code: string;
  name: string;
  category: string;
  type: string;
  expectedPrefix: string;
  hasPrefixMismatch: boolean;
  isDuplicateInBatch: boolean;
  isDuplicateInDb: boolean;
  /** v10.0.1 (TD-1010): سلولی که سرور ردیف را برایش رد می‌کند */
  hasCellError: boolean;
  /** v11 phase 6.1j (N2): the row changes the type of an item without stock; the server refuses it if the item moved */
  hasTypeChange?: boolean;
  issues: string[];
}

/** v12 full review, package 5: every row, only those that write something, or only those with a problem */
export type PreviewFilterMode = 'all' | 'changes' | 'issues';

export interface ImportResult {
  createdCount: number;
  updatedCount: number;
  unchangedCount?: number;
  pricesCount: number;
  errors: Array<{ row: number; message: string }>;
}
