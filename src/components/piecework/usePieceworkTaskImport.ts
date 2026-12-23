import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { fetchJson } from '../../api';
import { previewFailure } from '../../lib/excel/previewFailure';
import { isIdempotentReplay } from '../../lib/idempotentReplay';
import type { TaskImportMode, TaskImportPreview } from '../../lib/piecework/taskImport';
import { errorMessageOf } from '../../utils';
import type { PieceworkTaskFile } from './pieceworkExcelUtils';

export type PieceworkImportMode = Exclude<TaskImportMode, 'append'>;

export interface PieceworkImportResult {
  message: string;
  createdCount: number;
  updatedCount: number;
  removedCount: number;
  errors: Array<{ row: number; title: string; message: string }>;
  /** v10.2.34 (#351 review L1): a repeat of an import that already ran; it has no counts */
  replay?: boolean;
}

interface PreviewAnswer {
  file: PieceworkTaskFile;
  mode: PieceworkImportMode;
  preview?: TaskImportPreview;
  error?: string;
}

const post = (url: string, body: unknown, options: { signal?: AbortSignal; acceptReplay?: true } = {}) =>
  fetchJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...options });

/**
 * v12 full review, package 5: the task Excel file, what the server says it would do in the chosen mode, and the confirmation.
 * Another file or mode drops the old answer, so nothing is confirmed that was not shown.
 */
export function usePieceworkTaskImport(onSaved: () => void) {
  const [file, setFile] = useState<PieceworkTaskFile | null>(null);
  const [mode, setMode] = useState<PieceworkImportMode>('upsert');
  const [answer, setAnswer] = useState<PreviewAnswer | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [result, setResult] = useState<PieceworkImportResult | null>(null);

  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    const { signal } = controller;
    post('/piecework/tasks/import-excel/preview', { rows: file.rows, rowNumbers: file.rowNumbers, mode }, { signal }).then(
      (preview: TaskImportPreview) => { if (!signal.aborted) setAnswer({ file, mode, preview }); },
      (err: unknown) => { if (!signal.aborted) setAnswer({ file, mode, error: previewFailure(err) }); },
    );
    return () => controller.abort();
  }, [file, mode, attempt]);

  const current = answer && answer.file === file && answer.mode === mode ? answer : null;
  const preview = current?.preview ?? null;
  const askAgain = () => {
    setAnswer(null);
    setAttempt(n => n + 1);
  };

  const save = async () => {
    if (!file || !preview) return;
    setIsSaving(true);
    try {
      const res = await post('/piecework/tasks/import-excel', { rows: file.rows, rowNumbers: file.rowNumbers, mode, previewed: preview.fingerprint }, { acceptReplay: true }) as PieceworkImportResult;
      setResult(isIdempotentReplay(res) ? { message: res.message, createdCount: 0, updatedCount: 0, removedCount: 0, errors: [], replay: true } : res);
      onSaved();
    } catch (err) {
      toast.error(errorMessageOf(err) || 'فایل اکسل ثبت نشد.');
      // the tasks changed after the preview: what the file does now is shown before the next confirmation
      if ((err as { code?: unknown } | null)?.code === 'PIECEWORK_TASK_IMPORT_CHANGED') askAgain();
    } finally {
      setIsSaving(false);
    }
  };

  return {
    file, mode, setMode, preview, previewError: current?.error ?? null, askAgain, isSaving, result, save,
    open: (next: PieceworkTaskFile) => {
      setAnswer(null);
      setResult(null);
      setMode('upsert');
      setFile(next);
    },
    reset: () => {
      setFile(null);
      setAnswer(null);
      setResult(null);
      setMode('upsert');
    },
  };
}

export type PieceworkTaskImport = ReturnType<typeof usePieceworkTaskImport>;
