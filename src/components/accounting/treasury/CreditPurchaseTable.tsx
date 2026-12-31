import React, { useMemo } from 'react';
import { ListStateRow } from '../../common/ListState';
import { useVoidCreditPurchaseMutation } from '../../../hooks/accounting/useCreditPurchaseQueries';
import { rialDisplayOf } from '../../../lib/rialDisplay';
import { creditPurchaseTitle, type CreditPurchase } from '../../../lib/treasury/creditPurchase';
import { settlementSourceLabel } from '../../../lib/treasury/settlementAllocation';
import { formatPersianCode, formatPersianDate } from '../../../utils';
import { VoidWithReason } from './VoidWithReason';

interface Props {
  rows: CreditPurchase[];
  read: React.ComponentProps<typeof ListStateRow>['read'];
  appCurrency: string;
  onVoidTyping: (reason: string) => void;
}

/** v12 request 20: the purchases on credit, what is left of each and the payments on it */
export const CreditPurchaseTable: React.FC<Props> = ({ rows, read, appCurrency, onVoidTyping }) => {
  const rial = useMemo(() => rialDisplayOf(appCurrency), [appCurrency]);
  const voidMutation = useVoidCreditPurchaseMutation();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px] text-right">
        <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500">
          <tr>
            <th className="p-2">تاریخ</th>
            <th className="p-2">تأمین‌کننده</th>
            <th className="p-2">شماره</th>
            <th className="p-2">حساب</th>
            <th className="p-2">مبلغ</th>
            <th className="p-2">مانده</th>
            <th className="p-2">پرداخت‌ها</th>
            <th className="p-2">سند</th>
            <th className="p-2"><span className="sr-only">کار</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
          {rows.length === 0 && <ListStateRow colSpan={9} read={read} empty="هنوز خرید نسیه‌ای ثبت نشده است." />}
          {rows.map(r => (
            <tr key={r.id} className={r.status === 'voided' ? 'opacity-50 line-through' : ''}>
              <td className="p-2 whitespace-nowrap">{formatPersianDate(r.date)}</td>
              <td className="p-2">{r.supplierName}</td>
              <td className="p-2">{r.reference ? formatPersianCode(r.reference) : '—'}</td>
              <td className="p-2">{r.accountName}{r.projectTitle && <span className="block text-slate-500">{r.projectTitle}</span>}</td>
              <td className="p-2 whitespace-nowrap">{rial.amount(r.amount)}</td>
              <td className="p-2 whitespace-nowrap font-bold">{r.status === 'voided' ? 'ابطال‌شده' : r.remaining > 0 ? rial.amount(r.remaining) : 'پرداخت‌شده'}</td>
              <td className="p-2">
                {r.parts.length === 0 ? '—' : r.parts.map(part => (
                  <span key={part.id} className="block">
                    {settlementSourceLabel(part.source)} {part.source === 'colleague_expense' ? part.status : formatPersianCode(part.sourceNumber)}: {rial.amount(part.amount)}
                  </span>
                ))}
              </td>
              <td className="p-2">{r.voucherNumber ? formatPersianCode(String(r.voucherNumber)) : '—'}</td>
              <td className="p-2">
                {r.status === 'active' && (
                  <VoidWithReason name={`خرید نسیهٔ ${formatPersianCode(creditPurchaseTitle(r))}`} isPending={voidMutation.isPending} onTyping={onVoidTyping}
                    onVoid={async reason => { await voidMutation.mutateAsync({ id: r.id, reason }); }} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
