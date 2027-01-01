import { sql, type SQL } from 'drizzle-orm';
import { orm } from '../../../db/drizzle.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import type { CashFlowAccountRow, CashFlowCurrency, CashFlowMonth, CashFlowReport } from '../../../lib/treasury/cashFlowReport.js';
import { isoToJalaliDate, toStorageDate } from '../../../utils/calendarDate.js';

/**
 * v12: «گزارش جریان نقدینگی» reads exactly what the balance of a treasury account is made of (`computeBankBalances`): the
 * first balance, every treasury row but the old rows of method «cheque», and the cleared cheques. So the closing balance of a
 * report without an end date is the balance on the account's card.
 *
 * - A voided row counts on its own day and its reversal takes the amount off the same side on the day of the void: a voided
 *   receipt is less received, not a payment, and the report of an earlier period stays as it was. An old reversal that was
 *   itself voided (possible before v9.0.67) follows the first row of its chain.
 * - A cleared cheque counts on the day it cleared (the last «passed» step of its history, else its due date).
 * - A clearing that was taken back («لغو وصول», `chequeClearingUndo.ts`) counts on its own day and leaves the same side on the
 *   day of the undo, as a voided row does; a cheque that was then deleted still leaves both, as its vouchers do.
 * - The two sides of a transfer between own accounts (`transferSideIds`: one payment and one receipt of one voucher), and
 *   their reversals, are transfers, neither received nor paid. A transfer without a voucher has no link between its sides.
 * - Every currency has its own totals, and an inactive account is in the rows and the months alike.
 * - What came from customers is the part of the receipts whose party is a customer: a row without a party type is a customer's,
 *   as the form and the table's default have it, and a reversal follows the party of the row it takes back.
 */

type Row = Record<string, unknown>;

/** an ISO day as it is; only another text goes through `erp_text_date_to_iso`, a PL/pgSQL call per row (`agingReportQuery`) */
const isoDay = (column: SQL): SQL => sql`(CASE WHEN ${column} ~ '^(19|20|21)[0-9]{2}-[0-9]{2}-[0-9]{2}$' THEN ${column}
  ELSE COALESCE(erp_text_date_to_iso(${column}), ${column}) END)`;

/** the day a cheque cleared: `clearingDate` of the bank reconciliation, in SQL */
const clearedOn = sql`COALESCE(
  (SELECT h.step->>'date'
     FROM jsonb_array_elements(CASE WHEN jsonb_typeof(q.status_history) = 'array' THEN q.status_history ELSE '[]'::jsonb END) WITH ORDINALITY AS h(step, n)
    WHERE h.step->>'status' = 'passed' AND COALESCE(h.step->>'date', '') <> ''
    ORDER BY h.n DESC LIMIT 1),
  q.due_date)`;

/**
 * every move of the accounts' money: its account, day, side (`receipt` | `payment`), signed amount, whether it is a
 * transfer and the kind of its party. `treasury_rows` marks the two sides of a transfer in one pass; `reversal_chain` leads a reversal to the row its
 * chain started from, whose side it takes from or gives back to.
 */
const movesCte = sql`treasury_rows AS (
    SELECT t.id, t.bank_account_id, t.date, t.type, t.amount, t.method, t.status, t.reversal_of_id, t.is_deleted, t.party_type,
           t.method = 'bank_transfer' AND t.voucher_id IS NOT NULL AND t.reversal_of_id IS NULL
             AND COUNT(*) FILTER (WHERE t.type = 'payment' AND t.method = 'bank_transfer' AND t.reversal_of_id IS NULL AND t.is_deleted = 0) OVER same_voucher = 1
             AND COUNT(*) FILTER (WHERE t.type = 'receipt' AND t.method = 'bank_transfer' AND t.reversal_of_id IS NULL AND t.is_deleted = 0) OVER same_voucher = 1 AS transfer
      FROM treasury_transactions t
    WINDOW same_voucher AS (PARTITION BY t.voucher_id)
  ),
  reversal_chain AS (
    SELECT t.id, t.reversal_of_id AS root_id FROM treasury_transactions t WHERE t.is_deleted = 0 AND t.reversal_of_id IS NOT NULL
    UNION
    SELECT c.id, o.reversal_of_id FROM reversal_chain c JOIN treasury_transactions o ON o.id = c.root_id WHERE o.reversal_of_id IS NOT NULL
  ),
  moves AS (
    SELECT t.bank_account_id AS account_id, ${isoDay(sql`t.date`)} AS day, t.type AS side, t.amount, t.transfer, t.status IS DISTINCT FROM 'voided' AS standing,
           t.party_type
      FROM treasury_rows t
     WHERE t.is_deleted = 0 AND t.method <> 'cheque' AND t.reversal_of_id IS NULL
    UNION ALL
    SELECT t.bank_account_id, ${isoDay(sql`t.date`)}, x.side, CASE WHEN t.type = x.side THEN t.amount ELSE -t.amount END, COALESCE(r.transfer, FALSE), FALSE,
           COALESCE(r.party_type, t.party_type)
      FROM reversal_chain c
      LEFT JOIN treasury_rows r ON r.id = c.root_id
      JOIN treasury_transactions t ON t.id = c.id
     CROSS JOIN LATERAL (SELECT COALESCE(r.type, CASE WHEN t.type = 'receipt' THEN 'payment' ELSE 'receipt' END) AS side) x
     WHERE t.method <> 'cheque' AND r.reversal_of_id IS NULL
    UNION ALL
    SELECT q.bank_account_id, ${isoDay(clearedOn)}, CASE WHEN q.type = 'received' THEN 'receipt' ELSE 'payment' END, q.amount, FALSE, TRUE, q.party_type
      FROM cheques q
     WHERE q.is_deleted = 0 AND q.status = 'passed'
    UNION ALL
    SELECT (h.step->'undone'->>'bankAccountId')::int, ${isoDay(sql`x.day`)}, CASE WHEN q.type = 'received' THEN 'receipt' ELSE 'payment' END, x.amount, FALSE, FALSE, q.party_type
      FROM (SELECT type, amount, party_type, status_history FROM cheques WHERE status_history @> '[{"undone":{}}]'::jsonb) q
     CROSS JOIN LATERAL jsonb_array_elements(q.status_history) AS h(step)
     CROSS JOIN LATERAL (VALUES (h.step->'undone'->>'date', q.amount), (h.step->>'date', -q.amount)) AS x(day, amount)
     WHERE h.step->'undone' IS NOT NULL
  )`;

