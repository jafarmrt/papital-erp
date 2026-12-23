import { useCallback, useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { fetchJson } from '../../api';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { isRecordConflict } from '../../lib/recordVersion';
import { errorMessageOf } from '../../utils';

export interface DocumentDetailRowProps {
  doc: InvoiceListDocument;
  /** what is new of the document after the change, laid over the one in the open window */
  onChanged: (change: Partial<InvoiceListDocument>) => void;
  /** the whole document was read again after a colleague's change */
  onReread?: () => void;
  /** true from «ذخیره» until the row shows what is stored; the window does not close meanwhile (AGENTS.md §6.4) */
  onSavingChange: (saving: boolean) => void;
  /** another row of the window is being changed: a saved row gives the document a new version, so one is changed at a time */
  locked: boolean;
  /** `unsaved` once the choice differs from what is stored, for the window's question before it closes */
  onEditingChange: (editing: boolean, unsaved: boolean) => void;
}

interface SavedDetail {
  message: string;
  changed: Partial<InvoiceListDocument>;
}

/**
 * v12 (full review fixes, package 11): saves one field of a recorded document from its details window. After a success the row
 * shows the answer itself (nothing else of the document changed: its version was the one read); after a colleague's change the
 * document is read again, so what it now has is seen before another choice. `run` says whether the choice is over.
 */
export function useDocumentDetailChange({ doc, onChanged, onReread, onSavingChange, onEditingChange }: DocumentDetailRowProps, editing: boolean, unsaved: boolean) {
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    onSavingChange(saving);
    return () => onSavingChange(false);
  }, [saving, onSavingChange]);
  useEffect(() => {
    if (!editing) return undefined;
    onEditingChange(true, unsaved);
    return () => onEditingChange(false, false);
  }, [editing, unsaved, onEditingChange]);

  const run = useCallback(async (save: () => Promise<SavedDetail>, failure: string): Promise<boolean> => {
    setSaving(true);
    try {
      const { message, changed } = await save();
      toast.success(message);
      onChanged(changed);
      return true;
    } catch (err) {
      toast.error(errorMessageOf(err) || failure);
      if (!isRecordConflict(err)) return false;
      try {
        onChanged(await fetchJson<InvoiceListDocument>(`/documents/${doc.id}`));
        onReread?.();
      } catch {
        toast.error('سند دوباره خوانده نشد؛ پنجره را ببندید و باز کنید.');
      }
      return true;
    } finally {
      setSaving(false);
    }
  }, [doc.id, onChanged, onReread]);

  return { saving, run };
}
