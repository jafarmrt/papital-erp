import { pool } from '../../db/drizzle.js';
import { fin } from '../../lib/financialDecimal.js';
import { DocumentService } from '../../services/document.service.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
import { KardexWacRecalculatorService } from '../../services/inventory/kardexWacRecalculator.service.js';
import { testSupplier, createTestItem } from '../fixtures/factories.js';
import type { InvariantScope } from './businessInvariants.js';
import { invariantProblems, itemState, watermarks } from './scenarioHelpers.js';

/**
 * v8.0.9 — سناریوی سخت‌گیرانه بهای ورود خرید با تخفیف (TD-250) برای سوئیت business_invariants.
 * تابع فهرست مشکلات را برمی‌گرداند؛ فهرست خالی یعنی رفتار درست.
 */

async function kardexInPrice(documentId: number): Promise<string> {
  const res = await pool.query<{ p: string }>(
    `SELECT unit_price::text AS p FROM transactions WHERE document_id = $1 AND type = 'in' AND is_deleted = 0 AND reversal_of_id IS NULL LIMIT 1`,
    [documentId]);
  return fin(res.rows[0]?.p ?? 0).toString();
}

/**
 * TD-250: کالای خرید با تخفیف ردیف با قیمت خالص پس از تخفیف وارد انبار می‌شود — ریالی، ارزی (تسعیر روی قیمت خالص) و
 * با نهایی‌سازی پیش‌نویس؛ WAC، کاردکس و دفتر کل یکی می‌مانند و ابطال آن را دقیق برمی‌گرداند.
 */
export async function checkPurchaseDiscountInCost(wh: string): Promise<string[]> {
  const problems: string[] = [];
  const mark = await watermarks();
  const irr = await createTestItem({ type: 'raw_material', stocks: {}, weightedAverageCost: 0 });
  const usd = await createTestItem({ type: 'raw_material', stocks: {}, weightedAverageCost: 0 });
  const usdRounding = await createTestItem({ type: 'raw_material', stocks: {}, weightedAverageCost: 0 });
  const drafted = await createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 });
  const scope: InvariantScope = { ...mark, itemIds: [irr.id, usd.id, usdRounding.id, drafted.id] };
  const supplier = await testSupplier('تامین‌کننده آزمون تخفیف');
  const receipt = (itemId: number, quantity: number, unitPrice: number, discount: number, date: string, extra: Record<string, unknown> = {}) =>
    DocumentService.createDocument({
      docType: 'receipt', inOut: 'in', status: 'final', date, user: 'inv', buyerName: supplier,
      items: [{ itemId, quantity, unitPrice, discount, location: wh }], ...extra,
    });

  // ریالی: ۱۰ × ۱۰۰٬۰۰۰ با تخفیف ردیف ۱۰۰٬۰۰۰ ← خالص ۹۰۰٬۰۰۰، بهای واحد ۹۰٬۰۰۰
  const irrReceipt = await receipt(irr.id, 10, 100000, 100000, '2026-01-10');
  const irrPrice = await kardexInPrice(irrReceipt);
  const irrState = await itemState(irr.id);
  if (!fin(irrPrice).equals(90000) || !fin(irrState.wac).equals(90000)) problems.push(`IRR receipt with discount: Kardex cost ${irrPrice} and WAC ${irrState.wac}, expected 90,000`);

  // ارزی: ۱۰ × ۲ دلار با تخفیف ۲ دلار و نرخ ۶۰۰٬۰۰۰ ← خالص ۱٫۸ دلار = ۱٬۰۸۰٬۰۰۰ ریال
  await receipt(usd.id, 10, 2, 2, '2026-01-10', { currency: 'USD', exchangeRate: 600000 });
  const usdState = await itemState(usd.id);
  if (!fin(usdState.wac).equals(1080000)) problems.push(`foreign-currency receipt with discount: WAC ${usdState.wac}, expected 1,080,000`);
  // ارزی با قیمت خالص غیرگرد: ۸ × ۰٫۴۷ − ۰٫۱۹ = ۳٫۵۷ دلار ← ۰٫۴۴۶۲۵ دلار = ۲۶۷٬۷۵۰ ریال (نه ۰٫۴۴۶۳ × ۶۰۰٬۰۰۰ = ۲۶۷٬۷۸۰)
  await receipt(usdRounding.id, 8, 0.47, 0.19, '2026-01-10', { currency: 'USD', exchangeRate: 600000 });
  const usdRoundingState = await itemState(usdRounding.id);
  if (!fin(usdRoundingState.wac).equals(267750)) problems.push(`foreign-currency receipt with an uneven net price: WAC ${usdRoundingState.wac}, expected 267,750`);

  // پیش‌نویس و نهایی‌سازی: ۴ × ۵۰٬۰۰۰ با تخفیف ۴۰٬۰۰۰ ← بهای واحد ۴۰٬۰۰۰
  const draft = await receipt(drafted.id, 4, 50000, 40000, '2026-01-11', { status: 'draft' });
  await DocumentService.finalizeDocument(draft, 'inv');
  const draftPrice = await kardexInPrice(draft);
  if (!fin(draftPrice).equals(40000)) problems.push(`finalizing a draft receipt with discount: Kardex cost ${draftPrice}, expected 40,000`);

  problems.push(...await invariantProblems(scope, 'after the discounted receipts'));

  await DocumentService.deleteDocument(irrReceipt, 'inv');
  const afterVoid = await itemState(irr.id);
  if (afterVoid.stock !== 0) problems.push(`voiding the discounted receipt did not bring stock to zero: ${afterVoid.stock}`);
  problems.push(...await invariantProblems(scope, 'after voiding the discounted receipt'));
  return problems;
}

