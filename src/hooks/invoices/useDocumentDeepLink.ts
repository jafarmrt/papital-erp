import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { fetchJson, isAbortError } from '../../api';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import { errorMessageOf } from '../../utils';

/**
 * v12 evaluation: opens the document that `/invoices?document=<id>` names (the window of a sales file, the notice of a proforma
 * whose validity ended) and then takes it off the address, so going back or reloading does not open it again.
 */
export function useDocumentDeepLink(open: (doc: InvoiceListDocument) => void) {
  const location = useLocation();
  const navigate = useNavigate();
  const openRef = useRef(open);
  openRef.current = open;
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);

  useEffect(() => {
    const asked = new URLSearchParams(location.search).get('document');
    if (asked === null || !/^[1-9]\d{0,9}$/.test(asked)) return;
    void navigate(location.pathname, { replace: true });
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
  }, [location.search, location.pathname, navigate]);
}
