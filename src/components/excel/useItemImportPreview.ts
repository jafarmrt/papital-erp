import { useEffect, useState } from 'react';
import { fetchJson } from '../../api';
import { previewFailure } from '../../lib/excel/previewFailure';
import type { ItemImportPreview, ItemImportPreviewRow } from '../../lib/items/itemImportPreview';
import type { PreviewRow } from './types';

/** the rows as the server reads them, with the code, name and category the user corrected in the preview */
export function importFileBody(rows: readonly PreviewRow[]) {
  return {
    rows: rows.map(r => ({ ...r.raw, 'کد کالا': r.code, 'نام محصول': r.name, 'دسته‌بندی': r.category })),
    rowNumbers: rows.map(r => r.sheetRow),
  };
}

/** a code or name the window itself refuses; its message stands in place of the server's words for the same fault */
export const isBlockedRow = (r: PreviewRow): boolean => r.hasPrefixMismatch || r.isDuplicateInBatch || r.isDuplicateInDb;

/** what is wrong with a row: the window's own check first, then the server's answer once it is there */
export function previewRowProblems(r: PreviewRow, server: ItemImportPreviewRow | undefined): string[] {
  return isBlockedRow(r) || !server ? r.issues : server.errors;
}

/** typing in a cell asks the server once it stops */
const TYPING_PAUSE_MS = 400;

interface PreviewAnswer {
  rows: PreviewRow[];
  applyStock: boolean;
  preview?: ItemImportPreview;
  error?: string;
}

export interface ItemImportPreviewState {
  /** what the file would do now, or null while the answer for these very rows and this tick is not there */
  preview: ItemImportPreview | null;
  previewError: string | null;
  retryPreview: () => void;
}

/**
 * v12 full review, package 5: what the file would change («از … به …»), asked from the server for the rows as they stand in
 * the window. An edit or the stock tick drops the old answer, so nothing is confirmed that was not shown.
 */
export function useItemImportPreview(rows: PreviewRow[], typeFilter: string, applyStock: boolean, enabled: boolean): ItemImportPreviewState {
  const [answer, setAnswer] = useState<PreviewAnswer | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || rows.length === 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => {
      fetchJson('/items/unified-import/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...importFileBody(rows), typeFilter, applyStock }),
        signal,
      }).then(
        (preview: ItemImportPreview) => { if (!signal.aborted) setAnswer({ rows, applyStock, preview }); },
        (err: unknown) => { if (!signal.aborted) setAnswer({ rows, applyStock, error: previewFailure(err) }); },
      );
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [rows, typeFilter, applyStock, enabled, attempt]);

  const current = answer && answer.rows === rows && answer.applyStock === applyStock ? answer : null;
  return {
    preview: current?.preview ?? null,
    previewError: current?.error ?? null,
    retryPreview: () => {
      setAnswer(null);
      setAttempt(n => n + 1);
    },
  };
}
