import { sql, type SQL } from 'drizzle-orm';
import type { PeriodBucket, ReportRange } from '../../lib/reports/reportPeriods.js';
import type { PurchaseDimension, PurchaseReportFilters } from '../../lib/reports/purchaseReport.js';
import { PURCHASE_RETURN_TYPE } from '../../lib/transactions/correctedRowTypes.js';
import { countedDocumentsCte, countedLine, standsOnItsDay } from './countedDocuments.js';

/**
 * v10.1.15 (D-03 بخش ۴، تصمیم ت۱۵): بخش‌های SQL گزارش خرید. هر پرسش از `purchaseFactsCte` آغاز می‌شود: یک ردیف برای هر
 * (سند، کالا)، با مبلغ‌ها به ارز نما.
 *
 * - سند: رسید (`receipt`) و سند خرید (`purchase`)، قطعی و باطل‌نشده (`is_deleted = 0`)، به تاریخ خود سند. پیش‌فاکتور خرید
 *   (رسید در وضعیت proforma) و پیش‌نویس خرید نیستند.
 * - تأمین‌کننده: شناسه سند، وگرنه طرف حساب زنده‌ای با دقیقاً همان نام (همان قاعده سند حسابداری خرید، TD-778).
 * - ارز: نمای «all» هر سند ارزی را با نرخ خود سند به ریال می‌آورد و سند ارزی بی نرخ را کنار می‌گذارد؛ نمای یک ارز فقط سندهای
 *   همان ارز با مبلغ خودشان.
 * - v12: a purchase price corrected after the receipt counts on the day of the correction, as its voucher does (`correction`,
 *   part of `net`), and never changes the month of the receipt. It adds no document and no quantity; the average price takes it
 *   only with its own receipt in the range (`price_net`), or in the same period on a row of one period (`period_price_net`), so
 *   a month never shows the price of other goods.
 * - v12: a receipt voided after its day was locked stays there and is taken back on the day of the void (`countedDocuments.ts`):
 *   that row has `sign` -1, its amounts are `voided_*` and part of `net`, and the average price takes it by the same rule.
 * - v12: goods that went back to the supplier (`purchase_return`) count on their own day with `sign` -1 in columns of their own
 *   (`return_*`, part of `net`), at what they were bought for. The average price is that of the goods bought and never takes them.
 */

export interface PurchaseScope extends PurchaseReportFilters {
  range: ReportRange;
  /** 'all' یا کد ارز با حروف بزرگ */
  currency: string;
  /** دوره‌ها، فقط وقتی دوره یکی از تفکیک‌هاست */
  buckets?: PeriodBucket[] | null;
}

const inRange = (date: SQL, range: ReportRange): SQL => sql`(${date} >= ${range.from}::date AND ${date} < ${range.to}::date + 1)`;

/** سندهای بازه با پالایه تأمین‌کننده، پیش از پالایه ارز */
function baseDocsCte(scope: PurchaseScope): SQL {
  const where = scope.partyId ? sql`WHERE b.party_id = ${scope.partyId}` : sql``;
  return sql`${countedDocumentsCte(scope.range, ['receipt', 'purchase', PURCHASE_RETURN_TYPE])},
  purchase_base AS (
    SELECT b.* FROM (
      SELECT d.id, cd.day, cd.voided, cd.later, (d.type = ${PURCHASE_RETURN_TYPE}) AS returned,
             CASE WHEN d.type = ${PURCHASE_RETURN_TYPE} THEN -cd.sign ELSE cd.sign END AS sign,
             CASE WHEN d.type <> ${PURCHASE_RETURN_TYPE} AND ${inRange(sql`d.date`, scope.range)} THEN d.date::date END AS receipt_day,
             COALESCE(d.party_id, (
               SELECT c.id FROM customers c
                WHERE c.is_deleted = 0 AND c.name = btrim(COALESCE(d.buyer_name, ''))
                ORDER BY c.id LIMIT 1
             )) AS party_id,
             btrim(COALESCE(d.buyer_name, '')) AS supplier_name,
             UPPER(COALESCE(NULLIF(btrim(d.currency), ''), 'IRR')) AS currency,
             NULLIF(d.exchange_rate, 0) AS rate
        FROM counted_documents cd
        JOIN documents d ON d.id = cd.id
    ) b
    ${where}
  )`;
}

/** سندهای نما: پالایه ارز و ضریب مبلغ */
function viewDocsCte(currency: string): SQL {
  if (currency === 'all') {
    return sql`purchase_docs AS (
      SELECT pb.*, CASE WHEN pb.currency = 'IRR' THEN 1::numeric ELSE pb.rate END AS factor
        FROM purchase_base pb
       WHERE pb.currency = 'IRR' OR pb.rate IS NOT NULL
    )`;
  }
  return sql`purchase_docs AS (
    SELECT pb.*, 1::numeric AS factor FROM purchase_base pb WHERE pb.currency = ${currency}
  )`;
}

