import { Info } from 'lucide-react';
import { Modal } from '../common/Modal';
import { formatPersianCode } from '../../utils';
import { jalaliMonthLabel } from '../../utils/calendarDate';
import { fin } from '../../lib/financialDecimal';
import { useShownRial } from '../../contexts/RialDisplayContext';
import type { SalaryMonthDifference } from '../../lib/payroll/fixedSalaryProration';

/**
 * v12 (full review fixes, package 2): after a salary change, the months whose issued payslips hold another fixed salary than
 * the one just saved. A payslip is never recalculated, so the window names them and says what can be done.
 */
export function PayslipSalaryDifferenceNotice({ months, onClose }: { months: SalaryMonthDifference[]; onClose: () => void }) {
  const rial = useShownRial();
  const isLess = (m: SalaryMonthDifference) => fin(m.difference).isNegative();
  return (
    <Modal
      isOpen={months.length > 0}
      onClose={onClose}
      title="فیش‌هایی که با حقوق ثبت‌شده یکی نیستند"
      icon={<Info className="text-blue-600 shrink-0 w-5 h-5" aria-hidden="true" />}
      size="md"
      footer={<button type="button" onClick={onClose} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold">متوجه شدم</button>}
    >
      <div className="space-y-3 text-xs leading-6 text-slate-700">
        <p>حقوق ذخیره شد. مبلغ فیش صادرشده خودبه‌خود عوض نمی‌شود. حقوق ثابت فیش‌های ماه‌های زیر با حقوقی که اکنون ثبت است فرق دارد.</p>
        {/* before the list: with many months the text after it is out of view */}
        <p className="font-bold text-slate-800">اگر مبلغ فیش همان وقت درست بوده و حقوق آن زمان در فهرست حقوق نیست، آن را با تاریخ شروعش وارد کنید و برای آن ماه فیش تازه‌ای صادر نکنید.</p>
        <ul className="list-disc ps-5 space-y-1">
          {months.map(m => (
            <li key={m.month}>
              <span className="font-bold text-slate-800">{jalaliMonthLabel(m.month)}</span>: {rial.amount(fin(m.difference).abs().toString())} {isLess(m) ? 'کمتر' : 'بیشتر'} (فیش {m.payslips.map(formatPersianCode).join('، ')})
            </li>
          ))}
        </ul>
        {months.some(isLess) && <p>اگر حقوق درست ثبت شده و ماهی کمتر پرداخت شده، برای همان ماه یک فیش دیگر صادر کنید؛ تفاوت آن ماه در همان فیش می‌آید، همراه روزها و کارکردهایی که هنوز فیش ندارند.</p>}
        {months.some(m => !isLess(m)) && <p>اگر حقوق درست ثبت شده و ماهی بیشتر حساب شده، فیش پرداخت‌نشده را ابطال و دوباره صادر کنید (فیشی را که همه روزهایش پس از پایان همکاری است فقط ابطال کنید). فیش پرداخت‌شده همان‌طور می‌ماند.</p>}
      </div>
    </Modal>
  );
}
