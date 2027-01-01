import { sql, type SQL } from 'drizzle-orm';
import type { PeriodBucket, ReportRange } from '../../lib/reports/reportPeriods.js';
import { NO_SELLER_FILTER } from '../../lib/reports/saleSeller.js';
import { correctedShareSum } from '../accounting/priceShareSum.js';
import type { SalesDimension, SalesReportFilters } from '../../lib/reports/salesReport.js';
import { countedDocumentsCte, countedLine, salesCorrectionEvents } from './countedDocuments.js';

/**
 * v10.1.8 (D-03، طرح گزارش‌های مدیریتی §۲): بخش‌های SQL گزارش فروش. هر پرسش از `salesFactsCte` آغاز می‌شود: یک ردیف برای
 * هر (سند، کالا)، با مبلغ‌ها به ارز نما و بهای کاردکس همان سند.
 *
 * - سند: فاکتور فروش (و پیش‌فاکتور قطعی‌شده قدیمی با نوع proforma، همان که سند حسابداری فروش می‌گیرد) و برگشت از فروش،
 *   قطعی و باطل‌نشده (`is_deleted = 0`)، به تاریخ خود سند (ت۵).
 * - طرف حساب: شناسه سند، وگرنه مشتری زنده‌ای با دقیقاً همان نام (همان قاعده سند حسابداری، `documentVoucherPartyId`).
 * - پروژه برگشت: پروژه خودش، وگرنه پروژه فاکتور اصلی. کانال: فاکتوری (یا فاکتور اصلی برگشتی) که سفارش ووکامرس دارد برخط است.
 * - v12 evaluation: the seller is the personnel named on the invoice; a return and a correction count for the seller of their invoice.
 * - ارز (ت۴): نمای «all» هر سند ارزی را با نرخ خود سند به ریال می‌آورد و سند ارزی بی نرخ را کنار می‌گذارد؛ نمای یک ارز فقط
 *   سندهای همان ارز با مبلغ خودشان، و بهای ریالی کاردکس را با نرخ سند به آن ارز می‌برد.
 * - بها: جمع `total_price` ردیف‌های خروج (برای برگشت، ورود) فعال و غیرمعکوس همان سند و کالا؛ بی ردیف کاردکس، مقدار × میانگین
 *   موزون بهای جاری (همان پشتیبان سند حسابداری فروش).
 * - v12: a document voided after its day was locked stays there and is taken back on the day of the void: `sign` is -1 on that row
 *   and its amounts go to columns of their own (`voided_*`), never to the invoices or returns of that day (`countedDocuments.ts`).
 * - v12: a purchase price corrected after a sale or a return adds the share of its goods to the cost of each (`correctedShareSum`).
 * - v12 request 9: a corrected price of a sales invoice is a row of its own on the day of the correction (`kind` 'correction',
 *   `correction_id`): what it added to the sales, the discount and the VAT, with no quantity, cost or invoice count. The invoice
 *   keeps its own amounts on its own day, as the ledger does, so no reported month changes. A correction stays when its invoice
 *   is voided, because only one that was put back to nothing lets the void through (`assertVoidHasNoSalesCorrection`).
 */

export interface SalesScope extends SalesReportFilters {
  range: ReportRange;
  /** 'all' یا کد ارز با حروف بزرگ */
  currency: string;
  /** دوره‌ها، فقط وقتی دوره یکی از تفکیک‌هاست */
  buckets?: PeriodBucket[] | null;
}

