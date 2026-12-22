import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { customers, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { settledBalanceLeftover, type PartyForeignRow } from '../../lib/accounting/partySettlement.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { HealthCheckTestResult } from '../../types.js';
import { formatPersianPrice, toPersianDigits } from '../../utils/persianNumber.js';
import { AccountMappingService } from './accountMapping.service.js';

/**
 * v12: rials that a settled foreign balance left on a customer (mapped 1201) or supplier (mapped 3001). A balance of zero in
 * its currency is worth zero rials (`partySettlement.ts`), but a settlement before v12 left the whole exchange difference on
 * the party, and so does a receipt voided after a later one had gone on account because of it. No later move takes these
 * rials off, so the list names each and the manual voucher that does. Nothing is changed by itself (§2.11).
 *
 * A party leaves the list with that voucher: its rial rows of the party in a voucher that also has a row on the exchange gain
 * or loss account are counted against the leftover. A balance with a row without a rate is in the list of
 * `voucherForeignRateHealth.ts` first.
 */
export interface PartyForeignLeftover {
  partyId: number;
  partyName: string;
  partyDeleted: boolean;
  /** the account the rials are on, as the chart names it */
  account: { code: string; name: string };
  currencies: string[];
  /** above zero: a debit nobody owes (a loss that was not posted); below zero: a credit (a gain) */
  rial: string;
  /** the exchange account of the manual voucher; null when the mapping does not find it */
  exchangeAccount: { code: string; name: string } | null;
}

/** Below this the rials are rounding: above 10,000 units no 4-decimal rate hits every rial */
const LEFTOVER_TOLERANCE_RIALS = 1000;

const ITEM_CURRENCY = sql<string>`UPPER(COALESCE(NULLIF(${journalVoucherItems.currency}, ''), 'IRR'))`;

export async function findPartyForeignLeftovers(db: DbExecutor): Promise<PartyForeignLeftover[]> {
  const named = (a: { id: number; code: string; name: string } | null) => (a ? { id: a.id, code: a.code, name: a.name } : null);
  const receivables = named(await AccountMappingService.getTradeReceivablesAccount(db));
  const payables = named(await AccountMappingService.getTradePayablesAccount(db));
  const gain = named(await AccountMappingService.getFxGainAccount(db));
  const loss = named(await AccountMappingService.getFxLossAccount(db));
  const trade = new Map([receivables, payables].flatMap(a => (a ? [[a.id, a] as const] : [])));
  if (trade.size === 0) return [];

  const ofParties = and(
    inArray(journalVoucherItems.accountId, [...trade.keys()]),
    inArray(journalVoucherItems.detailedType, ['customer', 'supplier']),
    isNotNull(journalVoucherItems.detailedId),
    eq(journalVoucherItems.isDeleted, 0),
    eq(journalVouchers.isDeleted, 0),
  );
  // the rows and their order are those of `readPartyForeignBalance`, for every party at once
  const rows = await db.select({
    accountId: journalVoucherItems.accountId,
    partyId: journalVoucherItems.detailedId,
    currency: ITEM_CURRENCY,
    voucherId: journalVouchers.id,
    voucherNumber: journalVouchers.voucherNumber,
    referenceId: journalVouchers.referenceId,
    referenceNumber: journalVouchers.referenceNumber,
    debit: journalVoucherItems.debit,
    credit: journalVoucherItems.credit,
    exchangeRate: journalVoucherItems.exchangeRate,
  }).from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVoucherItems.voucherId, journalVouchers.id))
    .where(and(ofParties, sql`${ITEM_CURRENCY} <> 'IRR'`))
    .orderBy(asc(journalVouchers.id), asc(journalVoucherItems.rowOrder), asc(journalVoucherItems.id));
  if (rows.length === 0) return [];

  const balances = new Map<string, { accountId: number; partyId: number; currency: string; rows: PartyForeignRow[] }>();
  for (const { accountId, partyId, currency, ...row } of rows) {
    const key = `${accountId}:${partyId}:${currency}`;
    const balance = balances.get(key) ?? { accountId: Number(accountId), partyId: Number(partyId), currency, rows: [] };
    balance.rows.push(row);
    balances.set(key, balance);
  }
  const leftovers = new Map<string, { accountId: number; partyId: number; currencies: string[]; rial: FinancialDecimal }>();
  for (const { accountId, partyId, currency, rows: own } of balances.values()) {
    const left = settledBalanceLeftover(own);
    if (left === null || !left.abs().greaterThan(LEFTOVER_TOLERANCE_RIALS)) continue;
    const key = `${accountId}:${partyId}`;
    const sum = leftovers.get(key) ?? { accountId, partyId, currencies: [], rial: fin(0) };
    leftovers.set(key, { ...sum, currencies: [...sum.currencies, currency], rial: sum.rial.add(left) });
  }
  if (leftovers.size === 0) return [];

  const partyIds = [...new Set([...leftovers.values()].map(l => l.partyId))];
  const exchangeIds = [gain, loss].flatMap(a => (a ? [a.id] : []));
  if (exchangeIds.length > 0) {
    const corrections = await db.select({
      accountId: journalVoucherItems.accountId,
      partyId: journalVoucherItems.detailedId,
      rial: sql<string>`COALESCE(SUM(${journalVoucherItems.debit} - ${journalVoucherItems.credit}), 0)::text`,
    }).from(journalVoucherItems)
      .innerJoin(journalVouchers, eq(journalVoucherItems.voucherId, journalVouchers.id))
      .where(and(
        ofParties,
        inArray(journalVoucherItems.detailedId, partyIds),
        sql`${ITEM_CURRENCY} = 'IRR'`,
        sql`EXISTS (SELECT 1 FROM journal_voucher_items x WHERE x.voucher_id = ${journalVouchers.id} AND x.is_deleted = 0 AND x.account_id IN (${sql.join(exchangeIds.map(id => sql`${id}::int`), sql`, `)}))`,
      ))
      .groupBy(journalVoucherItems.accountId, journalVoucherItems.detailedId);
    for (const c of corrections) {
      const sum = leftovers.get(`${c.accountId}:${c.partyId}`);
      if (sum) sum.rial = sum.rial.add(c.rial);
    }
  }

  const parties = new Map((await db.select({ id: customers.id, name: customers.name, isDeleted: customers.isDeleted })
    .from(customers).where(inArray(customers.id, partyIds))).map(p => [p.id, p]));
  return [...leftovers.values()]
    .filter(l => l.rial.abs().greaterThan(LEFTOVER_TOLERANCE_RIALS))
    .sort((a, b) => a.accountId - b.accountId || a.partyId - b.partyId)
    .flatMap(l => {
      const account = trade.get(l.accountId);
      if (!account) return [];
      const party = parties.get(l.partyId);
      const exchange = l.rial.isNegative() ? gain : loss;
      return [{
        partyId: l.partyId,
        partyName: party?.name ?? '',
        partyDeleted: !party || party.isDeleted === 1,
        account: { code: account.code, name: account.name },
        currencies: l.currencies,
        rial: l.rial.toString(),
        exchangeAccount: exchange ? { code: exchange.code, name: exchange.name } : null,
      }];
    });
}

