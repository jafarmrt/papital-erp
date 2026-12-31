import { useMutation, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { ConversionInput } from '../../lib/documents/itemConversion';
import { invalidatePreset } from '../../lib/queryInvalidation';

/** v12: records a conversion of goods; the stock, the documents and the vouchers are read again after it */
export function useRecordConversion() {
  const queryClient = useQueryClient();
  return useMutation<{ documentId: number; refNumber: string }, unknown, ConversionInput>({
    mutationFn: body => fetchJson('/documents/conversions', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { void invalidatePreset(queryClient, 'documentChange'); },
  });
}
