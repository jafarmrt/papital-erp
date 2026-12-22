import { and, asc, eq, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { customers, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { settledBalanceCorrection, settledPartyBalances, type PartyForeignRow } from '../../lib/accounting/partySettlement.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { HealthCheckTestResult } from '../../types.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { formatPersianNumber, formatPersianPrice, toPersianDigits } from '../../utils/persianNumber.js';
import { AccountMappingService } from './accountMapping.service.js';

/**
 * v12: rials that a settled foreign balance left on a customer (mapped 1201) or supplier (mapped 3001). A balance of zero in
 * its currency is worth zero rials (`partySettlement.ts`), but a settlement before v12 left the whole exchange difference on
 * the party, and so does a receipt voided after a later one had gone on account because of it. No later move takes these
 * rials off, so the list names each and the manual voucher that does (`settledBalanceCorrection`): the party's row in that
 * currency on both sides at two rates, so neither its foreign amount nor its rial balance moves. Nothing is changed by
 * itself (§2.11).
 *
 * Not listed: rials that the party's rial balance on the account offsets (the difference was paid in rials, or corrected with
 * a rial row), and a deleted party, of whom a manual voucher takes no row (counted in the message). A balance with a row
 * without a rate is in the list of `voucherForeignRateHealth.ts` first.
 */
export interface PartyForeignLeftover {
  partyId: number;
  partyName: string;
  /** the account the rials are on, as the chart names it */
  account: { code: string; name: string };
  currency: string;
  /** above zero: a debit nobody owes (a loss that was not posted); below zero: a credit (a gain) */
  rial: string;
  /** the day of the last settlement that left them, ISO */
  settledOn: string;
  /** the manual voucher: the units at the two rates, and the rials of its exchange row */
  correction: { units: string; highRate: string; lowRate: string; rial: string };
  /** the exchange account of that voucher; null when the mapping does not find it */
  exchangeAccount: { code: string; name: string } | null;
  /** the party has rial rows on the other side, so the difference may have been paid or corrected in rials already */
  maybePaidInRials: boolean;
}

export interface PartyForeignLeftovers {
  listed: PartyForeignLeftover[];
  /** balances with a row without a rate, whose rials cannot be told */
  unratedCount: number;
  /** balances of deleted parties */
  deletedPartyCount: number;
}

/** Below this the rials are rounding: above 10,000 units no 4-decimal rate hits every rial */
const LEFTOVER_TOLERANCE_RIALS = 1000;
const isLeft = (rial: FinancialDecimal) => rial.abs().greaterThan(LEFTOVER_TOLERANCE_RIALS);

const ITEM_CURRENCY = sql<string>`UPPER(COALESCE(NULLIF(${journalVoucherItems.currency}, ''), 'IRR'))`;

interface Balance { accountId: number; partyId: number; currency: string; rows: PartyForeignRow[] }

/** The foreign rows of every party on the trade accounts, in the order of `readPartyForeignBalance` */
async function foreignBalances(db: DbExecutor, ofParties: SQL | undefined): Promise<{ balances: Balance[]; dates: Map<number, string> }> {
  const rows = await db.select({
    accountId: journalVoucherItems.accountId,
    partyId: journalVoucherItems.detailedId,
    currency: ITEM_CURRENCY,
    date: journalVouchers.date,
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
  const balances = new Map<string, Balance>();
  const dates = new Map<number, string>();
  for (const { accountId, partyId, currency, date, ...row } of rows) {
    const key = `${accountId}:${partyId}:${currency}`;
    const balance = balances.get(key) ?? { accountId: Number(accountId), partyId: Number(partyId), currency, rows: [] };
    balance.rows.push(row);
    balances.set(key, balance);
    dates.set(row.voucherId, String(date ?? '').slice(0, 10));
  }
  return { balances: [...balances.values()], dates };
}

export async function findPartyForeignLeftovers(db: DbExecutor): Promise<PartyForeignLeftovers> {
  const result: PartyForeignLeftovers = { listed: [], unratedCount: 0, deletedPartyCount: 0 };
  const accounts = [await AccountMappingService.getTradeReceivablesAccount(db), await AccountMappingService.getTradePayablesAccount(db)];
  const trade = new Map(accounts.flatMap(a => (a ? [[a.id, { code: a.code, name: a.name }] as const] : [])));
  if (trade.size === 0) return result;
  const ofParties = and(
    inArray(journalVoucherItems.accountId, [...trade.keys()]),
    inArray(journalVoucherItems.detailedType, ['customer', 'supplier']),
    isNotNull(journalVoucherItems.detailedId),
    eq(journalVoucherItems.isDeleted, 0),
    eq(journalVouchers.isDeleted, 0),
  );
  const { balances, dates } = await foreignBalances(db, ofParties);
  const all = balances.map(b => ({ ...b, settled: settledPartyBalances(b.rows) }));
  result.unratedCount = all.filter(b => b.settled.unrated).length;
  const left = all.filter(b => isLeft(b.settled.rial));
  if (left.length === 0) return result;

  const partyIds = [...new Set(left.map(b => b.partyId))];
  const keyOf = (accountId: number | null, partyId: number | null) => `${accountId}:${partyId}`;
  // the closing and opening vouchers of a year carry the whole balance in rials and pay nothing
  const rialSums = new Map((await db.select({
    accountId: journalVoucherItems.accountId,
    partyId: journalVoucherItems.detailedId,
    debit: sql<string>`COALESCE(SUM(${journalVoucherItems.debit}), 0)::text`,
    credit: sql<string>`COALESCE(SUM(${journalVoucherItems.credit}), 0)::text`,
  }).from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVoucherItems.voucherId, journalVouchers.id))
    .where(and(ofParties, inArray(journalVoucherItems.detailedId, partyIds), isNull(journalVouchers.sourceFiscalYear), sql`${ITEM_CURRENCY} = 'IRR'`))
    .groupBy(journalVoucherItems.accountId, journalVoucherItems.detailedId)).map(r => [keyOf(r.accountId, r.partyId), { debit: fin(r.debit), credit: fin(r.credit) }]));
  const leftOf = new Map<string, FinancialDecimal>();
  for (const b of left) leftOf.set(keyOf(b.accountId, b.partyId), (leftOf.get(keyOf(b.accountId, b.partyId)) ?? fin(0)).add(b.settled.rial));

  const parties = new Map((await db.select({ id: customers.id, name: customers.name })
    .from(customers).where(and(inArray(customers.id, partyIds), eq(customers.isDeleted, 0)))).map(p => [p.id, p.name]));
  const gain = await AccountMappingService.getFxGainAccount(db);
  const loss = await AccountMappingService.getFxLossAccount(db);
  for (const b of [...left].sort((x, y) => x.accountId - y.accountId || x.partyId - y.partyId || x.currency.localeCompare(y.currency))) {
    const { rial, voucherId } = b.settled;
    const account = trade.get(b.accountId);
    const correction = settledBalanceCorrection(b.settled);
    const inRials = rialSums.get(keyOf(b.accountId, b.partyId)) ?? { debit: fin(0), credit: fin(0) };
    const ownRial = inRials.debit.subtract(inRials.credit);
    const offset = isLeft(ownRial) && (!isLeft(ownRial.add(rial)) || !isLeft(ownRial.add(leftOf.get(keyOf(b.accountId, b.partyId)) ?? 0)));
    if (!account || !correction || offset) continue;
    const partyName = parties.get(b.partyId);
    if (partyName === undefined) {
      result.deletedPartyCount += 1;
      continue;
    }
    const exchange = rial.isNegative() ? gain : loss;
    result.listed.push({
      partyId: b.partyId,
      partyName,
      account,
      currency: b.currency,
      rial: rial.toString(),
      settledOn: voucherId === null ? '' : dates.get(voucherId) ?? '',
      correction: { units: correction.units.toString(), highRate: correction.highRate.toString(), lowRate: correction.lowRate.toString(), rial: correction.rial.toString() },
      exchangeAccount: exchange ? { code: exchange.code, name: exchange.name } : null,
      maybePaidInRials: isLeft(rial.isNegative() ? inRials.debit : inRials.credit),
    });
  }
  return result;
}

const rialText = (value: string) => formatPersianPrice(fin(value).abs().toString(), 'IRR', 0);
const accountText = (a: { code: string; name: string }) => `«${toPersianDigits(a.code)} ${a.name}»`;

function detailsOf(row: PartyForeignLeftover): string {
  const credit = fin(row.rial).isNegative();
  const units = formatPersianPrice(row.correction.units, row.currency, 4);
  const rate = (value: string) => formatPersianNumber(value, 4);
  const [debitRate, creditRate] = credit ? [row.correction.highRate, row.correction.lowRate] : [row.correction.lowRate, row.correction.highRate];
  const exchange = row.exchangeAccount ? accountText(row.exchangeAccount) : `«${credit ? 'سود' : 'زیان'} تسعیر ارز» (در نگاشت حساب‌ها پیدا نشد)`;
  const text = `${rialText(row.rial)} ${credit ? 'بستانکار' : 'بدهکار'} مانده است. سند دستی اصلاح سه ردیف دارد: ${accountText(row.account)} با تفصیلی همین طرف حساب ${units} بدهکار با نرخ ${rate(debitRate)}؛ همان حساب و تفصیلی ${units} بستانکار با نرخ ${rate(creditRate)}؛ و ${exchange} ${rialText(row.correction.rial)} ${credit ? 'بستانکار' : 'بدهکار'}.`;
  return row.maybePaidInRials
    ? `${text} این طرف حساب گردش ریالی هم دارد؛ اگر این تفاوت پیش‌تر به ریال دریافت یا پرداخت شده، یا با سند ریالی اصلاح شده است، ردیف سوم را به جای حساب تسعیر روی ${accountText(row.account)} با تفصیلی همین طرف حساب بزنید.`
    : text;
}

export function buildPartyForeignLeftoverHealthTest({ listed, unratedCount, deletedPartyCount }: PartyForeignLeftovers): HealthCheckTestResult {
  const count = listed.length;
  const notes = [
    unratedCount > 0 ? ` ${toPersianDigits(unratedCount)} حساب ارزی که ردیف بی نرخ دارد کامل سنجیده نشد؛ نخست نرخ آن را اصلاح کنید.` : '',
    deletedPartyCount > 0 ? ` ${toPersianDigits(deletedPartyCount)} حساب ارزی از طرف حساب‌های حذف‌شده هم چنین مانده‌ای دارد که سند دستی نمی‌پذیرد و در این فهرست نیست.` : '',
  ].join('');
  return {
    id: 'party_foreign_settled_leftover',
    category: 'accounts',
    title: 'ماندهٔ ریالی حساب ارزی تسویه‌شده',
    description: 'حساب ارزی مشتری یا تأمین‌کننده که به ارز خودش صفر شده، نباید ریالی نگه دارد. این مانده تفاوت نرخ تسویه‌های قدیمی است، یا از دریافت و پرداختی که پس از ثبت دریافت و پرداخت بعدی باطل شده است، یا از سند پیش‌نویسی (مثل سند برگشتی) که پس از آن حذف شده است؛ خودکار عوض نمی‌شود',
    status: count > 0 ? 'warning' : 'healthy',
    scoreImpact: -Math.min(5, count),
    count,
    message: count > 0
      ? `${toPersianDigits(count)} حساب ارزی تسویه‌شده هنوز ماندهٔ ریالی دارد؛ آن را با سند دستی به سود یا زیان تسعیر ارز ببرید (مجوز «اصلاح حساب کنترلی» لازم است). تاریخ سند را روز همان تسویه بگذارید. اگر سال مالی آن بسته است، تاریخ امروز را بگذارید؛ در این حالت سن فاکتورهای باز همان ارز در گزارش سن مطالبات و بدهی‌ها کمتر از واقع دیده می‌شود.${notes}`
      : `حساب ارزی تسویه‌شده‌ای با ماندهٔ ریالی پیدا نشد.${notes}`,
    quickFixAction: count > 0 ? 'open_vouchers' : undefined,
    items: listed.slice(0, 200).map(r => ({
      id: `${r.account.code}-${r.partyId}-${r.currency}`,
      code: `حساب ${toPersianDigits(r.account.code)}`,
      title: r.partyName || `طرف حساب شماره ${toPersianDigits(r.partyId)}`,
      subtitle: `ارز: ${r.currency}${r.settledOn ? ` | تسویه: ${toPersianDigits(isoToJalaliDate(r.settledOn) || r.settledOn)}` : ''}`,
      date: r.settledOn || undefined,
      details: detailsOf(r),
    })),
    metrics: { partyForeignLeftovers: count, unratedPartyBalances: unratedCount, deletedPartyLeftovers: deletedPartyCount },
  };
}