function detailsOf(row: PartyForeignLeftover): string {
  const credit = fin(row.rial).isNegative();
  const amount = formatPersianPrice(fin(row.rial).abs().toString(), 'IRR', 0);
  const label = (a: { code: string; name: string }) => `«${toPersianDigits(a.code)} ${a.name}»`;
  const exchange = row.exchangeAccount ? label(row.exchangeAccount) : `«${credit ? 'سود' : 'زیان'} تسعیر ارز» (در نگاشت حساب‌ها پیدا نشد)`;
  return `${amount} ${credit ? 'بستانکار' : 'بدهکار'} مانده است. در سند دستی همین مبلغ را در ${label(row.account)} با تفصیلی همین طرف حساب ${credit ? 'بدهکار' : 'بستانکار'} و در ${exchange} ${credit ? 'بستانکار' : 'بدهکار'} کنید.`;
}

export function buildPartyForeignLeftoverHealthTest(rows: PartyForeignLeftover[]): HealthCheckTestResult {
  const count = rows.length;
  return {
    id: 'party_foreign_settled_leftover',
    category: 'accounts',
    title: 'ماندهٔ ریالی حساب ارزی تسویه‌شده',
    description: 'حساب ارزی مشتری یا تأمین‌کننده که به ارز خودش صفر شده، نباید ریالی نگه دارد. این مانده تفاوت نرخ تسویه‌های قدیمی است، یا از دریافت و پرداختی که پس از ثبت دریافت و پرداخت بعدی باطل شده است؛ خودکار عوض نمی‌شود',
    status: count > 0 ? 'warning' : 'healthy',
    scoreImpact: -Math.min(5, count),
    count,
    message: count > 0
      ? `${toPersianDigits(count)} حساب ارزی تسویه‌شده هنوز ماندهٔ ریالی دارد و این مبلغ در طلب یا بدهی طرف حساب دیده می‌شود؛ آن را با سند دستی به سود یا زیان تسعیر ارز ببرید (مجوز «اصلاح حساب کنترلی» لازم است).`
      : 'هیچ حساب ارزی تسویه‌شده‌ای ماندهٔ ریالی ندارد.',
    quickFixAction: count > 0 ? 'open_vouchers' : undefined,
    items: rows.slice(0, 200).map(r => ({
      id: `${r.account.code}-${r.partyId}`,
      code: `حساب ${toPersianDigits(r.account.code)}`,
      title: r.partyName || `طرف حساب شماره ${toPersianDigits(r.partyId)}`,
      subtitle: `ارز: ${r.currencies.join('، ')}${r.partyDeleted ? ' | طرف حساب حذف شده است' : ''}`,
      details: detailsOf(r),
    })),
    metrics: { partyForeignLeftovers: count },
  };
}
