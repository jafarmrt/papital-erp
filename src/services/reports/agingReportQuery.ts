import { sql, type SQL } from 'drizzle-orm';
import { journalVoucherItems } from '../../db/schema.js';
import { AGING_PENDING_CHEQUE_STATUSES, type AgingKind, type AgingSort } from '../../lib/reports/agingReport.js';
import { accountSubtreeCondition } from '../accounting/accountSubtree.js';
import { voucherItemCurrencyCondition, voucherItemReportAmountSql } from '../accounting/voucherItemAmount.js';

/**
 * v10.1.10 (D-03، طرح گزارش‌های مدیریتی §۳): بخش‌های SQL «سن مطالبات و بدهی‌ها». هر پرسش از `agingRowsCte` آغاز می‌شود:
 * یک ردیف برای هر طرف حساب با مانده، بازه‌های سن، پیش‌دریافت یا پیش‌پرداخت، سهم پیش‌نویس و چک‌های وصول‌نشده.
 *
 * - ردیف‌ها: ردیف زنده سند زنده روی حساب گزارش و زیرحساب‌هایش، به تاریخ سند تا «تاریخ گزارش». اسناد بستن سال و افتتاحیه
 *   پس از آن (`source_fiscal_year`، هر دو با هم و برگشت آن‌ها) شمرده نمی‌شوند: بستن، مانده هر طرف حساب را صفر و افتتاحیه
 *   دوباره به نخستین روز سال بعد می‌برد و سن همه طلب‌ها را از نو آغاز می‌کرد؛ جفت آن‌ها روی مانده اثری ندارد.
 * - طرف حساب (TD-416): تفصیلی مشتری یا تأمین‌کننده با شناسه؛ ردیف قدیمیِ بی‌شناسه با نام دقیق یک طرف حساب (زنده پیش از
 *   حذف‌شده)؛ هر ردیف دیگر با نام تفصیلی خودش، و بی تفصیلی یک گروه.
 * - مبلغ (TD-260): در نمای همه ارزها ردیف ارزی با نرخ خودش به ریال؛ در نمای یک ارز فقط ردیف‌های همان ارز. سوی افزاینده
 *   (بدهکار برای مطالبات، بستانکار برای بدهی‌ها) مثبت است.
 * - سن (ت۷ الف): جمع ردیف‌های کاهنده یک طرف حساب از قدیمی‌ترین ردیف افزاینده کم می‌شود؛ باقی‌مانده هر ردیف افزاینده
 *   `max(0, min(جمع افزاینده تا همین ردیف − جمع کاهنده، مبلغ ردیف))` است که همان تسویه «اولین وارده، اولین تسویه» است.
 * - برگشت، تسویه نیست (`aging_kept`): سند و سند برگشت آن، و ثبت و برگشت یا عودت یک چک، هر دو تا تاریخ گزارش، از حساب سن
 *   بیرون می‌مانند، تا بدهی‌ای که چک یا دریافتِ باطل‌شده بسته بود با سن خودش باز شود. مانده و سهم پیش‌نویس همه ردیف‌ها را
 *   دارند؛ ردیف‌هایی کنار می‌روند که جمعشان برای همان طرف حساب صفر است، پس جمع بازه‌ها همان مانده می‌ماند.
 *
 * v12 «سررسید گذشته» (`past_due`): of what is left of each row after the settling, the part of a document whose payment due day
 * (`documents.due_date`, as it is now) is before the report day. The rows without a document or a due day are in no such part,
 * and the ages do not change by it.
 */

export interface AgingScope {
  kind: AgingKind;
  accountId: number;
  asOf: string;
  /** 'all' یا کد ارز با حروف بزرگ */
  currency: string;
  approvedOnly: boolean;
  partyId: number | null;
  chequesApply: boolean;
}

const PARTY_TYPES = sql`('customer', 'supplier')`;

