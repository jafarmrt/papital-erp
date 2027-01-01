import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { fetchJson } from '../../api';
import { confirmAction } from '../../components/ConfirmDialogHost';
import { invalidatePreset } from '../../lib/queryInvalidation';
import { isRecordConflict } from '../../lib/recordVersion';
import { errorMessageOf, formatPersianCode } from '../../utils';

export interface OpenProformaRef {
  id: number;
  version?: number;
  refNumber: string;
}

/** v12 evaluation: the last day an open proforma holds its goods (`PUT /documents/:id/valid-until`); null takes it off */
export function useDocumentValidUntil() {
  const queryClient = useQueryClient();
  const refresh = () => invalidatePreset(queryClient, 'documentChange');
  return useMutation({
    mutationFn: ({ document, validUntil }: { document: { id: number; version?: number }; validUntil: string | null }) =>
      fetchJson<{ validUntil: string | null; version: number | null; warnings?: string[] }>(`/documents/${document.id}/valid-until`, {
        method: 'PUT',
        body: JSON.stringify({ validUntil, version: document.version }),
      }),
    onSuccess: refresh,
    onError: err => (isRecordConflict(err) ? refresh() : undefined),
  });
}

/**
 * v12 evaluation: a seller cancels an open proforma (`POST /documents/:id/cancel-proforma`): its goods are free, its approval
 * leaves the inbox and its sales file takes a new one. `cancel` asks first and answers true once it is cancelled.
 */
export function useCancelProforma() {
  const queryClient = useQueryClient();
  const refresh = () => Promise.all([invalidatePreset(queryClient, 'documentChange'), invalidatePreset(queryClient, 'workflowChange')]);
  const mutation = useMutation({
    mutationFn: (proforma: OpenProformaRef) => fetchJson(`/documents/${proforma.id}/cancel-proforma`, {
      method: 'POST',
      body: JSON.stringify({ version: proforma.version }),
    }),
    // refused because it changed meanwhile (edited, finalized, cancelled): the lists show what it is now
    onSettled: refresh,
  });
  const cancel = async (proforma: OpenProformaRef): Promise<boolean> => {
    const number = formatPersianCode(proforma.refNumber);
    const agreed = await confirmAction({
      title: 'لغو پیش‌فاکتور',
      message: `پیش‌فاکتور شمارهٔ ${number} لغو شود؟ کالای آن آزاد می‌شود و تأیید آن از کارتابل بیرون می‌رود. این کار برگشت ندارد؛ اگر لازم شد پیش‌فاکتور تازه‌ای صادر کنید.`,
    });
    if (!agreed) return false;
    try {
      await mutation.mutateAsync(proforma);
      toast.success(`پیش‌فاکتور شمارهٔ ${number} لغو شد و کالای آن آزاد شد.`);
      return true;
    } catch (err) {
      toast.error(errorMessageOf(err) || 'پیش‌فاکتور لغو نشد.');
      return false;
    }
  };
  return { cancel, cancelling: mutation.isPending };
}
