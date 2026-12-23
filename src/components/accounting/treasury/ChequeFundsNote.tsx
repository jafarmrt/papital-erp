import type { Cheque } from '../../../types';
import { useHasAnyPermission } from '../../../contexts/AuthContext';
import { useChequeFunds } from '../../../hooks/accounting/useChequeFunds';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { READ_PERMISSIONS } from '../../../lib/recordReadPermissions';
import { chequeNeedsFunds } from '../../../lib/treasury/chequeFunds';

/**
 * Full review fixes, package 11: under the amount of an open paid cheque, whether its account holds enough for it. Only
 * for a reader of the treasury balances.
 */
export function ChequeFundsNote({ cheque }: { cheque: Pick<Cheque, 'id' | 'type' | 'status' | 'currency'> }) {
  const canSeeBalances = useHasAnyPermission(READ_PERMISSIONS.bankAccounts);
  return canSeeBalances && chequeNeedsFunds(cheque) ? <FundsOf chequeId={cheque.id} /> : null;
}

function FundsOf({ chequeId }: { chequeId: number }) {
  const rial = useRialDisplay();
  const { data } = useChequeFunds();
  const row = data?.find(r => r.chequeId === chequeId);
  // nothing is said of a cheque that is newer than the figures at hand
  if (!row) return null;
  const [text, color] = row.bankAccountTitle === null ? ['حساب بانکی این چک معلوم نیست', 'text-slate-500 dark:text-slate-400']
    : row.shortage > 0 ? [`«${row.bankAccountTitle}» تا این روز ${rial.amount(row.shortage)} کم دارد`, 'text-rose-700 dark:text-rose-300']
      : [`ماندهٔ «${row.bankAccountTitle}» کافی است`, 'text-emerald-700 dark:text-emerald-300'];
  return <div className={`font-sans text-[10px] font-bold mt-0.5 ${color}`}>{text}</div>;
}

/** What «کافی است» means, once under the table when an open paid cheque is in it */
export function ChequeFundsLegend({ cheques }: { cheques: ReadonlyArray<Pick<Cheque, 'type' | 'status' | 'currency'>> }) {
  const canSeeBalances = useHasAnyPermission(READ_PERMISSIONS.bankAccounts);
  if (!canSeeBalances || !cheques.some(chequeNeedsFunds)) return null;
  return (
    <p className="px-4 py-3 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-700/60">
      زیر مبلغ هر چک پرداختی باز، ماندهٔ امروز حساب آن با همهٔ چک‌های پرداختی باز همان حساب که تا همان روز سررسید می‌شوند سنجیده شده است.
    </p>
  );
}