/**
 * تاریخ متنی سند (ISO، یا شمسی قدیمی سال‌های بسته) به ISO. v11 phase 6.1ch (M13): a Gregorian ISO day is taken as it
 * is, and only another text goes through `erp_text_date_to_iso`, a PL/pgSQL call per row that took 20 µs (4 s of the
 * report on 30k vouchers). The result is the same: for such a text the function gives the text itself or null.
 */
const isoDay = (column: SQL): SQL => sql`(CASE WHEN ${column} ~ '^(19|20|21)[0-9]{2}-[0-9]{2}-[0-9]{2}$' THEN ${column}
  ELSE COALESCE(erp_text_date_to_iso(${column}), ${column}) END)`;

const chequeTypeOf = (kind: AgingKind) => (kind === 'receivable' ? 'received' : 'paid');

function factsCte(scope: AgingScope): SQL {
  const debit = voucherItemReportAmountSql(journalVoucherItems.debit, scope.currency);
  const credit = voucherItemReportAmountSql(journalVoucherItems.credit, scope.currency);
  const amount = scope.kind === 'receivable' ? sql`(${debit} - ${credit})` : sql`(${credit} - ${debit})`;
  const statuses = scope.approvedOnly ? sql`('approved', 'permanent')` : sql`('approved', 'permanent', 'draft')`;
  const currency = voucherItemCurrencyCondition(scope.currency);
  // v11 phase 6.1ch (M13): one party per trimmed name, live before deleted and then the lowest id, as the earlier
  // per-row lookup chose it; a lateral lookup per voucher row cost 0.4 s on 30k vouchers.
  return sql`aging_legacy AS (
    SELECT DISTINCT ON (btrim(c.name)) btrim(c.name) AS name, c.id
      FROM customers c
     ORDER BY btrim(c.name), c.is_deleted, c.id
  ),
  aging_facts AS (
    SELECT COALESCE(
             CASE WHEN journal_voucher_items.detailed_type IN ${PARTY_TYPES} THEN journal_voucher_items.detailed_id END,
             legacy.id
           ) AS party_id,
           NULLIF(btrim(COALESCE(journal_voucher_items.detailed_name, '')), '') AS detail_name,
           ${isoDay(sql`journal_vouchers.date`)} AS day,
           COALESCE(journal_vouchers.voucher_number, 0) AS vno,
           COALESCE(journal_voucher_items.row_order, 0) AS ro,
           journal_voucher_items.id AS rid,
           journal_vouchers.id AS vid,
           ${amount}::numeric AS amt,
           (journal_vouchers.status = 'draft') AS is_draft
      FROM journal_voucher_items
      JOIN journal_vouchers ON journal_vouchers.id = journal_voucher_items.voucher_id
      LEFT JOIN aging_legacy legacy
        ON journal_voucher_items.detailed_type IN ${PARTY_TYPES}
       AND journal_voucher_items.detailed_id IS NULL
       AND legacy.name = btrim(journal_voucher_items.detailed_name)
     WHERE journal_voucher_items.is_deleted = 0
       AND journal_vouchers.is_deleted = 0
       AND ${accountSubtreeCondition(journalVoucherItems.accountId, scope.accountId)}
       AND journal_vouchers.status IN ${statuses}
       AND journal_vouchers.source_fiscal_year IS NULL
       ${currency ? sql`AND ${currency}` : sql``}
  ),
  aging_dated AS (
    SELECT f.*, CASE WHEN f.party_id IS NOT NULL THEN 'p' || f.party_id ELSE 'n' || COALESCE(f.detail_name, '') END AS g_key
      FROM aging_facts f
     WHERE f.day <= ${scope.asOf}
  ),
  ${keptCte()}`;
}

