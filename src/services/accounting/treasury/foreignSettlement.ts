import { ValidationError } from '../../../errors/customErrors.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { foreignSettlementAmount, isSettlementCurrency, isSettlementRate } from '../../../lib/treasury/foreignSettlement.js';
import { normalizeTreasuryCurrency, sameTreasuryCurrency } from '../../../lib/treasury/treasuryCurrency.js';

/**
 * v12: a rial receipt or payment that settles a foreign balance of a customer or supplier (`foreignSettlement.ts` in
 * `src/lib/treasury`). Its voucher takes the rials to the bank and the units off the party, with the exchange difference
 * of the party's own rate (`partyForeignMoveRows`), so it always has a voucher and a party known by id.
 */

export interface ForeignSettlement {
  currency: string;
  /** rials per unit, as the two sides agreed */
  rate: FinancialDecimal;
  /** the units the rials come to, four decimals */
  amount: FinancialDecimal;
}

const refusal = (message: string, code: string) => new ValidationError(message, undefined, code);

/** The settlement as sent, checked before anything is locked; null when the row settles in its own currency */
export function readForeignSettlement(data: {
  amount: DecimalValue;
  settlementCurrency?: string | null;
  settlementRate?: DecimalValue | null;
  partyType: string;
  partyId?: number | null;
  documentId?: number | null;
  createVoucher?: boolean;
}): ForeignSettlement | null {
  // an empty currency and the rial both mean the row's own rials
  const sent = data.settlementCurrency && !sameTreasuryCurrency(data.settlementCurrency, 'IRR') ? data.settlementCurrency : null;
  const rateSent = data.settlementRate !== null && data.settlementRate !== undefined && data.settlementRate !== '';
  if (!sent && !rateSent) return null;
  if (!sent || !isSettlementCurrency(sent)) {
    throw refusal('ارزی را که این مبلغ ریالی تسویه می‌کند از فهرست انتخاب کنید.', 'TREASURY_SETTLEMENT_CURRENCY_INVALID');
  }
  if (!isSettlementRate(data.settlementRate)) {
    throw refusal('برای تسویهٔ حساب ارزی با ریال، نرخ توافقی (ریال برای هر واحد ارز) را وارد کنید.', 'TREASURY_SETTLEMENT_RATE_REQUIRED');
  }
  if ((data.partyType !== 'customer' && data.partyType !== 'supplier') || !data.partyId) {
    throw refusal('تسویهٔ حساب ارزی با ریال فقط برای مشتری یا تأمین‌کننده‌ای است که از فهرست طرف حساب‌ها انتخاب شده باشد.', 'TREASURY_SETTLEMENT_PARTY_REQUIRED');
  }
  if (data.createVoucher === false) {
    throw refusal('تسویهٔ حساب ارزی با ریال بی سند حسابداری ثبت نمی‌شود، چون مقدار ارزی و تفاوت نرخ آن در همان سند است.', 'TREASURY_SETTLEMENT_VOUCHER_REQUIRED');
  }
  if (data.documentId) {
    throw refusal('مبلغ ریالی به فاکتور ارزی یک‌جا وصل نمی‌شود؛ سهم فاکتور را به ارز همان فاکتور بفرستید.', 'TREASURY_SETTLEMENT_WITH_DOCUMENT');
  }
  if (!fin(data.amount).round(0).equals(data.amount)) {
    throw refusal('مبلغ ریالی تسویهٔ حساب ارزی باید بی اعشار باشد.', 'TREASURY_SETTLEMENT_RIAL_WHOLE');
  }
  const rate = fin(data.settlementRate as DecimalValue).round(4);
  const amount = foreignSettlementAmount(data.amount, rate);
  if (!amount.isPositive()) {
    throw refusal('مقدار ارزی این مبلغ با این نرخ صفر می‌شود؛ مبلغ یا نرخ را درست کنید.', 'TREASURY_SETTLEMENT_ZERO');
  }
  return { currency: String(normalizeTreasuryCurrency(sent)), rate, amount };
}

/** Rial money only: a foreign account settles in its own currency, at the rate of the row */
export function assertRialSettlementRow(settlement: ForeignSettlement | null, rowCurrency: string): void {
  if (settlement && !sameTreasuryCurrency(rowCurrency, 'IRR')) {
    throw refusal('تسویهٔ حساب ارزی با ریال فقط از حساب ریالی ثبت می‌شود؛ دریافت و پرداخت ارزی نرخ خود را دارد.', 'TREASURY_SETTLEMENT_RIAL_ACCOUNT');
  }
}
