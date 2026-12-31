import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { fetchJson, isAbortError } from '../../api';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { errorMessageOf } from '../../utils';

/**
 * v12 evaluation: opens the document that `/invoices?document=<id>` names (the window of a sales file, the notice of a proforma
 * whose validity ended) and takes it off the address, so going back or reloading does not open it again. The address is changed
 * in the browser and not by the router: every navigation opens the list anew (its key in `AppRoutes`), which would close it.
 */
export function useDocumentDeepLink(open: (doc: InvoiceListDocument) => void) {
  const location = useLocation();
  const openRef = useRef(open);
  openRef.current = open;
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);

  useEffect(() => {
    const asked = new URLSearchParams(location.search).get('document');
    if (asked === null || !/^[1-9]\d{0,9}$/.test(asked)) return;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    fetchJson<InvoiceListDocument>(`/documents/${asked}`, { signal: controller.signal }).then(
      doc => { if (doc && !controller.signal.aborted) openRef.current(doc); },
      (err: unknown) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        toast.error(errorMessageOf(err) || 'سندِ این پیوند پیدا نشد؛ شاید باطل شده است.');
      },
    );
  }, [location.search]);
}