/**
 * v12: `aging_kept`, the rows the ages are worked out from. Before, a reversal settled the oldest debt like a receipt and
 * the voided voucher stayed open, so voiding a recent invoice showed an old debt as a new one.
 *
 * `aging_chain` walks a reversal (`REV-V…`, `VOID-REPOST-V…`, `RE-REV-V…`, the rule of `voucherSourceKinds`) to the
 * voucher it started from, and a purchase cost taken back (`cancels_id`) to the voucher of the cost. Then, for each party:
 * 1. `aging_live`: a reversed voucher goes with its reversal; when the reversal was itself reversed, only the two
 *    reversals go. A legacy reversal of another amount cancels nothing and stays, with its original.
 * 2. `aging_kept`: of what is left, the vouchers of one cheque go once they sum to zero (received and given back).
 * 3. A corrected purchase price belongs to its receipt: the two are one row on the day of the receipt, so what was added is
 *    as old as the receipt and a price put right again leaves nothing. A receipt that owed nothing by itself (goods recorded
 *    without a price) has no row of its own, so its day is read from the document. Only what goes below zero is a
 *    settlement of the oldest debt. A cost beside the price (`kind` `cost`, such as freight) is a debt of its own to its own
 *    party, of its own day.
 *    A corrected price of a sales invoice belongs to its invoice the same way (v12 request 9).
 * Only rows that sum to zero go, so the buckets still sum to the balance. An ordinary voucher with both sides on the
 * party stays: it is a settlement, oldest debt first.
 */
function keptCte(): SQL {
  return sql`aging_chain AS (
    SELECT v.id AS vid, v.reference_id AS cur_id, 1 AS depth
      FROM journal_vouchers v
     WHERE v.id IN (SELECT d.vid FROM aging_dated d)
       AND v.reference_number ~ '^(REV-V|VOID-REPOST-V|RE-REV-V)'
       AND v.reference_id IS NOT NULL
    UNION ALL
    SELECT back.voucher_id, cost.voucher_id, 1
      FROM purchase_corrections back
      JOIN purchase_corrections cost ON cost.id = back.cancels_id
     WHERE back.voucher_id IN (SELECT d.vid FROM aging_dated d)
       AND cost.voucher_id IS NOT NULL
    UNION ALL
    SELECT c.vid, o.reference_id, c.depth + 1
      FROM aging_chain c
      JOIN journal_vouchers o ON o.id = c.cur_id
     WHERE c.depth < 5
       AND o.reference_number ~ '^(REV-V|VOID-REPOST-V|RE-REV-V)'
       AND o.reference_id IS NOT NULL
  ),
  aging_root AS (
    SELECT DISTINCT ON (c.vid) c.vid, c.cur_id AS root_id, c.depth FROM aging_chain c ORDER BY c.vid, c.depth DESC
  ),
  aging_live AS (
    SELECT u.g_key, u.day, u.vno, u.ro, u.rid, u.amt, u.root_id
      FROM (
        SELECT w.*,
               SUM(w.amt) OVER chain AS net,
               SUM(w.amt) FILTER (WHERE w.depth > 0) OVER chain AS reversed,
               MAX(w.depth) OVER chain AS reversals
          FROM (
            SELECT d.*, COALESCE(r.root_id, d.vid) AS root_id, COALESCE(r.depth, 0) AS depth
              FROM aging_dated d
              LEFT JOIN aging_root r ON r.vid = d.vid
          ) w
        WINDOW chain AS (PARTITION BY w.g_key, w.root_id)
      ) u
     WHERE NOT (u.reversals % 2 = 1 AND u.net = 0)
       AND NOT (u.depth > 0 AND u.reversals % 2 = 0 AND u.reversed = 0)
  ),
  aging_cheque_vouchers AS (
    SELECT q.voucher_id, MIN(q.id) AS cheque_id FROM cheques q WHERE q.voucher_id IS NOT NULL GROUP BY q.voucher_id
  ),
  aging_corrections AS (
    SELECT p.id, p.voucher_id, p.document_id FROM purchase_corrections p WHERE p.kind = 'price'
    UNION ALL
    SELECT s.id, s.voucher_id, s.document_id FROM sales_corrections s
  ),
  aging_entries AS (
    SELECT x.g_key, x.day, x.vno, x.ro, x.rid, x.amt, x.document_id, x.is_correction,
           x.document_id IN (SELECT ac.document_id FROM aging_corrections ac) AND (x.is_correction OR x.amt > 0) AS is_corrected
      FROM (
        SELECT l.*, COALESCE(o.source_document_id, pc.document_id) AS document_id, pc.id IS NOT NULL AS is_correction, COALESCE(o.source_cheque_id, q.cheque_id) AS cheque_id,
               SUM(l.amt) OVER (PARTITION BY l.g_key, COALESCE(o.source_cheque_id, q.cheque_id)) AS cheque_net
          FROM aging_live l
          LEFT JOIN journal_vouchers o ON o.id = l.root_id
          LEFT JOIN aging_cheque_vouchers q ON q.voucher_id = l.root_id
          LEFT JOIN aging_corrections pc ON pc.voucher_id = l.root_id
      ) x
     WHERE x.cheque_id IS NULL OR x.cheque_net <> 0
  ),
  aging_kept AS (
    SELECT e.g_key, e.day, e.vno, e.ro, e.rid, e.amt, e.document_id FROM aging_entries e WHERE e.is_corrected IS NOT TRUE
    UNION ALL
    (SELECT DISTINCT ON (e.g_key, e.document_id) e.g_key,
            CASE WHEN e.is_correction THEN LEAST(e.day, to_char(doc.date, 'YYYY-MM-DD')) ELSE e.day END AS day,
            e.vno, e.ro, e.rid, SUM(e.amt) OVER (PARTITION BY e.g_key, e.document_id) AS amt, e.document_id
       FROM aging_entries e
       LEFT JOIN documents doc ON doc.id = e.document_id
      WHERE e.is_corrected
      ORDER BY e.g_key, e.document_id, e.is_correction, e.day, e.vno, e.ro, e.rid)
  )`;
}

