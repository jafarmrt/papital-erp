import { fin } from '../financialDecimal';
import { currencyScale } from '../currencyScale';
/**
 * v9.0.345 (TD-802، یافته B08-33): حساب تسویه فاکتور به ارز همان فاکتور. سرور تراکنش خزانه‌ای را که ارزش با ارز حساب
 * فرق کند رد می‌کند (`createTreasuryTransaction`)، پس فرم تسویه فقط حساب‌های هم‌ارز را نشان می‌دهد و از میان آن‌ها
 * حساب هم‌نوع روش انتخابی (از نسخهٔ ۱۲: واریز ← بانک، کارت‌خوان ← کارت‌خوان، نقد ← صندوق) و سپس بانک را از پیش برمی‌گزیند؛ پیش‌تر نخستین حساب بی توجه به ارز انتخاب می‌شد. حساب بی ارز ریالی است
 * (همان قاعده `/accounting/bank-accounts/options`).
 */
export interface SettlementAccountChoice {
  id: number;
  type?: string;
  currency?: string | null;
}

export const accountCurrencyOf = (account: SettlementAccountChoice): string => account.currency || 'IRR';

export function settlementAccountsFor<T extends SettlementAccountChoice>(accounts: readonly T[], currency: string): T[] {
  return accounts.filter(account => accountCurrencyOf(account) === currency);
}

export type SettlementMethod = 'pos' | 'bank_transfer' | 'cash';

const ACCOUNT_TYPE_OF: Record<SettlementMethod, string> = { bank_transfer: 'bank', pos: 'pos', cash: 'cash' };

/** The account the form starts with: one of the chosen way of paying, then a bank account, a card reader, or the first there is */
export function defaultSettlementAccountId(accounts: readonly SettlementAccountChoice[], currency: string, method: SettlementMethod = 'bank_transfer'): number | '' {
  const usable = settlementAccountsFor(accounts, currency);
  const ofType = (type: string) => usable.find(account => account.type === type);
  const preferred = ofType(ACCOUNT_TYPE_OF[method]) ?? ofType('bank') ?? ofType('pos') ?? usable[0];
  return preferred ? preferred.id : '';
}

/** Another way of paying takes an account of its own kind; a chosen account of that kind stays. With none of that kind a bank account stays, and a cash box or card reader gives way to the form's first choice */
export function accountForMethod(accounts: readonly SettlementAccountChoice[], currency: string, method: SettlementMethod, chosen: number | ''): number | '' {
  const ofMethod = settlementAccountsFor(accounts, currency).filter(account => account.type === ACCOUNT_TYPE_OF[method]);
  if (ofMethod.some(account => account.id === chosen)) return chosen;
  if (ofMethod.length > 0) return ofMethod[0].id;
  const kept = accounts.find(account => account.id === chosen);
  return kept && kept.type !== 'cash' && kept.type !== 'pos' ? chosen : defaultSettlementAccountId(accounts, currency, method);
}

/**
 * v10.0.212 (OBS-R1-100): «نصف مانده» با مقیاس ارز سند گرد می‌شود (ریال بی‌اعشار، ارز خارجی دو رقم)؛ پیش‌تر
 * `Math.round` سنت‌های ارز خارجی را می‌انداخت (۱۰٫۰۵ دلار → ۵).
 */
export function halfRemainingAmount(remaining: number, currency: string | null | undefined): string {
  return fin(remaining).divide(2, currencyScale(currency)).toString();
}
