import { useMemo, useState } from 'react';
import { PackageSearch } from 'lucide-react';
import { usePurchaseAdvancesQuery } from '../../../hooks/accounting/useTreasuryQueries';
import { useHistoryImportOpen } from '../../../hooks/queries/useHistoryImportStatusQuery';
import { readStateOf } from '../../../lib/readState';
import { rialDisplayOf } from '../../../lib/rialDisplay';
import type { PurchaseAdvance } from '../../../lib/treasury/purchaseAdvance';
import { formatPersianCode, formatPersianDate, formatPersianNumber } from '../../../utils';
import { ListStateRow } from '../../common/ListState';
import { Modal } from '../../common/Modal';

interface Props {
  appCurrency: string;
  /** opens «نشاندن روی فاکتورها» of a payment; absent for a user who may not put money on documents */
  onAllocate?: (advance: PurchaseAdvance) => void;
}

const refsText = (refs: string[]) => refs.map(ref => formatPersianCode(ref)).join('، ');
const stateText = (missing: string[]) => (missing[0] ? `منتظر رسید ${refsText(missing)}` : 'رسید آمده و این مبلغ اضافه مانده است');

/**
 * v12 request 18: «پیش‌پرداخت‌های منتظر رسید», the supplier payments of the history import made before their goods came in
 * that still have money on account. The button is there only while there is one (or the list was not read).
 */
export function PurchaseAdvances({ appCurrency, onAllocate }: Props) {
  const [open, setOpen] = useState(false);
  const query = usePurchaseAdvancesQuery();
  // after «پایان ورود سابقه» no numbered receipt comes in any more, so only the way by hand is left
  const importOpen = useHistoryImportOpen(open);
  const rial = useMemo(() => rialDisplayOf(appCurrency), [appCurrency]);
  const advances = Array.isArray(query.data) ? query.data : [];
  if (advances.length === 0 && !query.isError && !open) return null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/60 rounded-xl border border-amber-200 dark:border-amber-800/60 transition cursor-pointer">
        <PackageSearch size={14} />
        پیش‌پرداخت‌های منتظر رسید{advances.length > 0 && ` (${formatPersianNumber(advances.length)})`}
      </button>
      <Modal isOpen={open} onClose={() => setOpen(false)} size="3xl" title="پیش‌پرداخت‌های منتظر رسید"
        subtitle="پولی که پیش از رسیدن کالا به تأمین‌کننده داده شده و هنوز علی‌الحساب است"
        icon={<PackageSearch className="w-5 h-5 text-amber-600" />}>
        <div className="space-y-3">
          <p className="text-xs leading-6 text-slate-600 dark:text-slate-300">
            {importOpen && 'وقتی رسید خرید با همان شمارهٔ فاکتور مرجع از اکسل انبار وارد شود، خودش از این پول تسویه می‌شود. '}
            رسیدی که با دست ثبت شده شماره ندارد؛ پول آن را با «نشاندن روی فاکتورها» وصل کنید.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500">
                <tr>
                  <th className="p-2">تاریخ</th>
                  <th className="p-2">تأمین‌کننده</th>
                  <th className="p-2">شمارهٔ فاکتور مرجع</th>
                  <th className="p-2">مبلغ پرداخت</th>
                  <th className="p-2">علی‌الحساب</th>
                  <th className="p-2">وضعیت</th>
                  {onAllocate && <th className="p-2"><span className="sr-only">کار</span></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {advances.length === 0 && <ListStateRow colSpan={onAllocate ? 7 : 6} read={readStateOf(query)} empty="پیش‌پرداختی منتظر رسید نیست." />}
                {advances.map(a => (
                  <tr key={a.treasuryId}>
                    <td className="p-2 whitespace-nowrap">{formatPersianDate(a.date)}</td>
                    <td className="p-2">{a.supplierName}</td>
                    <td className="p-2">{refsText(a.refs)}</td>
                    <td className="p-2 whitespace-nowrap">{rial.money(a.amount, a.currency)}</td>
                    <td className="p-2 font-bold whitespace-nowrap">{rial.money(a.left, a.currency)}</td>
                    <td className="p-2">{stateText(a.missingRefs)}</td>
                    {onAllocate && (
                      <td className="p-2">
                        <button type="button" className="font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap cursor-pointer" onClick={() => { setOpen(false); onAllocate(a); }}>نشاندن روی فاکتورها</button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>
    </>
  );
}