/**
 * TD-254: ابطال خروج (فروش با سند حسابداری پیش‌نویس یا تأییدشده، و حواله) پس از تغییر WAC، کالا را با بهای همان خروج
 * برمی‌گرداند و WAC را بازمحاسبه می‌کند؛ ارزش انبار با دفتر کل یکی می‌ماند و بازسازی کاردکس همان WAC را می‌دهد.
 */
export async function checkVoidOutflowRestoresCost(wh: string): Promise<string[]> {
  const problems: string[] = [];
  const mark = await watermarks();
  const sold = await createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 });
  const approved = await createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 });
  const issued = await createTestItem({ type: 'raw_material', stocks: {}, weightedAverageCost: 0 });
  const scope: InvariantScope = { ...mark, itemIds: [sold.id, approved.id, issued.id] };
  const supplier = await testSupplier('تامین‌کننده آزمون ابطال خروج');
  const receipt = (itemId: number, quantity: number, unitPrice: number, date: string) => DocumentService.createDocument({
    docType: 'receipt', inOut: 'in', status: 'final', date, user: 'inv', buyerName: supplier,
    items: [{ itemId, quantity, unitPrice, location: wh }],
  });
  const outflow = (docType: 'invoice' | 'remittance', itemId: number, quantity: number, date: string) => DocumentService.createDocument({
    docType, inOut: 'out', status: 'final', date, user: 'inv', buyerName: 'مشتری آزمون ابطال خروج',
    items: [{ itemId, quantity, unitPrice: 250000, location: wh }],
  });

  // ۱۰ × ۱۰۰٬۰۰۰، خروج ۵ (بها ۱۰۰٬۰۰۰)، ۵ × ۳۰۰٬۰۰۰ (WAC ۲۰۰٬۰۰۰)، ابطال خروج ← ۱۵ عدد با WAC ۱۶۶٬۶۶۶٫۶۶۶۷
  const cases: Array<[string, { id: number }, 'invoice' | 'remittance', boolean]> = [
    ['فروش با سند پیش‌نویس', sold, 'invoice', false],
    ['فروش با سند تأییدشده', approved, 'invoice', true],
    ['حواله خروج', issued, 'remittance', false],
  ];
  for (const [label, item, docType, approve] of cases) {
    await receipt(item.id, 10, 100000, '2026-03-01');
    const out = await outflow(docType, item.id, 5, '2026-03-02');
    await receipt(item.id, 5, 300000, '2026-03-03');
    if (approve) {
      const vouchers = await pool.query<{ id: number }>('SELECT id FROM journal_vouchers WHERE source_document_id = $1 AND is_deleted = 0', [out]);
      await VoucherService.approveJournalVouchers(vouchers.rows.map(v => v.id), undefined, 'inv');
    }
    await DocumentService.deleteDocument(out, 'inv');
    const state = await itemState(item.id);
    if (state.stock !== 15 || fin(state.wac).subtract(fin('166666.6667')).abs().greaterThan(fin(0.01))) {
      problems.push(`${label}: after voiding the outflow stock ${state.stock} and WAC ${state.wac}, expected 15 and 166,666.6667`);
    }
    // v9.0.90 (TD-487): بازسازی WAC را تغییر نمی‌دهد؛ WAC بازپخش کاردکس که گزارش می‌کند باید همان WAC زنده باشد
    const rebuilt = await KardexWacRecalculatorService.rebuildItemFromLedger(item.id, { user: 'inv' });
    if (fin(rebuilt.replayWac).subtract(fin(state.wac)).abs().greaterThan(fin(0.01))) problems.push(`${label}: Kardex replay gave WAC ${rebuilt.replayWac}, live WAC ${state.wac}`);
  }
  problems.push(...await invariantProblems(scope, 'after voiding the outflows'));
  return problems;
}