/**
 * v12: a cheque registered by name alone belongs to the party of that name, by the rule of the voucher rows (`factsCte`).
 *
 * `counted` is the part of the cheques that the open balance (`openBalance.ts`) adds to the open documents: what the cheque's
 * own vouchers took off the account of the report, so a debt never counts twice. A cheque whose voucher was reversed, and a
 * bounced one whose voucher took the debt back to that account, count nothing, because the account has the debt again. A
 * cheque saved without a voucher counts whole: it is of an opening balance, or its voucher was posted by hand (the health
 * check lists it); so does one of an account outside the report. `counted_approved` is the same without the drafts.
 */
function chequesCte(scope: AgingScope): SQL {
  if (!scope.chequesApply) {
    return sql`aging_cheques AS (
    SELECT NULL::text AS g_key, NULL::int AS party_id, NULL::text AS detail_name, 0::numeric AS pending, 0::numeric AS bounced, 0::numeric AS counted, 0::numeric AS counted_approved WHERE false
  )`;
  }
  const takenPart = (taken: SQL) => sql`CASE WHEN c.voucher_id IS NULL AND ${taken} IS NULL THEN c.amount
                    WHEN c.party_account_id IS NOT NULL AND NOT ${accountSubtreeCondition(sql`c.party_account_id`, scope.accountId)} THEN c.amount
                    ELSE LEAST(GREATEST(COALESCE(${taken}, 0), 0), c.amount) END`;
  const statuses = scope.kind === 'receivable'
    ? [...AGING_PENDING_CHEQUE_STATUSES, 'bounced']
    : [...AGING_PENDING_CHEQUE_STATUSES];
  return sql`aging_cheque_taken AS (
    SELECT COALESCE(o.source_cheque_id, v.cheque_id) AS cheque_id, SUM(-d.amt) AS taken, SUM(-d.amt) FILTER (WHERE NOT d.is_draft) AS taken_approved
      FROM aging_dated d
      LEFT JOIN aging_root r ON r.vid = d.vid
      JOIN journal_vouchers o ON o.id = COALESCE(r.root_id, d.vid)
      LEFT JOIN aging_cheque_vouchers v ON v.voucher_id = o.id
     WHERE COALESCE(o.source_cheque_id, v.cheque_id) IS NOT NULL
     GROUP BY 1
  ),
  aging_cheques AS (
    SELECT q.g_key, MIN(q.party_id) AS party_id, MIN(q.detail_name) AS detail_name,
           COALESCE(SUM(q.amount) FILTER (WHERE q.status IN (${sql.join(AGING_PENDING_CHEQUE_STATUSES.map(s => sql`${s}`), sql`, `)})), 0) AS pending,
           COALESCE(SUM(q.amount) FILTER (WHERE q.status = 'bounced'), 0) AS bounced,
           SUM(q.counted) AS counted,
           SUM(q.counted_approved) AS counted_approved
      FROM (
        SELECT c.amount, c.status, COALESCE(c.party_id, legacy.id) AS party_id, btrim(c.party_name) AS detail_name,
               ${takenPart(sql`t.taken`)} AS counted,
               ${takenPart(sql`t.taken_approved`)} AS counted_approved,
               CASE WHEN COALESCE(c.party_id, legacy.id) IS NOT NULL THEN 'p' || COALESCE(c.party_id, legacy.id) ELSE 'n' || btrim(c.party_name) END AS g_key
          FROM cheques c
          LEFT JOIN aging_legacy legacy ON c.party_id IS NULL AND legacy.name = btrim(c.party_name)
          LEFT JOIN aging_cheque_taken t ON t.cheque_id = c.id
         WHERE c.is_deleted = 0
           AND c.type = ${chequeTypeOf(scope.kind)}
           AND COALESCE(NULLIF(c.party_type, ''), 'customer') IN ${PARTY_TYPES}
           AND UPPER(COALESCE(NULLIF(c.currency, ''), 'IRR')) = 'IRR'
           AND c.status IN (${sql.join(statuses.map(s => sql`${s}`), sql`, `)})
           AND ${isoDay(sql`c.issue_date`)} <= ${scope.asOf}
      ) q
     GROUP BY q.g_key
  )`;
}

