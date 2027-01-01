import { useShownRial } from '../../../contexts/RialDisplayContext';
import { NO_SUPPLIER_TEXT, unpricedGoodsText, type PurchaseReturnSheet } from '../../../lib/documents/purchaseReturn';
import { draftOfReturn } from '../../../lib/documents/purchaseReturnForm';
import { docAmountFormatOf, type DocAmountFormat } from '../../../lib/invoices/invoiceListDocuments';
import { CodeText } from '../../common/CodeText';
import { formatPersianDate } from '../../../utils';
import { SupplierReturnLines } from './SupplierReturnLines';

export const CLOSE_BUTTON = 'px-4 py-2 text-xs font-bold border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 cursor-pointer disabled:opacity-50';

/** A receipt with nothing left to give back: why, and what went back before */
export function NothingToReturn({ sheet, close }: { sheet: PurchaseReturnSheet; close: () => void }) {
  const amounts = docAmountFormatOf(sheet.currency, useShownRial());
  return (
    <div className="space-y-4">
      <p className="text-xs font-bold leading-6 text-slate-700">{sheet.hasSupplier ? 'از این خرید چیزی برای برگشت به تأمین‌کننده نمانده است.' : NO_SUPPLIER_TEXT}</p>
      {sheet.hasSupplier && sheet.goods.length > 0 && <SupplierReturnLines sheet={sheet} lines={draftOfReturn(sheet, sheet.date).lines} amounts={amounts} disabled onChange={() => {}} />}
      {sheet.hasSupplier && <UnpricedGoodsNote sheet={sheet} />}
      <EarlierReturns sheet={sheet} amounts={amounts} />
      <div className="flex justify-end"><button type="button" onClick={close} className={CLOSE_BUTTON}>بستن</button></div>
    </div>
  );
}

/** Goods of the receipt the window does not offer, and what to do with them */
export function UnpricedGoodsNote({ sheet }: { sheet: PurchaseReturnSheet }) {
  if (sheet.unpriced.length === 0) return null;
  return <ul className="text-xs leading-6 text-slate-600">{sheet.unpriced.map(goods => <li key={goods.itemId}>{unpricedGoodsText(goods)}</li>)}</ul>;
}

export function EarlierReturns({ sheet, amounts }: { sheet: PurchaseReturnSheet; amounts: DocAmountFormat }) {
  if (sheet.returns.length === 0) return null;
  return (
    <section className="border-t border-slate-100 pt-3">
      <h4 className="text-xs font-black text-slate-700 mb-1">برگشت‌های قبلی این خرید</h4>
      <ul className="text-xs leading-6 text-slate-600">
        {sheet.returns.map(r => (
          <li key={r.id}>برگشت <CodeText value={r.refNumber} /> در {formatPersianDate(r.date)}{!sheet.amountsHidden && `، ${amounts.number(r.amount)} ${amounts.label}`}</li>
        ))}
      </ul>
    </section>
  );
}
