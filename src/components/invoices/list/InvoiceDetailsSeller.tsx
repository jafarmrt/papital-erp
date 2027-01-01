import { useId, useState } from 'react';
import { UserRound } from 'lucide-react';
import { useHasAnyPermission, useHasPermission } from '../../../contexts/AuthContext';
import { useDocumentSeller } from '../../../hooks/documents/useDocumentSeller';
import { useDocumentDetailChange, type DocumentDetailRowProps } from '../../../hooks/invoices/useDocumentDetailChange';
import { READ_PERMISSIONS } from '../../../lib/recordReadPermissions';
import { SELLER_LABEL } from '../../../lib/reports/saleSeller';
import { takesSeller } from '../../../lib/transactions/documentSeller';
import { DocumentSellerPicker } from '../../documents/DocumentSellerPicker';
import { DETAIL_ROW_BUTTON, DETAIL_ROW_CLASS, DetailRowActions } from './DetailRowActions';

/**
 * v12 evaluation: the seller of a recorded sales document. A holder of `documents.edit` names, changes or takes them off here,
 * also on a final one: the sale moves to them in the sales report, and no amount, stock or voucher moves.
 */
export function InvoiceDetailsSeller(props: DocumentDetailRowProps) {
  const mayEdit = useHasPermission('documents.edit');
  const readsPersonnel = useHasAnyPermission(READ_PERMISSIONS.personnel);
  const canEdit = mayEdit && readsPersonnel;
  if (!takesSeller(props.doc.type) || (!canEdit && !props.doc.sellerPersonnelId)) return null;
  return <SellerRow {...props} canEdit={canEdit} />;
}

function SellerRow({ canEdit, ...props }: DocumentDetailRowProps & { canEdit: boolean }) {
  const { doc, locked } = props;
  const change = useDocumentSeller();
  const inputId = useId();
  /** the seller being chosen, with the version of the document it is chosen over (docs/rules/data.md «Record Versions») */
  const [chosen, setChosen] = useState<{ seller: { id: number; name: string } | null; version: number | undefined } | null>(null);
  const current = doc.sellerPersonnelId ? { id: doc.sellerPersonnelId, name: doc.sellerName ?? '' } : null;
  const changed = chosen !== null && (chosen.seller?.id ?? null) !== (current?.id ?? null);
  const { saving, run } = useDocumentDetailChange(props, chosen !== null, changed);

  const save = async () => {
    if (!chosen || !changed || saving) return;
    const over = await run(async () => {
      const saved = await change.mutateAsync({ document: { id: doc.id, version: chosen.version }, sellerPersonnelId: chosen.seller?.id ?? null });
      return {
        message: saved.sellerPersonnelId ? `${SELLER_LABEL} ثبت شد.` : `${SELLER_LABEL} برداشته شد.`,
        changed: { version: saved.version ?? undefined, sellerPersonnelId: saved.sellerPersonnelId, sellerName: saved.sellerPersonnelId ? chosen.seller?.name ?? null : null },
      };
    }, `${SELLER_LABEL} ذخیره نشد.`);
    if (over) setChosen(null);
  };

  return (
    <section aria-label={SELLER_LABEL} className={DETAIL_ROW_CLASS}>
      <UserRound size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
      {chosen ? (
        <>
          <label htmlFor={inputId} className="font-bold text-slate-700">{SELLER_LABEL}:</label>
          <div className="w-64 max-w-full"><DocumentSellerPicker id={inputId} seller={chosen.seller} disabled={saving} onChange={seller => setChosen({ ...chosen, seller })} /></div>
          <DetailRowActions saving={saving} disabled={!changed} onSave={() => void save()} onCancel={() => setChosen(null)} />
        </>
      ) : (
        <>
          <span className="font-bold text-slate-700">{SELLER_LABEL}:</span>
          <span>{current ? current.name || '-' : 'ندارد'}</span>
          {canEdit && (
            <button type="button" onClick={() => setChosen({ seller: current, version: doc.version })} disabled={locked} className={DETAIL_ROW_BUTTON}>
              {current ? 'تغییر فروشنده' : 'تعیین فروشنده'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
