import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { errorMessageOf } from '../../utils';

/** v12 evaluation: a page shows the print of one document in its own place; the document is read as it is now, not from the cache */
export function usePrintedDocument() {
  const queryClient = useQueryClient();
  const [printedDoc, setPrintedDoc] = useState<InvoiceListDocument | null>(null);
  const printDocument = async (id: number): Promise<void> => {
    try {
      setPrintedDoc(await queryClient.fetchQuery({
        queryKey: QUERY_KEYS.documents.detail(id),
        queryFn: ({ signal }) => fetchJson<InvoiceListDocument>(`/documents/${id}`, { signal }),
        staleTime: 0,
      }));
    } catch (err) {
      toast.error(errorMessageOf(err) || 'سند برای چاپ خوانده نشد.');
    }
  };
  return { printedDoc, setPrintedDoc, printDocument };
}