/** سندهای بازه با پالایه‌های سطح سند، پیش از پالایه ارز */
function baseDocsCte(scope: SalesScope): SQL {
  const filters: SQL[] = [];
  if (scope.partyId) filters.push(sql`b.party_id = ${scope.partyId}`);
  if (scope.projectId) filters.push(sql`b.project_id = ${scope.projectId}`);
  if (scope.channel) filters.push(sql`b.channel = ${scope.channel}`);
  if (scope.sellerId) filters.push(scope.sellerId === NO_SELLER_FILTER ? sql`b.seller_id IS NULL` : sql`b.seller_id = ${Number(scope.sellerId)}`);
  const where = filters.length > 0 ? sql`WHERE ${sql.join(filters, sql` AND `)}` : sql``;
  return sql`${countedDocumentsCte(scope.range, ['invoice', 'proforma', 'return'])},
  sales_events AS (
    SELECT cd.id, cd.day, cd.sign, cd.voided, cd.later, NULL::int AS correction_id, NULL::numeric AS vat FROM counted_documents cd
    UNION ALL
    ${salesCorrectionEvents(scope.range, sql`c.vat_amount`)}
  ),
  sales_base AS (
    SELECT b.* FROM (
      SELECT d.id, cd.correction_id,
             CASE WHEN cd.correction_id IS NOT NULL THEN 'correction' WHEN d.type = 'return' THEN 'return' ELSE 'sale' END AS kind,
             cd.day, cd.voided, cd.later,
             CASE WHEN d.type = 'return' THEN -cd.sign ELSE cd.sign END AS sign,
             COALESCE(d.party_id, (
               SELECT c.id FROM customers c
                WHERE c.is_deleted = 0 AND c.name = btrim(COALESCE(d.buyer_name, ''))
                ORDER BY c.id LIMIT 1
             )) AS party_id,
             btrim(COALESCE(d.buyer_name, '')) AS buyer_name,
             COALESCE(d.project_id, o.project_id) AS project_id,
             COALESCE(d.seller_personnel_id, o.seller_personnel_id) AS seller_id,
             UPPER(COALESCE(NULLIF(btrim(d.currency), ''), 'IRR')) AS currency,
             NULLIF(d.exchange_rate, 0) AS rate,
             COALESCE(cd.vat, d.vat_amount, 0) AS vat,
             CASE WHEN cd.correction_id IS NULL THEN COALESCE(d.service_charge_amount, 0) ELSE 0 END AS service_charge,
             CASE WHEN d.void_counted_online = 1 OR (d.void_counted_on IS NULL AND EXISTS (
               SELECT 1 FROM woocommerce_order_logs w WHERE w.erp_document_id = COALESCE(d.return_of_document_id, d.id)
             )) THEN 'online' ELSE 'direct' END AS channel
        FROM sales_events cd
        JOIN documents d ON d.id = cd.id
        LEFT JOIN documents o ON o.id = d.return_of_document_id
    ) b
    ${where}
  )`;
}

/** سندهای نما: پالایه ارز، ضریب مبلغ و ضریب بها */
function viewDocsCte(currency: string): SQL {
  if (currency === 'all') {
    return sql`sales_docs AS (
      SELECT sb.*, CASE WHEN sb.currency = 'IRR' THEN 1::numeric ELSE sb.rate END AS factor, 1::numeric AS cost_factor
        FROM sales_base sb
       WHERE sb.currency = 'IRR' OR sb.rate IS NOT NULL
    )`;
  }
  const costFactor = currency === 'IRR' ? sql`1::numeric` : sql`1 / sb.rate`;
  return sql`sales_docs AS (
    SELECT sb.*, 1::numeric AS factor, ${costFactor} AS cost_factor
      FROM sales_base sb
     WHERE sb.currency = ${currency}
  )`;
}

function bucketsCte(buckets: PeriodBucket[] | null | undefined): SQL {
  if (!buckets || buckets.length === 0) return sql`sales_buckets (key, from_day, to_day) AS (SELECT NULL::text, NULL::date, NULL::date WHERE false)`;
  const rows = buckets.map(b => sql`(${b.key}::text, ${b.from}::date, ${b.to}::date)`);
  return sql`sales_buckets (key, from_day, to_day) AS (VALUES ${sql.join(rows, sql`, `)})`;
}

