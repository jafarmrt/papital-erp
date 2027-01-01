import { XCircle } from 'lucide-react';
import { useCancelProforma, type OpenProformaRef } from '../../hooks/documents/useOpenProforma';
import { ActionMenu } from '../ActionMenu';

/** v12 evaluation: «لغو پیش‌فاکتور» in the three-dot menu of an open proforma, for who may cancel it */
export function CancelProformaMenu({ proforma, disabled = false }: { proforma: OpenProformaRef; disabled?: boolean }) {
  const { cancel, cancelling } = useCancelProforma();
  return (
    <ActionMenu title="کارهای بیشتر این پیش‌فاکتور" items={[
      { label: 'لغو پیش‌فاکتور', icon: XCircle, variant: 'danger', disabled: disabled || cancelling, onClick: () => void cancel(proforma) },
    ]} />
  );
}