async function voucherInventoryDebit(documentId: number): Promise<string> {
  const res = await pool.query<{ d: string }>(
    `SELECT COALESCE(SUM(i.debit), 0)::text AS d FROM journal_voucher_items i JOIN journal_vouchers v ON v.id = i.voucher_id
       JOIN accounts a ON a.id = i.account_id
      WHERE v.source_document_id = $1 AND v.is_deleted = 0 AND i.is_deleted = 0 AND a.code IN ('1401', '1402', '1403')`, [documentId]);
  return fin(res.rows[0]?.d ?? 0).toString();
}

/**
 * TD-256: ورود با قیمت صفر کالای دارای WAC به همان WAC ارزش‌گذاری می‌شود و ردیف کاردکس همان بها را دارد؛ ابطال آن WAC را
 * تغییر نمی‌دهد، بازسازی کاردکس همان WAC را می‌دهد و سند حسابداری رسید تولید (حتی با ردیف قیمت‌دار دیگری از همان کالا
 * که WAC را تغییر می‌دهد) با ارزش کاردکس یکی است.
 */
export async function checkZeroPriceReceiptAtWac(wh: string): Promise<string[]> {
  const problems: string[] = [];
  const mark = await watermarks();
  const single = await createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 });
  const mixed = await createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 });
  const scope: InvariantScope = { ...mark, itemIds: [single.id, mixed.id] };
  const production = (lines: Array<[number, number, number]>, date: string) => DocumentService.createDocument({
    docType: 'production_receipt', inOut: 'in', status: 'final', date, user: 'inv',
    items: lines.map(([itemId, quantity, unitPrice]) => ({ itemId, quantity, unitPrice, location: wh })),
  });

  // ۱۰ × ۱۰۰٬۰۰۰ و سپس ۱۰ × ۰ ← ۲۰ عدد با WAC ۱۰۰٬۰۰۰؛ ردیف کاردکس رسید دوم ۱۰۰٬۰۰۰
  await production([[single.id, 10, 100000]], '2026-04-01');
  const free = await production([[single.id, 10, 0]], '2026-04-02');
  const freePrice = await kardexInPrice(free);
  if (!fin(freePrice).equals(100000)) problems.push(`Kardex row of a production receipt at price zero: ${freePrice}, expected the current WAC 100,000`);
  problems.push(...await invariantProblems(scope, 'after the production receipt at price zero'));

  await DocumentService.deleteDocument(free, 'inv');
  const afterVoid = await itemState(single.id);
  if (afterVoid.stock !== 10 || !fin(afterVoid.wac).equals(100000)) {
    problems.push(`void of a receipt at price zero: stock ${afterVoid.stock} and WAC ${afterVoid.wac}, expected 10 and 100,000`);
  }
  const rebuilt = await KardexWacRecalculatorService.rebuildItemFromLedger(single.id, { user: 'inv' });
  if (!fin(rebuilt.replayWac).equals(afterVoid.wac)) problems.push(`Kardex replay after voiding a receipt at price zero gave WAC ${rebuilt.replayWac}, live WAC ${afterVoid.wac}`);

  // یک رسید تولید با دو ردیف همان کالا: ۱۰ × ۰ (به WAC ۱۰۰٬۰۰۰) و ۵ × ۲۵۰٬۰۰۰ (WAC ← ۱۳۰٬۰۰۰) ← سند حسابداری ۲٬۲۵۰٬۰۰۰
  await production([[mixed.id, 10, 100000]], '2026-04-01');
  const mixedDoc = await production([[mixed.id, 10, 0], [mixed.id, 5, 250000]], '2026-04-03');
  const debit = await voucherInventoryDebit(mixedDoc);
  if (!fin(debit).equals(2250000)) problems.push(`journal voucher of a production receipt with zero-price and priced lines: ${debit}, expected Kardex value 2,250,000`);
  problems.push(...await invariantProblems(scope, 'after the void and the mixed production receipt'));
  return problems;
}