/** v12: the corrected prices of the range, one row per line, in the currency of the view; not the costs beside them (freight), which no supplier of goods billed */
function correctionsCte(scope: PurchaseScope): SQL {
  const filters: SQL[] = [sql`pc.kind = 'price'`, sql`pc.date >= ${scope.range.from}`, sql`pc.date <= ${scope.range.to}`];
  if (scope.partyId) filters.push(sql`pc.party_id = ${scope.partyId}`);
  if (scope.currency !== 'all') filters.push(sql`pc.currency = ${scope.currency}`);
  const factor = scope.currency === 'all' ? sql`CASE WHEN pc.currency = 'IRR' THEN 1::numeric ELSE pc.exchange_rate END` : sql`1::numeric`;
  return sql`purchase_corrected AS (
    SELECT pc.date::date AS day, pc.party_id, btrim(pc.party_name) AS supplier_name, cl.item_id, cl.amount * ${factor} AS amount,
           CASE WHEN ${standsOnItsDay(sql`d`)} AND ${inRange(sql`d.date`, scope.range)} THEN d.date::date END AS receipt_day
      FROM purchase_corrections pc
      JOIN purchase_correction_lines cl ON cl.correction_id = pc.id
      JOIN documents d ON d.id = pc.document_id
     WHERE ${sql.join(filters, sql` AND `)} AND cl.amount <> 0
  )`;
}

function bucketsCte(buckets: PeriodBucket[] | null | undefined): SQL {
  if (!buckets || buckets.length === 0) return sql`purchase_buckets (key, from_day, to_day) AS (SELECT NULL::text, NULL::date, NULL::date WHERE false)`;
  const rows = buckets.map(b => sql`(${b.key}::text, ${b.from}::date, ${b.to}::date)`);
  return sql`purchase_buckets (key, from_day, to_day) AS (VALUES ${sql.join(rows, sql`, `)})`;
}

/** what a document adds to the average price, only with its own receipt in the range or in the period of the row */
const OWN_PERIOD = sql`pd.receipt_day BETWEEN bk.from_day AND bk.to_day`;
const ownReceipt = (own: SQL): SQL => sql`CASE WHEN ${own} THEN pd.sign * (pl.gross - pl.discount) * pd.factor ELSE 0 END`;
const ownQuantity = (own: SQL): SQL => sql`CASE WHEN ${own} THEN pd.sign * pl.qty ELSE 0 END`;

/** پیشوند WITH همه پرسش‌های گزارش خرید: purchase_base، purchase_docs، purchase_lines، purchase_corrected، purchase_buckets و purchase_facts */
export function purchaseFactsCte(scope: PurchaseScope): SQL {
  const lineFilters: SQL[] = [];
  if (scope.itemId) lineFilters.push(sql`pl.item_id = ${scope.itemId}`);
  if (scope.category !== undefined && scope.category !== null) {
    lineFilters.push(sql`lower(btrim(COALESCE(i.category, ''))) = lower(btrim(${scope.category}::text))`);
  }
  const lineWhere = lineFilters.length > 0 ? sql`WHERE ${sql.join(lineFilters, sql` AND `)}` : sql``;
  return sql`WITH ${baseDocsCte(scope)},
  ${viewDocsCte(scope.currency)},
  purchase_lines AS (
    SELECT di.document_id, di.item_id,
           SUM(di.quantity) AS qty,
           SUM(di.quantity * COALESCE(di.unit_price, 0)) AS gross,
           SUM(COALESCE(di.discount, 0)) AS discount
      FROM document_items di
     WHERE di.document_id IN (SELECT id FROM purchase_docs) AND ${countedLine(sql`di`)}
     GROUP BY di.document_id, di.item_id
  ),
  ${correctionsCte(scope)},
  ${bucketsCte(scope.buckets)},
  purchase_facts AS (
    SELECT pd.id AS doc_id, pd.day, pd.sign, pd.voided, pd.later, pd.returned,
           CASE WHEN pd.party_id IS NOT NULL THEN 'p' || pd.party_id ELSE 'n' || lower(pd.supplier_name) END AS supplier_key,
           COALESCE(c.name, NULLIF(pd.supplier_name, '')) AS supplier_label,
           pl.item_id, i.name AS item_name, i.code AS item_code, i.unit AS item_unit,
           btrim(COALESCE(i.category, '')) AS category,
           bk.key AS period_key,
           pl.qty,
           pl.gross * pd.factor AS gross,
           pl.discount * pd.factor AS discount,
           0::numeric AS correction,
           pd.sign * (pl.gross - pl.discount) * pd.factor AS net,
           ${ownReceipt(sql`pd.receipt_day IS NOT NULL`)} AS price_net, ${ownQuantity(sql`pd.receipt_day IS NOT NULL`)} AS price_qty,
           ${ownReceipt(OWN_PERIOD)} AS period_price_net, ${ownQuantity(OWN_PERIOD)} AS period_price_qty
      FROM purchase_lines pl
      JOIN purchase_docs pd ON pd.id = pl.document_id
      LEFT JOIN items i ON i.id = pl.item_id
      LEFT JOIN customers c ON c.id = pd.party_id
      LEFT JOIN purchase_buckets bk ON pd.day BETWEEN bk.from_day AND bk.to_day
    ${lineWhere}
    UNION ALL
    SELECT NULL::int AS doc_id, pl.day, 1, false, false, false,
           CASE WHEN pl.party_id IS NOT NULL THEN 'p' || pl.party_id ELSE 'n' || lower(pl.supplier_name) END,
           COALESCE(c.name, NULLIF(pl.supplier_name, '')),
           pl.item_id, i.name, i.code, i.unit, btrim(COALESCE(i.category, '')), bk.key,
           0::numeric, 0::numeric, 0::numeric, pl.amount, pl.amount, CASE WHEN pl.receipt_day IS NOT NULL THEN pl.amount ELSE 0 END, 0::numeric,
           CASE WHEN pl.receipt_day BETWEEN bk.from_day AND bk.to_day THEN pl.amount ELSE 0 END, 0::numeric
      FROM purchase_corrected pl
      LEFT JOIN items i ON i.id = pl.item_id
      LEFT JOIN customers c ON c.id = pl.party_id
      LEFT JOIN purchase_buckets bk ON pl.day BETWEEN bk.from_day AND bk.to_day
    ${lineWhere}
  )`;
}