/** پیشوند WITH همه پرسش‌های گزارش: sales_base، sales_docs، sales_lines، sales_kardex، sales_buckets و sales_facts */
export function salesFactsCte(scope: SalesScope): SQL {
  const lineFilters: SQL[] = [];
  if (scope.itemId) lineFilters.push(sql`sl.item_id = ${scope.itemId}`);
  if (scope.category !== undefined && scope.category !== null) {
    lineFilters.push(sql`lower(btrim(COALESCE(i.category, ''))) = lower(btrim(${scope.category}::text))`);
  }
  const lineWhere = lineFilters.length > 0 ? sql`WHERE ${sql.join(lineFilters, sql` AND `)}` : sql``;
  return sql`WITH ${baseDocsCte(scope)},
  ${viewDocsCte(scope.currency)},
  sales_lines AS (
    SELECT di.document_id, NULL::int AS correction_id, di.item_id,
           SUM(di.quantity) AS qty,
           SUM(di.quantity * COALESCE(di.unit_price, 0)) AS gross,
           SUM(COALESCE(di.discount, 0)) AS discount
      FROM document_items di
     WHERE di.document_id IN (SELECT id FROM sales_docs) AND ${countedLine(sql`di`)}
     GROUP BY di.document_id, di.item_id
    UNION ALL
    SELECT c.document_id, c.id, cl.item_id, 0, SUM(cl.gross_amount), SUM(cl.discount_amount)
      FROM sales_correction_lines cl
      JOIN sales_corrections c ON c.id = cl.correction_id
     WHERE c.id IN (SELECT correction_id FROM sales_docs)
     GROUP BY c.document_id, c.id, cl.item_id
  ),
  sales_kardex AS (
    SELECT t.document_id, t.item_id, SUM(t.total_price + ${correctedShareSum(sql`t.id`)}) AS cost
      FROM transactions t
      JOIN documents d ON d.id = t.document_id
     WHERE d.id IN (SELECT id FROM sales_docs)
       -- only the void of a document takes its rows out
       AND (t.is_deleted = 0 OR d.void_counted_on IS NOT NULL)
       AND t.reversal_of_id IS NULL
       AND t.type = CASE WHEN d.type = 'return' THEN 'in' ELSE 'out' END
     GROUP BY t.document_id, t.item_id
  ),
  ${bucketsCte(scope.buckets)},
  sales_facts AS (
    SELECT sd.id AS doc_id, sd.kind, sd.voided, sd.later, sd.sign, sd.day, sd.channel, sd.project_id,
           sd.seller_id, sp.full_name AS seller_name,
           CASE WHEN sd.party_id IS NOT NULL THEN 'p' || sd.party_id ELSE 'n' || lower(sd.buyer_name) END AS customer_key,
           COALESCE(c.name, NULLIF(sd.buyer_name, '')) AS customer_label,
           sl.item_id, i.name AS item_name, i.code AS item_code, i.unit AS item_unit,
           btrim(COALESCE(i.category, '')) AS category,
           pp.title AS project_title, pp.project_code,
           bk.key AS period_key,
           sl.qty,
           sl.gross * sd.factor AS gross,
           sl.discount * sd.factor AS discount,
           (sl.gross - sl.discount) * sd.factor AS net,
           CASE WHEN sd.correction_id IS NOT NULL THEN 0 ELSE COALESCE(sk.cost, sl.qty * COALESCE(i.weighted_average_cost, 0)) * sd.cost_factor END AS cost
      FROM sales_lines sl
      JOIN sales_docs sd ON sd.id = sl.document_id AND sd.correction_id IS NOT DISTINCT FROM sl.correction_id
      LEFT JOIN items i ON i.id = sl.item_id
      LEFT JOIN customers c ON c.id = sd.party_id
      LEFT JOIN production_projects pp ON pp.id = sd.project_id
      LEFT JOIN personnel sp ON sp.id = sd.seller_id
      LEFT JOIN sales_kardex sk ON sk.document_id = sl.document_id AND sk.item_id = sl.item_id
      LEFT JOIN sales_buckets bk ON sd.day BETWEEN bk.from_day AND bk.to_day
    ${lineWhere}
  )`;
}

/** شمار سندهای ارزی بی نرخ تبدیل که نما نتوانست به ریال (یا بهایشان را به ارز نما) ببرد */
export function unconvertedDocsSql(scope: SalesScope): SQL {
  const currencyCond = scope.currency === 'all' ? sql`` : sql`AND sb.currency = ${scope.currency}`;
  return sql`WITH ${baseDocsCte(scope)}
    SELECT COUNT(DISTINCT sb.id)::int AS n FROM sales_base sb WHERE sb.currency <> 'IRR' AND sb.rate IS NULL ${currencyCond}`;
}

export interface DimensionSql {
  key: SQL;
  label: SQL;
  code: SQL;
  unit: SQL;
}

