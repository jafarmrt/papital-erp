import type { ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { formatPersianCode, formatPersianDate, formatPersianNumber } from '../../utils';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { payrollStatusLabel } from '../../lib/payroll/payrollStatusLabels';
import type { SellerMonthDetail, SellerMonthFigures } from '../../lib/salesCommission/commissionReport';

const CELL = 'p-2.5';
const TABLE = 'phone-cards w-full text-right border-collapse text-xs text-slate-700 dark:text-slate-200';
const HEAD = 'bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 font-black';

/** «۳ درصد»; a seller without a percent earns nothing and is said so */
export const percentText = (percent: string): string => (Number(percent) > 0 ? `${formatPersianNumber(Number(percent))} درصد` : 'تعیین نشده');

/** How far the month is from its target */
export function TargetProgress({ seller }: { seller: SellerMonthFigures }) {
  const rial = useRialDisplay();
  const target = Number(seller.target);
  if (!(target > 0)) return <span>ندارد</span>;
  const share = Math.max(0, Math.floor((Number(seller.sales) / target) * 100));
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <span className="font-mono">{rial.amount(seller.target)}</span>
      {seller.targetReached
        ? <span className="inline-flex items-center gap-0.5 text-emerald-700 dark:text-emerald-300 font-bold"><CheckCircle2 size={13} aria-hidden="true" />رسیده</span>
        : <span className="text-amber-800 dark:text-amber-300 font-bold">{`${formatPersianNumber(Math.min(share, 99))}٪ آن`}</span>}
    </span>
  );
}

/** v12 evaluation: the month of one seller, with the invoices behind the numbers; on the page of everyone and on the seller's own */
export function SellerMonthPanel({ detail, own = false }: { detail: SellerMonthDetail; own?: boolean }) {
  const rial = useRialDisplay();
  const { seller } = detail;
  const signed = (amount: string) => <span dir="ltr" className="font-mono">{rial.number(amount)}</span>;
  return (
    <div className="space-y-4">
      {seller ? (
        <>
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Figure label="فروش ماه" value={rial.amount(seller.sales)} note="پس از تخفیف و برگشت، بی مالیات و ارسال" />
            <Figure label="هدف ماه" value={<TargetProgress seller={seller} />} note={Number(seller.targetBonus) > 0 ? `پاداش هدف: ${rial.amount(seller.targetBonus)}` : ''} />
            <Figure label="دریافت‌شده برای کالا" value={rial.amount(seller.base)} note={`درصد پورسانت: ${percentText(seller.percent)}`} />
            <Figure strong label="پورسانت این ماه" value={rial.amount(seller.total)} note={Number(seller.bonus) > 0 ? `با ${rial.amount(seller.bonus)} پاداش هدف` : ''} />
          </dl>
          {!detail.monthOver && <Note>{`این ماه هنوز تمام نشده است؛ عددها تا ${formatPersianDate(detail.countedTo)} است و پاداش هدف روز آخر ماه حساب می‌شود.`}</Note>}
          {Number(seller.left) > 0 && <Note>{`تا پایان این ماه ${rial.amount(seller.left)} پورسانت هنوز در فیشی نیامده است.`}</Note>}
          {Number(seller.left) < 0 && <Note>{`${rial.amount(Math.abs(Number(seller.left)))} بیش از پورسانت در فیش‌ها آمده است (برگشت فروش یا لغو دریافت پس از فیش) و از پورسانت فیش بعدی کم می‌شود.`}</Note>}
        </>
      ) : <Note>{`در این ماه فروش یا پورسانتی به نام ${own ? 'شما' : 'این شخص'} نیست.`}</Note>}

      {detail.invoices.length > 0 && (
        <Section title="فاکتورهای پشت این عددها">
          <table className={TABLE}>
            <thead><tr className={HEAD}>
              <th className={CELL}>فاکتور</th><th className={CELL}>خریدار</th><th className={CELL}>تاریخ</th><th className={CELL}>{`فروش ماه (${rial.label})`}</th><th className={CELL}>{`دریافت‌شده برای کالا (${rial.label})`}</th><th className={CELL}>{`پورسانت (${rial.label})`}</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {detail.invoices.map(invoice => (
                <tr key={invoice.invoiceId}>
                  <td className={`${CELL} font-mono font-black`} data-phone="title">{formatPersianCode(invoice.refNumber)}{invoice.returned && <span className="ms-2 font-sans text-[11px] font-bold text-amber-800 dark:text-amber-300">برگشت دارد</span>}</td>
                  <td className={CELL} data-label="خریدار">{invoice.customer}</td>
                  <td className={`${CELL} font-mono`} data-label="تاریخ">{formatPersianDate(invoice.date)}</td>
                  <td className={CELL} data-label="فروش ماه">{signed(invoice.sales)}</td>
                  <td className={CELL} data-label="دریافت‌شده برای کالا">{signed(invoice.base)}</td>
                  <td className={`${CELL} font-bold`} data-label="پورسانت">{signed(invoice.commission)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
      {detail.invoicesWithoutRate.length > 0 && (
        <Note>{`فاکتور ارزی بی نرخ تبدیل: ${detail.invoicesWithoutRate.map(formatPersianCode).join('، ')}. تا نرخ آن ثبت نشود پورسانت ندارد.`}</Note>
      )}
      {detail.payslips.length > 0 && (
        <Section title="پورسانت در فیش‌های این ماه">
          <ul className="divide-y divide-slate-100 dark:divide-slate-700 text-xs">
            {detail.payslips.map(payslip => (
              <li key={payslip.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2">
                <span>{`فیش ${formatPersianCode(payslip.payrollNumber)} (${payrollStatusLabel(payslip.status)})`}{payslip.reason && <span className="block text-[11px] text-slate-500 dark:text-slate-400">{`محاسبه‌شده ${rial.amount(payslip.calculated)}؛ دلیل تغییر: ${payslip.reason}`}</span>}</span>
                <span className="font-mono font-black">{rial.amount(payslip.paid)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

function Figure({ label, value, note, strong = false }: { label: string; value: ReactNode; note: string; strong?: boolean }) {
  return (
    <div className={`rounded-2xl border p-3 ${strong ? 'bg-emerald-50 border-emerald-200 dark:bg-emerald-900/30 dark:border-emerald-800' : 'bg-white border-slate-200 dark:bg-slate-800 dark:border-slate-700'}`}>
      <dt className="text-[11px] font-bold text-slate-600 dark:text-slate-400">{label}</dt>
      <dd className="mt-1 text-sm font-black text-slate-900 dark:text-white">{value}</dd>
      {note && <dd className="mt-1 text-[11px] font-bold text-slate-600 dark:text-slate-400">{note}</dd>}
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="text-xs font-bold leading-6 text-slate-600 dark:text-slate-300">{children}</p>;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 overflow-x-auto">
      <h3 className="p-3 text-xs font-black text-slate-800 dark:text-slate-100">{title}</h3>
      {children}
    </section>
  );
}