/** شمار سندهای ارزی بی نرخ تبدیل که نمای همه ارزها نتوانست به ریال ببرد */
export function unconvertedPurchaseDocsSql(scope: PurchaseScope): SQL {
  const currencyCond = scope.currency === 'all' ? sql`` : sql`AND pb.currency = ${scope.currency}`;
  return sql`WITH ${baseDocsCte(scope)}
    SELECT COUNT(DISTINCT pb.id)::int AS n FROM purchase_base pb WHERE pb.currency <> 'IRR' AND pb.rate IS NULL ${currencyCond}`;
}

export interface PurchaseDimensionSql {
  key: SQL;
  label: SQL;
  code: SQL;
  unit: SQL;
}

/** کلید و برچسب هر تفکیک روی purchase_facts (برچسب دوره در کارساز ساخته می‌شود) */
export const PURCHASE_DIMENSION_SQL: Record<PurchaseDimension, PurchaseDimensionSql> = {
  supplier: { key: sql`f.supplier_key`, label: sql`f.supplier_label`, code: sql`NULL::text`, unit: sql`NULL::text` },
  item: { key: sql`f.item_id::text`, label: sql`f.item_name`, code: sql`f.item_code`, unit: sql`f.item_unit` },
  category: { key: sql`lower(f.category)`, label: sql`NULLIF(f.category, '')`, code: sql`NULL::text`, unit: sql`NULL::text` },
  period: { key: sql`COALESCE(f.period_key, '')`, label: sql`NULL::text`, code: sql`NULL::text`, unit: sql`NULL::text` },
};

const BOUGHT = sql`FILTER (WHERE NOT f.returned AND NOT f.voided)`;
const RETURNED = sql`FILTER (WHERE f.returned AND NOT f.voided)`;
const VOIDED = sql`FILTER (WHERE f.voided)`;

/** ستون‌های مبلغ هر گروه (رشته دهدهی، جمع در SQL) */
export const purchaseAmountColumns = (byPeriod = false): SQL => sql`
  COUNT(DISTINCT f.doc_id) ${BOUGHT}::int AS document_count,
  COUNT(DISTINCT f.doc_id) ${RETURNED}::int AS return_count,
  COUNT(DISTINCT f.doc_id) ${VOIDED}::int AS voided_count,
  COUNT(DISTINCT f.doc_id) FILTER (WHERE f.later)::int AS later_voided_count,
  COALESCE(SUM(f.qty) ${BOUGHT}, 0)::text AS quantity,
  COALESCE(SUM(f.qty) ${RETURNED}, 0)::text AS return_quantity,
  COALESCE(SUM(f.sign * f.qty) ${VOIDED}, 0)::text AS voided_quantity,
  COALESCE(SUM(f.gross) ${BOUGHT}, 0)::text AS gross,
  COALESCE(SUM(f.discount) ${BOUGHT}, 0)::text AS discount,
  COALESCE(SUM(f.correction), 0)::text AS correction,
  COALESCE(-SUM(f.net) ${RETURNED}, 0)::text AS return_amount,
  COALESCE(SUM(f.net) ${VOIDED}, 0)::text AS voided_amount,
  COALESCE(SUM(${byPeriod ? sql`f.period_price_net` : sql`f.price_net`}), 0)::text AS price_net,
  COALESCE(SUM(${byPeriod ? sql`f.period_price_qty` : sql`f.price_qty`}), 0)::text AS price_quantity,
  COALESCE(SUM(f.net), 0)::text AS net`;

/** خرید خالص، عددی، برای مرتب کردن */
export const PURCHASE_NET_SUM = sql`COALESCE(SUM(f.net), 0)`;