const bucketSum = (from: number, to: number | null): SQL => (to === null
  ? sql`COALESCE(SUM(x.rem) FILTER (WHERE x.age >= ${from}), 0)`
  : sql`COALESCE(SUM(x.rem) FILTER (WHERE x.age >= ${from} AND x.age <= ${to}), 0)`);

/** `aging_rows`: یک ردیف برای هر طرف حساب با مانده یا چک وصول‌نشده */
export function agingRowsCte(scope: AgingScope): SQL {
  const partyFilter = scope.partyId ? sql`AND COALESCE(g.g_key, c.g_key) = ${`p${scope.partyId}`}` : sql``;
  return sql`WITH RECURSIVE ${factsCte(scope)},
  aging_groups AS (
    SELECT d.g_key, MIN(d.party_id) AS party_id, MIN(d.detail_name) AS detail_name,
           SUM(d.amt) AS balance,
           COALESCE(SUM(d.amt) FILTER (WHERE d.is_draft), 0) AS draft
      FROM aging_dated d
     GROUP BY d.g_key
  ),
  aging_settled AS (
    SELECT k.g_key, SUM(-k.amt) AS settled FROM aging_kept k WHERE k.amt < 0 GROUP BY k.g_key
  ),
  aging_open AS (
    SELECT k.g_key, k.day, k.amt, k.document_id,
           SUM(k.amt) OVER (PARTITION BY k.g_key ORDER BY k.day, k.vno, k.ro, k.rid ROWS UNBOUNDED PRECEDING) AS cum
      FROM aging_kept k
     WHERE k.amt > 0
  ),
  aging_buckets AS (
    SELECT x.g_key,
           ${bucketSum(0, 30)} AS up_to_30,
           ${bucketSum(31, 60)} AS up_to_60,
           ${bucketSum(61, 90)} AS up_to_90,
           ${bucketSum(91, 180)} AS up_to_180,
           ${bucketSum(181, null)} AS over_180,
           COALESCE(SUM(x.rem) FILTER (WHERE x.is_past_due), 0) AS past_due
      FROM (
        SELECT o.g_key,
               GREATEST(LEAST(o.cum - COALESCE(t.settled, 0), o.amt), 0) AS rem,
               (${scope.asOf}::date - o.day::date) AS age,
               COALESCE(doc.due_date < ${scope.asOf}, false) AS is_past_due
          FROM aging_open o
          LEFT JOIN aging_settled t ON t.g_key = o.g_key
          LEFT JOIN documents doc ON doc.id = o.document_id
      ) x
     GROUP BY x.g_key
  ),
  ${chequesCte(scope)},
  aging_rows AS (
    SELECT COALESCE(g.g_key, c.g_key) AS g_key,
           COALESCE(g.party_id, c.party_id) AS party_id,
           COALESCE(g.detail_name, c.detail_name) AS detail_name,
           COALESCE(g.balance, 0) AS balance,
           COALESCE(b.up_to_30, 0) AS up_to_30,
           COALESCE(b.up_to_60, 0) AS up_to_60,
           COALESCE(b.up_to_90, 0) AS up_to_90,
           COALESCE(b.up_to_180, 0) AS up_to_180,
           COALESCE(b.over_180, 0) AS over_180,
           COALESCE(b.past_due, 0) AS past_due,
           GREATEST(-COALESCE(g.balance, 0), 0) AS advance,
           COALESCE(g.draft, 0) AS draft,
           COALESCE(c.pending, 0) AS pending,
           COALESCE(c.bounced, 0) AS bounced,
           COALESCE(c.counted, 0) AS counted
      FROM aging_groups g
      FULL OUTER JOIN aging_cheques c ON c.g_key = g.g_key
      LEFT JOIN aging_buckets b ON b.g_key = COALESCE(g.g_key, c.g_key)
     WHERE (COALESCE(g.balance, 0) <> 0 OR COALESCE(c.pending, 0) <> 0 OR COALESCE(c.bounced, 0) <> 0)
       ${partyFilter}
  )`;
}