/**
 * TD-268 (کاوش رگرسیون؛ رفع v8.0.17): رسید خرید با قیمت صفر (کالای رایگان یا جایزه) برای کالای دارای WAC، موجودی را به
 * WAC جاری ارزش‌گذاری می‌کند؛ پیش از v8.0.17 سند حسابداری از قیمت سند (صفر) ساخته و صادر نمی‌شد و ارزش انبار به اندازه
 * مقدار × WAC از دفتر کل بیشتر می‌شد. برمی‌گرداند آیا ناوردایی ارزش انبار = دفتر کل نقض شد.
 */
export async function probeZeroPricePurchaseWithoutVoucher(wh: string): Promise<boolean> {
  const mark = await watermarks();
  const item = await createTestItem({ type: 'raw_material', stocks: {}, weightedAverageCost: 0 });
  const scope: InvariantScope = { ...mark, itemIds: [item.id] };
  const supplier = await testSupplier('تامین‌کننده آزمون کالای رایگان');
  const receipt = (unitPrice: number, quantity: number, date: string) => DocumentService.createDocument({
    docType: 'receipt', inOut: 'in', status: 'final', date, user: 'inv', buyerName: supplier,
    items: [{ itemId: item.id, quantity, unitPrice, location: wh, donated: unitPrice === 0 }],
  });
  await receipt(100000, 10, '2026-04-01');
  await receipt(0, 5, '2026-04-02');
  return (await invariantProblems(scope, 'رسید خرید با قیمت صفر')).some(p => p.includes('I3_stock_value_equals_ledger'));
}

interface VoucherLine { code: string; currency: string; debit: string; credit: string; rate: string }

async function voucherLines(documentId: number): Promise<VoucherLine[]> {
  const res = await pool.query<VoucherLine>(
    `SELECT a.code, COALESCE(i.currency, 'IRR') AS currency, i.debit::text AS debit, i.credit::text AS credit,
            COALESCE(i.exchange_rate, 1)::text AS rate
       FROM journal_voucher_items i JOIN journal_vouchers v ON v.id = i.voucher_id JOIN accounts a ON a.id = i.account_id
      WHERE v.source_document_id = $1 AND v.is_deleted = 0 AND i.is_deleted = 0 ORDER BY i.id`, [documentId]);
  return res.rows;
}

function creditOn(lines: VoucherLine[], code: string): string {
  return lines.filter(l => l.code === code).reduce((sum, l) => sum.add(fin(l.credit)), fin(0)).toString();
}

/**
 * TD-268 (تصمیم مالک محصول — گزینه ب): کالای رایگان رسید و خرید (قیمت صفر یا تخفیف کامل ردیف) به WAC جاری وارد انبار
 * می‌شود و سند حسابداری همان ارزش را بدهکار موجودی و بستانکار «درآمد کالای اهدایی» (5204) می‌کند؛ تأمین‌کننده فقط
 * بهای ردیف‌های بها‌دار را بستانکار می‌شود. سند ارزی ارزش ریالی کاردکس را به ارز سند می‌برد. ابطال سند را برمی‌گرداند
 * و ارزش انبار در همه گام‌ها با دفتر کل یکی است.
 */