/** the account's currency code by the rule of `normalizeTreasuryCurrency` (upper case, IRR when empty or «ریال»); null without an account */
const bankCurrency = sql`CASE WHEN b.id IS NOT NULL THEN COALESCE(NULLIF(NULLIF(UPPER(TRIM(b.currency)), ''), 'ریال'), 'IRR') END`;

interface Totals { opening: FinancialDecimal; started: FinancialDecimal; receipts: FinancialDecimal; payments: FinancialDecimal; transfers: FinancialDecimal }

const text = (value: FinancialDecimal): string => value.round(4).toString();
const closingOf = (t: Totals): FinancialDecimal => t.opening.add(t.started).add(t.receipts).subtract(t.payments).add(t.transfers);
const amountsOf = (t: Totals) => ({
  opening: text(t.opening), started: text(t.started), receipts: text(t.receipts), payments: text(t.payments), transfers: text(t.transfers), closing: text(closingOf(t)),
});
const isEmpty = (t: Totals): boolean => [t.opening, t.started, t.receipts, t.payments, t.transfers].every(v => v.isZero());

/** the first balance of an account belongs before the period, inside it, or (an account not started yet) nowhere */
function firstBalance(bank: Row, start: string | null, end: string | null): Pick<Totals, 'opening' | 'started'> {
  const amount = fin(String(bank.initial_balance ?? '0'));
  const startedOn = String(bank.started_on ?? '');
  if (startedOn && end && startedOn > end) return { opening: fin(0), started: fin(0) };
  if (startedOn && start && startedOn > start) return { opening: fin(0), started: amount };
  return { opening: amount, started: fin(0) };
}

function monthsOf(days: Row[]): CashFlowMonth[] {
  const byMonth = new Map<string, { receipts: FinancialDecimal; payments: FinancialDecimal }>();
  for (const row of days) {
    const day = String(row.money_day ?? '');
    const month = isoToJalaliDate(day).slice(0, 7) || day.slice(0, 7);
    const sums = byMonth.get(month) ?? { receipts: fin(0), payments: fin(0) };
    byMonth.set(month, { receipts: sums.receipts.add(fin(String(row.receipts))), payments: sums.payments.add(fin(String(row.payments))) });
  }
  return [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, s]) => ({ month, receipts: text(s.receipts), payments: text(s.payments), net: text(s.receipts.subtract(s.payments)) }));
}