const ORDER: Record<AgingSort, SQL> = {
  balance: sql`ORDER BY r.balance DESC, r.g_key ASC`,
  overdue: sql`ORDER BY (r.up_to_180 + r.over_180) DESC, r.balance DESC, r.g_key ASC`,
  past_due: sql`ORDER BY r.past_due DESC, r.balance DESC, r.g_key ASC`,
  name: sql`ORDER BY COALESCE(btrim(p.name), r.detail_name, '') ASC, r.g_key ASC`,
};

/** یک صفحه ردیف‌ها با نام کنونی طرف حساب و شمار همه ردیف‌ها */
export function agingPageSql(scope: AgingScope, sort: AgingSort, limit: number, offset: number): SQL {
  return sql`${agingRowsCte(scope)}
    SELECT r.*, p.name AS party_name, p.is_deleted AS party_deleted, COUNT(*) OVER () AS total_rows
      FROM aging_rows r
      LEFT JOIN customers p ON p.id = r.party_id
     ${ORDER[sort]}
     LIMIT ${limit} OFFSET ${offset}`;
}

/**
 * جمع همه ردیف‌ها. v12: `draft_added` and `draft_deducted` compare what each party owes, documents and cheques, with what it
 * would owe without its draft rows, from `aging_groups`: a party whose draft receipt settled its invoice has no row any more.
 */