export async function checkFreeGoodsVoucherAtWac(wh: string): Promise<string[]> {
  const problems: string[] = [];
  const mark = await watermarks();
  const material = await createTestItem({ type: 'raw_material', stocks: {}, weightedAverageCost: 0 });
  const other = await createTestItem({ type: 'raw_material', stocks: {}, weightedAverageCost: 0 });
  const imported = await createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 });
  const scope: InvariantScope = { ...mark, itemIds: [material.id, other.id, imported.id] };
  type Line = { itemId: number; quantity: number; unitPrice: number; discount?: number; donated?: boolean };
  const supplier = await testSupplier('تامین‌کننده آزمون کالای اهدایی');
  const receipt = (docType: 'receipt' | 'purchase', lines: Line[], date: string, extra: Record<string, unknown> = {}) =>
    DocumentService.createDocument({
      docType, inOut: 'in', status: 'final', date, user: 'inv', buyerName: supplier,
      items: lines.map(l => ({ ...l, location: wh })), ...extra,
    });

  // رسید ۱۰ × ۱۰۰٬۰۰۰، سپس رسید ۵ عدد رایگان ← بدهکار موجودی و بستانکار ۵۲۰۴ هر دو ۵۰۰٬۰۰۰؛ بدون سطر تأمین‌کننده
  await receipt('receipt', [{ itemId: material.id, quantity: 10, unitPrice: 100000 }], '2026-08-01');
  const free = await receipt('receipt', [{ itemId: material.id, quantity: 5, unitPrice: 0, donated: true }], '2026-08-02');
  const freeLines = await voucherLines(free);
  if (!fin(creditOn(freeLines, '5204')).equals(500000) || freeLines.some(l => l.code === '3001')) {
    problems.push(`free goods receipt: credit on 5204 ${creditOn(freeLines, '5204')} and lines ${freeLines.map(l => l.code).join(',')}, expected 500,000 with no supplier line`);
  }
  if (!fin((await itemState(material.id)).wac).equals(100000)) problems.push('free goods changed the WAC');
  problems.push(...await invariantProblems(scope, 'after the free goods receipt'));

  // خرید با ردیف بها‌دار (۴ × ۵۰٬۰۰۰ از کالای دیگر)، ردیف رایگان (۲ عدد) و ردیف با تخفیف کامل (۱ × ۱۰۰٬۰۰۰ − ۱۰۰٬۰۰۰)
  const mixed = await receipt('purchase', [
    { itemId: other.id, quantity: 4, unitPrice: 50000 },
    { itemId: material.id, quantity: 2, unitPrice: 0, donated: true },
    { itemId: material.id, quantity: 1, unitPrice: 100000, discount: 100000, donated: true },
  ], '2026-08-03');
  const mixedLines = await voucherLines(mixed);
  if (!fin(creditOn(mixedLines, '3001')).equals(200000) || !fin(creditOn(mixedLines, '5204')).equals(300000)) {
    problems.push(`mixed purchase: credit on 3001 ${creditOn(mixedLines, '3001')} and 5204 ${creditOn(mixedLines, '5204')}, expected 200,000 and 300,000`);
  }
  problems.push(...await invariantProblems(scope, 'after the mixed purchase with free goods'));

  // رسید ارزی: ۲ × ۵۰۰ دلار (نرخ ۶۰۰٬۰۰۰، WAC ۳۰۰٬۰۰۰٬۰۰۰ ریال)، سپس ۱ عدد رایگان ← ۵۰۰ دلار بستانکار ۵۲۰۴
  const usd = { currency: 'USD', exchangeRate: 600000 };
  await receipt('receipt', [{ itemId: imported.id, quantity: 2, unitPrice: 500 }], '2026-08-04', usd);
  const usdFree = await receipt('receipt', [{ itemId: imported.id, quantity: 1, unitPrice: 0, donated: true }], '2026-08-05', usd);
  const usdLine = (await voucherLines(usdFree)).find(l => l.code === '5204');
  if (!usdLine || usdLine.currency !== 'USD' || !fin(usdLine.credit).equals(500) || !fin(usdLine.rate).equals(600000)) {
    problems.push(`foreign-currency free goods receipt: 5204 line ${JSON.stringify(usdLine ?? null)}, expected 500 USD at rate 600,000`);
  }
  problems.push(...await invariantProblems(scope, 'after the foreign-currency free goods receipt'));

  // ابطال رسید کالای رایگان: سند پیش‌نویس حذف و موجودی برمی‌گردد؛ WAC و ارزش انبار با دفتر کل یکی می‌مانند
  await DocumentService.deleteDocument(free, 'inv');
  if ((await voucherLines(free)).length > 0) problems.push('voiding the free goods receipt did not delete the journal voucher');
  if (!fin((await itemState(material.id)).wac).equals(100000)) problems.push('voiding the free goods changed the WAC');
  problems.push(...await invariantProblems(scope, 'after voiding the free goods receipt'));
  return problems;
}