export async function buildCashFlowReport(params: { startDate?: string; endDate?: string }): Promise<CashFlowReport> {
  const start = toStorageDate(params.startDate) || null;
  const end = toStorageDate(params.endDate) || null;
  const beforePeriod = start ? sql`m.day < ${start}` : sql`FALSE`;
  const inPeriod = sql`${start ? sql`m.day >= ${start}` : sql`TRUE`} AND ${end ? sql`m.day <= ${end}` : sql`TRUE`}`;

  // one statement, so the accounts and their moves are of one moment; one pass over the moves gives a row per account, and a
  // row per currency and day of the period for the months
  const { rows } = (await orm.execute(sql`
    WITH RECURSIVE ${movesCte},
    dated AS (
      SELECT m.*, b.id AS bank_id, ${bankCurrency} AS currency, ${beforePeriod} AS before_period, ${inPeriod} AS in_period,
             CASE WHEN m.side = 'receipt' THEN m.amount ELSE -m.amount END AS change,
             CASE WHEN ${inPeriod} AND NOT m.transfer THEN m.day END AS money_day
        FROM moves m LEFT JOIN bank_accounts b ON b.id = m.account_id AND b.is_deleted = 0
    ),
    sums AS (
      SELECT GROUPING(x.bank_id) AS by_day, x.bank_id, x.currency AS day_currency, x.money_day,
             COALESCE(SUM(x.change) FILTER (WHERE x.before_period), 0)::text AS before,
             COALESCE(SUM(x.amount) FILTER (WHERE x.in_period AND NOT x.transfer AND x.side = 'receipt'), 0)::text AS receipts,
             COALESCE(SUM(x.amount) FILTER (WHERE x.in_period AND NOT x.transfer AND x.side = 'receipt' AND COALESCE(NULLIF(x.party_type, ''), 'customer') = 'customer'), 0)::text AS from_customers,
             COALESCE(SUM(x.amount) FILTER (WHERE x.in_period AND NOT x.transfer AND x.side = 'payment'), 0)::text AS payments,
             COALESCE(SUM(x.change) FILTER (WHERE x.in_period AND x.transfer), 0)::text AS transfers,
             COUNT(*) FILTER (WHERE x.in_period)::int AS moves,
             COUNT(*) FILTER (WHERE x.in_period AND x.standing)::int AS standing
        FROM dated x
       GROUP BY GROUPING SETS ((x.bank_id), (x.currency, x.money_day))
    ),
    banks AS (
      SELECT b.id, b.title, b.type, ${bankCurrency} AS currency, b.is_active, b.initial_balance::text AS initial_balance,
             ${isoDay(sql`NULLIF(b.opening_date, '')`)} AS started_on
        FROM bank_accounts b WHERE b.is_deleted = 0
    )
    SELECT s.*, k.* FROM sums s FULL JOIN banks k ON k.id = s.bank_id ORDER BY k.id`)) as unknown as { rows: Row[] };

  const banks = rows.filter(row => row.id !== null);
  // an account without any movement has no `by_day` at all (null from the FULL JOIN), so only an exact 0 is a sum
  const withoutAccount = Number(rows.find(row => row.by_day === 0 && row.bank_id === null)?.standing ?? 0);
  const days = rows.filter(row => row.by_day === 1 && row.day_currency !== null && row.money_day !== null);
  const fromCustomers = (currency: string) => days.filter(d => d.day_currency === currency).reduce((sum, d) => sum.add(fin(String(d.from_customers ?? '0'))), fin(0));
  const byCurrency = new Map<string, { totals: Totals; accounts: CashFlowAccountRow[] }>();
  for (const bank of banks) {
    const first = firstBalance(bank, start, end);
    const amounts: Totals = {
      opening: first.opening.add(fin(String(bank.before ?? '0'))),
      started: first.started,
      receipts: fin(String(bank.receipts ?? '0')),
      payments: fin(String(bank.payments ?? '0')),
      transfers: fin(String(bank.transfers ?? '0')),
    };
    const active = Number(bank.is_active ?? 1) === 1;
    const startsLater = Boolean(end) && String(bank.started_on ?? '') > String(end);
    // an account that has nothing to show is left out: closed, or not open yet, with no balance and no move in the period
    if (isEmpty(amounts) && Number(bank.moves ?? 0) === 0 && (!active || startsLater)) continue;
    const currency = String(bank.currency);
    const group = byCurrency.get(currency)
      ?? { totals: { opening: fin(0), started: fin(0), receipts: fin(0), payments: fin(0), transfers: fin(0) }, accounts: [] };
    group.accounts.push({ accountId: Number(bank.id), title: String(bank.title), type: String(bank.type), active, ...amountsOf(amounts) });
    group.totals = {
      opening: group.totals.opening.add(amounts.opening),
      started: group.totals.started.add(amounts.started),
      receipts: group.totals.receipts.add(amounts.receipts),
      payments: group.totals.payments.add(amounts.payments),
      transfers: group.totals.transfers.add(amounts.transfers),
    };
    byCurrency.set(currency, group);
  }

  const rank = (currency: string) => (currency === 'IRR' ? '' : currency);
  const currencies: CashFlowCurrency[] = [...byCurrency.entries()]
    .sort(([a], [b]) => rank(a).localeCompare(rank(b)))
    .map(([currency, group]) => ({
      currency,
      totals: { ...amountsOf(group.totals), net: text(group.totals.receipts.subtract(group.totals.payments)) },
      fromCustomers: text(fromCustomers(currency)),
      accounts: group.accounts,
      months: monthsOf(days.filter(d => d.day_currency === currency)),
    }));
  return { period: { startDate: start, endDate: end }, currencies, withoutAccount };
}