export function agingTotalsSql(scope: AgingScope): SQL {
  const partyFilter = scope.partyId ? sql`WHERE COALESCE(g.g_key, c.g_key) = ${`p${scope.partyId}`}` : sql``;
  return sql`${agingRowsCte(scope)},
  aging_draft_moves AS (
    SELECT GREATEST(COALESCE(g.balance, 0), 0) + COALESCE(c.counted, 0)
           - GREATEST(COALESCE(g.balance, 0) - COALESCE(g.draft, 0), 0) - COALESCE(c.counted_approved, 0) AS moved
      FROM aging_groups g
      FULL OUTER JOIN aging_cheques c ON c.g_key = g.g_key
      ${partyFilter}
  )
    SELECT COUNT(*) AS party_count,
           (SELECT COALESCE(SUM(m.moved) FILTER (WHERE m.moved > 0), 0)::text FROM aging_draft_moves m) AS draft_added,
           (SELECT COALESCE(-SUM(m.moved) FILTER (WHERE m.moved < 0), 0)::text FROM aging_draft_moves m) AS draft_deducted,
           COALESCE(SUM(r.balance), 0)::text AS balance,
           COALESCE(SUM(r.up_to_30), 0)::text AS up_to_30,
           COALESCE(SUM(r.up_to_60), 0)::text AS up_to_60,
           COALESCE(SUM(r.up_to_90), 0)::text AS up_to_90,
           COALESCE(SUM(r.up_to_180), 0)::text AS up_to_180,
           COALESCE(SUM(r.over_180), 0)::text AS over_180,
           COALESCE(SUM(r.past_due), 0)::text AS past_due,
           COALESCE(SUM(r.advance), 0)::text AS advance,
           COALESCE(SUM(r.draft), 0)::text AS draft,
           COALESCE(SUM(r.pending), 0)::text AS pending,
           COALESCE(SUM(r.bounced), 0)::text AS bounced,
           COALESCE(SUM(r.pending + r.bounced - r.counted), 0)::text AS cheques_in_documents
      FROM aging_rows r`;
}

/**
 * آخرین دریافت (مطالبات) یا پرداخت (بدهی‌ها) هر طرف حساب تا تاریخ گزارش: تراکنش خزانه انجام‌شده و برگشت‌نخورده، یا چک
 * دریافتی / پرداختی که برگشت نخورده است. مبلغ به ارز نما (همان قاعده TD-260 با نرخ خود تراکنش).
 * v12: rial money that settled a foreign balance counts in the view of that currency, with its foreign units, and not in the
 * rial view (`settlingSide` of `src/lib/treasury/foreignSettlement.ts`); the view of all currencies shows its rials.
 */
export function lastSettlementSql(scope: AgingScope, partyIds: number[]): SQL {
  const ids = sql.join(partyIds.map(id => sql`${id}::int`), sql`, `);
  const rowCurrency = sql`UPPER(COALESCE(NULLIF(t.currency, ''), 'IRR'))`;
  const treasuryAmount = scope.currency === 'all'
    ? sql`CASE WHEN ${rowCurrency} = 'IRR' THEN t.amount ELSE ROUND(t.amount * COALESCE(NULLIF(t.exchange_rate, 0), 1), 0) END`
    : sql`COALESCE(t.settlement_amount, t.amount)`;
  const treasuryCurrencyFilter = scope.currency === 'all' ? sql`` : sql`AND COALESCE(t.settlement_currency, ${rowCurrency}) = ${scope.currency}`;
  const cheques = scope.chequesApply
    ? sql`UNION ALL
      SELECT q.party_id, ${isoDay(sql`q.issue_date`)} AS day, 1 AS src, q.id AS sid, q.amount AS amount
        FROM cheques q
       WHERE q.is_deleted = 0
         AND q.type = ${chequeTypeOf(scope.kind)}
         AND q.party_type IN ${PARTY_TYPES}
         AND q.party_id IN (${ids})
         AND q.status NOT IN ('bounced', 'returned')
         AND UPPER(COALESCE(NULLIF(q.currency, ''), 'IRR')) = 'IRR'`
    : sql``;
  return sql`SELECT DISTINCT ON (s.party_id) s.party_id, s.day, s.src, s.amount::text AS amount
    FROM (
      SELECT t.party_id, ${isoDay(sql`t.date`)} AS day, 0 AS src, t.id AS sid, ${treasuryAmount} AS amount
        FROM treasury_transactions t
       WHERE t.is_deleted = 0
         AND t.reversal_of_id IS NULL
         AND COALESCE(t.status, 'completed') = 'completed'
         AND t.type = ${scope.kind === 'receivable' ? 'receipt' : 'payment'}
         AND t.party_type IN ${PARTY_TYPES}
         AND t.party_id IN (${ids})
         ${treasuryCurrencyFilter}
      ${cheques}
    ) s
   WHERE s.day <= ${scope.asOf}
   ORDER BY s.party_id, s.day DESC, s.src ASC, s.sid DESC`;
}
