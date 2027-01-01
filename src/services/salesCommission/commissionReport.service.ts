import { eq, inArray, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { cheques, personnel, settlementAllocations, treasuryTransactions } from '../../db/schema.js';
import { BadRequestError, NotFoundError } from '../../errors/customErrors.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { fin } from '../../lib/financialDecimal.js';
import { groupRowsBy } from '../../lib/groupRows.js';
import { payrollMonthPeriod } from '../../lib/payroll/payrollMonth.js';
import { periodKeyOf, periodLabel, type PeriodBucket } from '../../lib/reports/reportPeriods.js';
import { UNPLACED_LIMIT, type CommissionInvoiceView, type CommissionMonth, type SellerMonthDetail, type SellerMonthFigures, type UnplacedReceipt } from '../../lib/salesCommission/commissionReport.js';
import { commissionTermOn } from '../../lib/salesCommission/commissionTerms.js';
import { toStorageDate } from '../../utils/calendarDate.js';
import { liveAllocationCondition } from '../accounting/treasury/liveAllocations.js';
import { personnelIdsOfUser } from '../personnel/personnelUserLink.js';
import { saleRowsOfMonth, type SaleOfMonth } from './commissionFacts.js';
import { personnelWithCommissionTerms } from './commissionTerms.service.js';
import { sellerCommissions, type SellerCommission } from './sellerCommission.js';

/** v12 evaluation: the page «پورسانت فروش»: the sellers of a month, and the invoices behind the numbers of one. It writes nothing. */
interface CountedMonth { bucket: PeriodBucket; countedTo: string; monthOver: boolean }

async function countedMonth(year: number, month: number): Promise<CountedMonth> {
  const period = payrollMonthPeriod(year, month);
  const [from, to] = [toStorageDate(period?.startDate), toStorageDate(period?.endDate)];
  if (!from || !to) throw new BadRequestError('سال و ماه معتبر نیست.');
  const today = await businessTodayIsoDate();
  if (from > today) throw new BadRequestError('این ماه هنوز آغاز نشده است.');
  const key = periodKeyOf(from, 'month');
  // a month is over once its last day has come, as for a payslip of it
  return { bucket: { key, label: periodLabel(key), from, to }, countedTo: to < today ? to : today, monthOver: to <= today };
}

const sum = (amounts: string[]) => amounts.reduce((total, amount) => total.add(amount), fin(0));

function figuresOf(person: { id: number; fullName: string }, own: SellerCommission | undefined, sales: SaleOfMonth[], month: CountedMonth): SellerMonthFigures {
  const { bucket, countedTo } = month;
  const steps = (own?.steps ?? []).filter(step => step.day >= bucket.from && step.day <= countedTo);
  const sold = sum(sales.map(row => row.net)).round(0);
  const term = commissionTermOn(own?.terms ?? [], bucket.to);
  const target = own?.targets.find(row => row.month.key === bucket.key);
  const commission = sum(steps.map(step => step.commission.toString()));
  const bonus = month.monthOver && target?.reached ? target.bonus : fin(0);
  return {
    personnelId: person.id, fullName: person.fullName,
    sales: sold.toString(),
    percent: fin(commissionTermOn(own?.terms ?? [], countedTo)?.percent ?? 0).toString(),
    target: fin(term?.monthlyTarget ?? 0).toString(), targetBonus: fin(term?.targetBonus ?? 0).toString(), targetReached: target?.reached === true,
    base: sum(steps.map(step => step.base.toString())).toString(),
    commission: commission.toString(), bonus: bonus.toString(), total: commission.add(bonus).toString(),
    left: (own ? own.dueOn(countedTo) : fin(0)).toString(),
  };
}

const ONE_READ = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

export async function commissionOfMonth(year: number, month: number): Promise<CommissionMonth> {
  const counted = await countedMonth(year, month);
  return orm.transaction(async (tx) => {
    const sales = groupRowsBy(await saleRowsOfMonth(tx, null, counted.bucket), row => row.sellerId);
    const ids = [...new Set([...sales.keys(), ...await personnelWithCommissionTerms(tx)])];
    const people = ids.length === 0 ? [] : await tx.select({ id: personnel.id, fullName: personnel.fullName }).from(personnel).where(inArray(personnel.id, ids)).orderBy(personnel.fullName, personnel.id);
    const commissions = await sellerCommissions(tx, ids, counted.countedTo);
    const sellers = people.map(person => figuresOf(person, commissions.get(person.id), sales.get(person.id) ?? [], counted));
    return { year, month, countedTo: counted.countedTo, monthOver: counted.monthOver, sellers, ...await unplacedReceipts(tx, counted) };
  }, ONE_READ);
}

/** One line for each invoice: its sales of the month with its returns and corrections, and the money that came for it */
function invoiceLines(own: SellerCommission | undefined, sales: SaleOfMonth[], month: CountedMonth): CommissionInvoiceView[] {
  const known = new Map((own?.invoices ?? []).map(invoice => [invoice.id, invoice]));
  const steps = groupRowsBy((own?.steps ?? []).filter(step => step.day >= month.bucket.from && step.day <= month.countedTo), step => step.invoiceId);
  const sold = groupRowsBy(sales, row => row.invoiceId);
  return [...new Set([...sold.keys(), ...steps.keys()])].map(invoiceId => {
    const [rows, money, invoice] = [sold.get(invoiceId) ?? [], steps.get(invoiceId) ?? [], known.get(invoiceId)];
    const ownRow = rows.find(row => row.documentId === invoiceId) ?? rows[0];
    return {
      invoiceId, refNumber: invoice?.refNumber ?? ownRow?.refNumber ?? '', customer: invoice?.customer ?? ownRow?.customer ?? '', date: invoice?.date ?? ownRow?.day ?? '',
      sales: sum(rows.map(row => row.net)).round(0).toString(), returned: rows.some(row => row.kind === 'return' || row.voided),
      base: sum(money.map(step => step.base.toString())).toString(), commission: sum(money.map(step => step.commission.toString())).toString(),
    };
  }).sort((a, b) => (a.date === b.date ? a.invoiceId - b.invoiceId : a.date < b.date ? -1 : 1));
}

async function detailOf(person: { id: number; fullName: string } | undefined, year: number, month: number): Promise<SellerMonthDetail> {
  const counted = await countedMonth(year, month);
  const head = { year, month, countedTo: counted.countedTo, monthOver: counted.monthOver };
  if (!person) return { ...head, seller: null, invoices: [], payslips: [], terms: [], invoicesWithoutRate: [] };
  return orm.transaction(async (tx) => {
    const sales = await saleRowsOfMonth(tx, [person.id], counted.bucket);
    const own = (await sellerCommissions(tx, [person.id], counted.countedTo)).get(person.id);
    return {
      ...head,
      seller: own || sales.length > 0 ? figuresOf(person, own, sales, counted) : null,
      invoices: invoiceLines(own, sales, counted),
      payslips: (own?.payslips ?? []).filter(payslip => payslip.endIso >= counted.bucket.from && payslip.endIso <= counted.bucket.to).map(payslip => ({
        id: payslip.id, payrollNumber: payslip.payrollNumber, status: payslip.status, endDate: payslip.endIso,
        calculated: fin(payslip.calculated).toString(), paid: fin(payslip.paid).toString(), reason: payslip.reason,
      })),
      terms: own?.terms ?? [],
      invoicesWithoutRate: (own?.invoices ?? []).filter(invoice => invoice.rate === null).map(invoice => invoice.refNumber),
    };
  }, ONE_READ);
}

export async function commissionOfSeller(personnelId: number, year: number, month: number): Promise<SellerMonthDetail> {
  // a seller who was deleted since keeps the sales of the months before
  const [person] = await orm.select({ id: personnel.id, fullName: personnel.fullName }).from(personnel).where(eq(personnel.id, personnelId));
  if (!person) throw new NotFoundError('پرسنل انتخاب‌شده یافت نشد');
  return detailOf(person, year, month);
}

/** The signed-in user's own numbers; empty for an account that is linked to no personnel */
export async function commissionOfUser(userId: number, year: number, month: number): Promise<SellerMonthDetail> {
  const [id] = await personnelIdsOfUser(userId);
  const [person] = id === undefined ? [] : await orm.select({ id: personnel.id, fullName: personnel.fullName }).from(personnel).where(eq(personnel.id, id));
  return detailOf(person, year, month);
}

/**
 * Money of customers in the month that is on no invoice, or not all of it: receipts of the treasury, and cheques that cleared.
 * The rule of «نشاندن روی فاکتورها» (`settlesDocuments`, `canAllocateCheque`) says which ones can be put on one.
 */
async function unplacedReceipts(db: DbExecutor, { bucket, countedTo }: CountedMonth): Promise<Pick<CommissionMonth, 'unplaced' | 'unplacedCount'>> {
  const placed = sql`COALESCE((SELECT SUM(${settlementAllocations.amount}) FROM ${settlementAllocations}
      LEFT JOIN ${treasuryTransactions} ON ${treasuryTransactions.id} = ${settlementAllocations.treasuryTransactionId}
      LEFT JOIN ${cheques} ON ${cheques.id} = ${settlementAllocations.chequeId}
     WHERE ${liveAllocationCondition} AND (${settlementAllocations.treasuryTransactionId} = m.treasury_id OR ${settlementAllocations.chequeId} = m.cheque_id)), 0)`;
  const result = await db.execute(sql`
    WITH money AS (
      SELECT 'treasury' AS kind, t.id, t.id AS treasury_id, NULL::int AS cheque_id, t.transaction_number AS number, left(t.date, 10) AS day, t.party_name AS party,
             COALESCE(t.settlement_amount, t.amount) AS amount, COALESCE(t.settlement_currency, t.currency, 'IRR') AS currency
        FROM treasury_transactions t
       WHERE t.is_deleted = 0 AND t.status = 'completed' AND t.reversal_of_id IS NULL AND t.payroll_id IS NULL AND t.type = 'receipt'
         AND t.party_type = 'customer' AND t.document_id IS NULL AND t.method <> 'cheque' AND t.date >= ${bucket.from} AND left(t.date, 10) <= ${countedTo}
      UNION ALL
      SELECT 'cheque', c.id, NULL::int, c.id, c.cheque_number, c.day, c.party_name, c.amount, COALESCE(c.currency, 'IRR')
        FROM (SELECT q.*, COALESCE(
                (SELECT h.step->>'date' FROM jsonb_array_elements(CASE WHEN jsonb_typeof(q.status_history) = 'array' THEN q.status_history ELSE '[]'::jsonb END) WITH ORDINALITY AS h(step, n)
                  WHERE h.step->>'status' = 'passed' AND COALESCE(h.step->>'date', '') <> '' ORDER BY h.n DESC LIMIT 1), q.due_date) AS day
                FROM cheques q WHERE q.is_deleted = 0 AND q.type = 'received' AND q.status = 'passed' AND COALESCE(q.party_type, 'customer') = 'customer') c
       WHERE c.day >= ${bucket.from} AND c.day <= ${countedTo}
    ), lefts AS (SELECT m.*, m.amount - ${placed} AS left_amount FROM money m)
    SELECT kind, id, number, day, party, amount::text, left_amount::text, currency, COUNT(*) OVER ()::int AS total
      FROM lefts WHERE left_amount > 0 ORDER BY day DESC, kind, id DESC LIMIT ${UNPLACED_LIMIT}`);
  const rows = result.rows as Array<Record<string, unknown>>;
  return {
    unplaced: rows.map((row): UnplacedReceipt => ({
      kind: row.kind === 'cheque' ? 'cheque' : 'treasury', id: Number(row.id), number: String(row.number ?? ''), date: String(row.day ?? ''), party: String(row.party ?? ''),
      amount: fin(String(row.amount)).toString(), left: fin(String(row.left_amount)).toString(), currency: String(row.currency ?? 'IRR'),
    })),
    unplacedCount: Number(rows[0]?.total ?? 0),
  };
}
