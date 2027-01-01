import { ListTree, Target } from 'lucide-react';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { fin } from '../../lib/financialDecimal';
import type { ReadState } from '../../lib/readState';
import type { SellerMonthFigures } from '../../lib/salesCommission/commissionReport';
import { ListStateRow } from '../common/ListState';
import { TargetProgress, percentText } from './SellerMonthPanel';

const CELL = 'p-3';
const ACTION = 'px-2.5 py-1.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer';

/** The sellers of a month, one row each */
export function CommissionMonthTable({ sellers, read, onDetail, onTerms }: {
  sellers: SellerMonthFigures[];
  read: ReadState;
  onDetail: (seller: SellerMonthFigures) => void;
  /** left out for a reader who may not change the numbers */
  onTerms?: (seller: SellerMonthFigures) => void;
}) {
  const rial = useRialDisplay();
  const signed = (amount: string) => <span dir="ltr">{rial.number(amount)}</span>;
  const total = (key: 'sales' | 'base' | 'commission' | 'bonus' | 'total') => sellers.reduce((sum, seller) => sum.add(seller[key]), fin(0)).toString();
  return (
    <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-x-auto">
      <table className="phone-cards w-full text-right border-collapse text-xs text-slate-700 dark:text-slate-200">
        <thead>
          <tr className="bg-slate-50 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-700 font-black">
            {['فروشنده', `فروش ماه (${rial.label})`, 'هدف ماه', `دریافت‌شده برای کالا (${rial.label})`, 'درصد', `پورسانت (${rial.label})`, `پاداش هدف (${rial.label})`, `جمع (${rial.label})`, `در فیش نیامده (${rial.label})`, ''].map((title, i) => <th key={title || i} className={CELL}>{title}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
          {sellers.length === 0 ? (
            <ListStateRow colSpan={10} read={read} failedTitle="پورسانت این ماه خوانده نشد" empty="در این ماه فاکتوری با نام فروشنده نیست و برای کسی درصد پورسانت ثبت نشده است." />
          ) : sellers.map(seller => (
            <tr key={seller.personnelId}>
              <td className={`${CELL} font-black text-slate-900 dark:text-white`} data-phone="title">{seller.fullName}</td>
              <td className={`${CELL} font-mono`} data-label="فروش ماه">{signed(seller.sales)}</td>
              <td className={CELL} data-label="هدف ماه"><TargetProgress seller={seller} /></td>
              <td className={`${CELL} font-mono`} data-label="دریافت‌شده برای کالا">{signed(seller.base)}</td>
              <td className={`${CELL} whitespace-nowrap`} data-label="درصد">{percentText(seller.percent)}</td>
              <td className={`${CELL} font-mono`} data-label="پورسانت">{signed(seller.commission)}</td>
              <td className={`${CELL} font-mono`} data-label="پاداش هدف">{signed(seller.bonus)}</td>
              <td className={`${CELL} font-mono font-black text-emerald-700 dark:text-emerald-300`} data-label="جمع">{signed(seller.total)}</td>
              <td className={`${CELL} font-mono`} data-label="در فیش نیامده">{signed(seller.left)}</td>
              <td className={CELL} data-phone="actions">
                <span className="inline-flex gap-1.5 whitespace-nowrap">
                  <button type="button" onClick={() => onDetail(seller)} aria-label={`فاکتورهای ${seller.fullName}`} className={`${ACTION} border-slate-200 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-700`}><ListTree size={13} aria-hidden="true" />فاکتورها</button>
                  {onTerms && <button type="button" onClick={() => onTerms(seller)} aria-label={`هدف و درصد ${seller.fullName}`} className={`${ACTION} border-emerald-200 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-900/30`}><Target size={13} aria-hidden="true" />هدف و درصد</button>}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
        {sellers.length > 1 && (
          <tfoot className="hidden sm:table-footer-group">
            <tr className="bg-slate-50 dark:bg-slate-900/40 border-t border-slate-200 dark:border-slate-700 font-black">
              <td className={CELL}>جمع</td><td className={`${CELL} font-mono`}>{signed(total('sales'))}</td><td /><td className={`${CELL} font-mono`}>{signed(total('base'))}</td><td />
              <td className={`${CELL} font-mono`}>{signed(total('commission'))}</td><td className={`${CELL} font-mono`}>{signed(total('bonus'))}</td><td className={`${CELL} font-mono`}>{signed(total('total'))}</td><td /><td />
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
