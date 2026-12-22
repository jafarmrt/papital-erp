import { AlertTriangle } from 'lucide-react';
import { fin } from '../../../lib/financialDecimal';
import type { AgingKind } from '../../../lib/reports/agingReport';
import type { OpenBalance } from '../../../lib/reports/openBalance';

const WORDS: Record<AgingKind, { documents: string; cheques: string; advance: string; account: string }> = {
  receivable: { documents: 'فاکتورهای باز', cheques: 'چک‌های وصول‌نشده', advance: 'پیش‌دریافت از مشتریان', account: 'حساب مشتری' },
  payable: { documents: 'خریدهای باز', cheques: 'چک‌های ما که هنوز وصول نشده', advance: 'پیش‌پرداخت به تأمین‌کنندگان', account: 'حساب تأمین‌کننده' },
};

interface OpenBalanceLinesProps {
  balance: OpenBalance;
  /** the amount in words of the page, with its unit */
  amount: (value: string) => string;
}

/**
 * v12: what is in «مطالبات از مشتریان» or «بدهی به تأمین‌کنندگان» and what stands beside it, the same words on both
 * dashboards and the aging report. A line without an amount is left out.
 */
export function OpenBalanceLines({ balance, amount }: OpenBalanceLinesProps) {
  const words = WORDS[balance.kind];
  const has = (value: string) => !fin(value).isZero();
  const waiting = [
    has(balance.draftAdded) && `شامل ${amount(balance.draftAdded)} در انتظار تأیید`,
    has(balance.draftDeducted) && `پس از کسر ${amount(balance.draftDeducted)} در انتظار تأیید`,
  ].filter(Boolean);
  return (
    <span className="block space-y-0.5 text-[11px] leading-5 text-slate-600 dark:text-slate-300" data-testid={`open-balance-${balance.kind}`}>
      {has(balance.bouncedCheques) && (
        <span className="flex items-center gap-1 font-bold text-rose-700 dark:text-rose-300">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden />چک برگشتی: {amount(balance.bouncedCheques)}
        </span>
      )}
      {(has(balance.pendingCheques) || has(balance.bouncedCheques)) && (
        <span className="block">
          {words.documents}: {amount(balance.openDocuments)}
          {has(balance.pendingCheques) && `، ${words.cheques}: ${amount(balance.pendingCheques)}`}
        </span>
      )}
      {has(balance.chequesInDocuments) && (
        <span className="block">{amount(balance.chequesInDocuments)} از این چک‌ها به {words.account} برگشته و دوباره جمع نشده است</span>
      )}
      {waiting.length > 0 && <span className="block text-amber-700 dark:text-amber-300">{waiting.join('، ')}</span>}
      {has(balance.advance) && <span className="block">بدون {amount(balance.advance)} {words.advance}</span>}
    </span>
  );
}
