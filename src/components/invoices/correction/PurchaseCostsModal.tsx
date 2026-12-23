import { useState } from 'react';
import { Truck } from 'lucide-react';
import { usePurchaseCosts } from '../../../hooks/invoices/usePurchaseCosts';
import type { InvoiceListDocument } from '../../../lib/invoices/invoiceListDocuments';
import { errorMessageOf, formatPersianCode } from '../../../utils';
import { ErrorStateView } from '../../common/ErrorStateView';
import { Modal } from '../../common/Modal';
import { useAskBeforeClose, useCloseOfForm } from '../../../hooks/useAskBeforeClose';
import { PurchaseCostForm } from './PurchaseCostForm';
import { PurchaseCostList } from './PurchaseCostList';

interface PurchaseCostsModalProps {
  document: Pick<InvoiceListDocument, 'id' | 'ref_number'>;
  onClose: () => void;
}

/**
 * v12 (full review fixes, package 7): «هزینه‌های خرید» of a receipt whose goods are already in stock, such as freight. A cost
 * is owed to its own party and raises what the goods cost; a wrong one is taken back whole and recorded again.
 */
export function PurchaseCostsModal({ document: doc, onClose }: PurchaseCostsModalProps) {
  const costs = usePurchaseCosts(doc.id);
  const busy = costs.record.isPending || costs.cancel.isPending;
  const sheet = costs.sheet.data;
  const [cancelReason, setCancelReason] = useState('');
  // the cost form asks for both; without it (no line has a price) the window asks for the reason itself
  const closeWithoutForm = useAskBeforeClose(onClose, cancelReason);
  const { closeRef, close } = useCloseOfForm(closeWithoutForm);
  return (
    <Modal isOpen onClose={() => { if (!busy) close(); }} closeDisabled={busy} closeOnBackdropClick={false} size="2xl" layerClassName="z-[60]" icon={<Truck size={20} />}
      title={`هزینه‌های خرید سند ${formatPersianCode(doc.ref_number)}`}>
      {sheet ? (
        <div className="space-y-5">
          <p className="text-xs leading-6 text-slate-600">
            کرایهٔ حمل، تخلیه یا هزینهٔ دیگری که برای همین خرید داده‌اید این‌جا ثبت می‌شود. مبلغ آن بدهی شما به طرف حساب خودش می‌شود و روی بهای کالاهای این سند می‌نشیند. قیمت سند و طلب فروشندهٔ کالا عوض نمی‌شود.
          </p>
          {sheet.pricedLines > 0
            ? <PurchaseCostForm sheet={sheet} costs={costs} busy={busy} onClose={onClose} closeRef={closeRef} cancelReason={cancelReason} />
            : <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-900">هیچ ردیف این سند قیمت ندارد، پس هزینه روی کالایی نمی‌نشیند. اول قیمت ردیف‌ها را در «اصلاح بهای خرید» بنویسید.</p>}
          <PurchaseCostList sheet={sheet} cancel={costs.cancel} busy={busy} reason={cancelReason} onReasonChange={setCancelReason} />
        </div>
      ) : costs.sheet.isError
        ? <ErrorStateView compact title="هزینه‌های سند خوانده نشد" description={errorMessageOf(costs.sheet.error) || undefined} onRetry={async () => { await costs.sheet.refetch(); }} />
        : <p className="py-10 text-center text-xs text-slate-500">در حال خواندن هزینه‌های سند...</p>}
    </Modal>
  );
}