/** کلید و برچسب هر تفکیک روی sales_facts (نام دسته و برچسب کانال و دوره در کارساز ساخته می‌شود) */
export const DIMENSION_SQL: Record<SalesDimension, DimensionSql> = {
  item: { key: sql`f.item_id::text`, label: sql`f.item_name`, code: sql`f.item_code`, unit: sql`f.item_unit` },
  customer: { key: sql`f.customer_key`, label: sql`f.customer_label`, code: sql`NULL::text`, unit: sql`NULL::text` },
  category: { key: sql`lower(f.category)`, label: sql`NULLIF(f.category, '')`, code: sql`NULL::text`, unit: sql`NULL::text` },
  period: { key: sql`COALESCE(f.period_key, '')`, label: sql`NULL::text`, code: sql`NULL::text`, unit: sql`NULL::text` },
  project: { key: sql`COALESCE(f.project_id::text, '')`, label: sql`f.project_title`, code: sql`f.project_code`, unit: sql`NULL::text` },
  channel: { key: sql`f.channel`, label: sql`NULL::text`, code: sql`NULL::text`, unit: sql`NULL::text` },
  seller: { key: sql`COALESCE(f.seller_id::text, '')`, label: sql`f.seller_name`, code: sql`NULL::text`, unit: sql`NULL::text` },
};

/** the sales with what their corrections added; how many invoices there are is counted by `INVOICE` */
const SALE = sql`FILTER (WHERE f.kind IN ('sale', 'correction') AND NOT f.voided)`;
const INVOICE = sql`FILTER (WHERE f.kind = 'sale' AND NOT f.voided)`;
const RETURN = sql`FILTER (WHERE f.kind = 'return' AND NOT f.voided)`;
const VOIDED = sql`FILTER (WHERE f.voided)`;

/** ستون‌های مبلغ هر گروه (رشته دهدهی، جمع در SQL). v12: `voided_*` is what the voids of earlier documents add or take away */
export const AMOUNT_COLUMNS = sql`
  COUNT(DISTINCT f.doc_id) ${INVOICE}::int AS invoice_count,
  COUNT(DISTINCT f.doc_id) ${RETURN}::int AS return_count,
  COUNT(DISTINCT f.doc_id) ${VOIDED}::int AS voided_count,
  COUNT(DISTINCT f.doc_id) FILTER (WHERE f.later)::int AS later_voided_count,
  COALESCE(SUM(f.qty) ${SALE}, 0)::text AS quantity,
  COALESCE(SUM(f.qty) ${RETURN}, 0)::text AS return_quantity,
  COALESCE(SUM(f.sign * f.qty) ${VOIDED}, 0)::text AS voided_quantity,
  COALESCE(SUM(f.gross) ${SALE}, 0)::text AS gross,
  COALESCE(SUM(f.discount) ${SALE}, 0)::text AS discount,
  COALESCE(SUM(f.net) ${SALE}, 0)::text AS net,
  COALESCE(SUM(f.net) ${RETURN}, 0)::text AS return_amount,
  COALESCE(SUM(f.sign * f.net) ${VOIDED}, 0)::text AS voided_amount,
  COALESCE(SUM(f.sign * f.net), 0)::text AS net_after,
  COALESCE(SUM(f.sign * f.cost), 0)::text AS cost`;

/** فروش خالص پس از برگشت، عددی، برای مرتب کردن */
export const NET_AFTER_SUM = sql`COALESCE(SUM(f.sign * f.net), 0)`;

/** مقدار خالص (فروش منهای برگشت) */
export const NET_QUANTITY_SUM = sql`COALESCE(SUM(f.sign * f.qty), 0)`;

/** مالیات و حمل و خدمات سطح سند، در نما */
export function documentLevelSql(scope: SalesScope): SQL {
  return sql`WITH ${baseDocsCte(scope)}, ${viewDocsCte(scope.currency)}
    SELECT COALESCE(SUM(sd.vat * sd.factor) FILTER (WHERE sd.kind IN ('sale', 'correction') AND NOT sd.voided), 0)::text AS vat,
           COALESCE(SUM(sd.vat * sd.factor) FILTER (WHERE sd.kind = 'return' AND NOT sd.voided), 0)::text AS return_vat,
           COALESCE(SUM(sd.sign * sd.vat * sd.factor) FILTER (WHERE sd.voided), 0)::text AS voided_vat,
           COALESCE(SUM(sd.service_charge * sd.factor) FILTER (WHERE sd.kind = 'sale' AND NOT sd.voided), 0)::text AS service_charge,
           COALESCE(SUM(sd.sign * sd.service_charge * sd.factor) FILTER (WHERE sd.voided AND sd.kind = 'sale'), 0)::text AS voided_service_charge
      FROM sales_docs sd`;
}
