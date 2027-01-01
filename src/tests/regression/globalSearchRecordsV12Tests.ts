import { sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { appSettings, bankAccounts, documentItems, journalVoucherItems, personnel, pieceworkPayrolls, productionProjects, salesCorrections, treasuryTransactions } from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { createTestDocument, createTestItem, createTestVoucher } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, accountIdsByCode, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith } from './fiscalClosingTests.js';

/**
 * v12: the global search finds vouchers, payslips, colleagues, treasury accounts and rows, and a number typed as an amount;
 * «فاکتور ۱۱۰» reads the number among the documents. Each section answers only a reader who may open its page. On v12.6.8
 * a voucher number, a payslip number and «فاکتور ۱۱۰» found nothing.
 */

type Client = { get: (url: string) => PromiseLike<{ status: number; body: unknown }> };
type Found = Record<string, Array<{ id: number; amount?: number; currency?: string }>> & { failedSections: string[] };
const NEW_SECTIONS = ['personnel', 'vouchers', 'treasury', 'payslips', 'bankAccounts'] as const;

async function searchOf(client: Client, q: string): Promise<Found> {
  const res = await client.get(`/api/global-search?q=${encodeURIComponent(q)}`);
  if (res.status !== 200) throw new Error(`the search q=${encodeURIComponent(q)} returned ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  return res.body as Found;
}
const ids = (found: Found, section: string): number[] => (found[section] ?? []).map(row => Number(row.id));

/** one of each record, with numbers no other record of the sandbox has */
async function seedRecords() {
  const { 1101: cash, 4101: sales } = await accountIdsByCode('1101', '4101');
  const rows = (amount: number) => [{ accountId: cash, debit: amount, credit: 0 }, { accountId: sales, debit: 0, credit: amount }];
  const { voucher } = await createTestVoucher({ voucherNumber: 7110, description: 'سند اجارهٔ کارگاه', date: '2026-05-10' }, rows(48_731_900));
  // a number that only holds the searched one, and a newer day
  const { voucher: holder } = await createTestVoucher({ voucherNumber: 97110, description: 'سند دیگر', date: '2026-06-10' }, rows(1_000));
  const { voucher: euro, items: euroRows } = await createTestVoucher({ voucherNumber: 8001, description: 'سند ارزی', currency: 'EUR' }, rows(912.345));
  const { voucher: mixed, items: mixedRows } = await createTestVoucher({ voucherNumber: 8002, description: 'سند چندارزی' }, rows(300));
  await orm.update(journalVoucherItems).set({ currency: 'EUR', exchangeRate: 1_000_000 as never }).where(sql`${journalVoucherItems.voucherId} = ${euro.id}`);
  await orm.update(journalVoucherItems).set({ currency: 'USD', exchangeRate: 777_000 as never }).where(sql`${journalVoucherItems.id} = ${mixedRows[0].id}`);
  if (euroRows.length !== 2) throw new Error('setup: the euro voucher has no rows');

  const [person] = await orm.insert(personnel).values({ firstName: 'مهرناز', lastName: 'علی زاده', fullName: 'مهرناز علی زاده', personnelCode: 'PX-71', phone: '09127412032', jobTitle: 'ملیله‌کار', nationalId: '0499370899', cardNumber: '5022291012345678' }).returning();
  const [payslip] = await orm.insert(pieceworkPayrolls).values({
    payrollNumber: 'PAY-5533', personnelId: person.id, startDate: '2026-04-21', endDate: '2026-05-21', title: 'فیش اردیبهشت', netPayable: 63_418_200 as never,
  }).returning();
  const [bank] = await orm.insert(bankAccounts).values({ code: 'B-71', title: 'جاری فروشگاه', type: 'bank', bankName: 'بانک آزمایشی', cardNumber: '6037991122334455', accountNumber: '0100-77-1' }).returning();
  const [receipt] = await orm.insert(treasuryTransactions).values({
    transactionNumber: 'REC-9417', type: 'receipt', date: '2026-05-11', method: 'bank_transfer', amount: 27_655_300 as never, partyName: 'بوتیک نمونه', trackingNumber: 'TRK55102', bankAccountId: bank.id,
  }).returning();
  const item = await createTestItem({ type: 'product', stocks: {} });
  const { document: invoice, items: lines } = await createTestDocument(
    { type: 'invoice', status: 'draft', refNumber: '110', buyerName: 'خریدار نمونه', vatAmount: 1_000_000 as never, serviceChargeAmount: 250_000 as never },
    [{ itemId: item.id, quantity: 2, unitPrice: 5_600_000 }],
  );
  await orm.update(documentItems).set({ discount: 200_000 as never }).where(sql`${documentItems.id} = ${lines[0].id}`);
  return { voucher, holder, euro, mixed, person, payslip, bank, receipt, invoice };
}

export async function runGlobalSearchRecordsV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const finds = 'reg_global_search_records_v12';
  if (shouldRun(finds, 'v12', 'search', 'global')) {
    await runCase(results, finds, 'v12: global search finds a voucher, a payslip, a colleague, a treasury account, a treasury row and an invoice by number, by name, with the kind of record before the number, and by amount in the unit the screens show', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const r = await seedRecords();
      const mustFind = async (q: string, section: string, id: number, first = false) => {
        const found = await searchOf(admin, q);
        const got = ids(found, section);
        if (first ? got[0] !== id : !got.includes(id)) problems.push(`q=${encodeURIComponent(q)} gave ${section} ${JSON.stringify(got)}, expected ${id}${first ? ' first' : ''}`);
        if (found.failedSections.length > 0) problems.push(`q=${encodeURIComponent(q)} failed in ${JSON.stringify(found.failedSections)}`);
        return found;
      };

      await mustFind('7110', 'vouchers', r.voucher.id, true);
      await mustFind('سند ۷۱۱۰', 'vouchers', r.voucher.id, true);
      await mustFind('سند حسابداری شمارهٔ ۷۱۱۰', 'vouchers', r.voucher.id, true);
      await mustFind('اجاره', 'vouchers', r.voucher.id);
      await mustFind('فاکتور ۱۱۰', 'documents', r.invoice.id, true);
      await mustFind('فاکتور فروش شماره ۱۱۰', 'documents', r.invoice.id, true);
      await mustFind('pay-5533', 'payslips', r.payslip.id, true);
      await mustFind('فیش ۵۵۳۳', 'payslips', r.payslip.id);
      await mustFind('علیزاده', 'personnel', r.person.id);
      await mustFind('همکار مهرناز', 'personnel', r.person.id);
      await mustFind('0912 741', 'personnel', r.person.id);
      await mustFind('علی‌زاده', 'payslips', r.payslip.id);
      await mustFind('6037-9911-2233', 'bankAccounts', r.bank.id);
      await mustFind('جاري فروشگاه', 'bankAccounts', r.bank.id, true);
      await mustFind('TRK55102', 'treasury', r.receipt.id, true);

      const byAmount = await mustFind('۴۸٬۷۳۱٬۹۰۰', 'vouchers', r.voucher.id);
      if (byAmount.vouchers[0]?.amount !== 48_731_900 || byAmount.vouchers[0]?.currency !== 'IRR') problems.push(`the voucher shows ${JSON.stringify(byAmount.vouchers[0])}`);
      await mustFind('مبلغ 63,418,200', 'payslips', r.payslip.id);
      await mustFind('27655300 ریال', 'treasury', r.receipt.id);
      // 2 × 5,600,000 − 200,000 + VAT 1,000,000 + charge 250,000
      await mustFind('12,250,000', 'documents', r.invoice.id);
      // a price correction changes the amount its list shows: 12,250,000 − 1,090,000
      await orm.insert(salesCorrections).values({
        documentId: r.invoice.id, date: '2026-05-12', reason: 'تخفیف پس از فروش', grossAmount: -1_000_000 as never, discountAmount: 0 as never, vatAmount: -90_000 as never, amount: -1_090_000 as never,
      });
      await mustFind('11,160,000', 'documents', r.invoice.id);
      if (ids(await searchOf(admin, '12,250,000'), 'documents').includes(r.invoice.id)) problems.push('the corrected invoice was found by its amount before the correction');
      const euro = await mustFind('912.345', 'vouchers', r.euro.id);
      if (euro.vouchers[0]?.currency !== 'EUR') problems.push(`the euro voucher shows ${JSON.stringify(euro.vouchers[0])}`);
      await mustFind('۹۱۲٫۳۴۵ یورو', 'vouchers', r.euro.id);
      if (ids(await searchOf(admin, '912.345 دلار'), 'vouchers').length > 0) problems.push('a euro voucher was found as dollars');
      // a voucher of two currencies has a rial total: 300 dollars at 777,000
      await mustFind('233,100,000', 'vouchers', r.mixed.id);
      if (ids(await searchOf(admin, '48,731,901'), 'vouchers').length > 0) problems.push('another amount found the voucher');

      // a leading kind also asks for the rest alone; what holds the whole phrase stays before the many that hold only the rest
      for (let n = 0; n < 12; n += 1) await createTestItem({ type: 'product', code: `7${100 + n}`, name: `آویز ${n}`, stocks: {} });
      const ring = await createTestItem({ type: 'product', code: 'RNG-1', name: 'انگشتر نقره شماره ۷ نگین‌دار', stocks: {} });
      await mustFind('شماره ۷', 'items', ring.id, true);
      await orm.insert(productionProjects).values([1, 2, 3, 4, 5, 6].map(n => ({ projectCode: `V-${n}`, title: `ویلا ${n}` })));
      const [repair] = await orm.insert(productionProjects).values({ projectCode: 'V-9', title: 'بازسازی کامل پروژه ویلا دماوند' }).returning();
      await mustFind('پروژه ویلا', 'projects', repair.id, true);
      const { document: noted } = await createTestDocument({ type: 'invoice', status: 'draft', refNumber: '501', date: '2026-04-01', notes: 'بابت فاکتور فروش قبلی' }, []);
      for (let n = 0; n < 6; n += 1) await createTestDocument({ type: 'invoice', status: 'draft', refNumber: `60${n}`, date: '2026-06-01', notes: 'فروش حضوری' }, []);
      await mustFind('فاکتور فروش', 'documents', noted.id, true);
      // a note on a longer number is not the phrase
      const { document: prefixed } = await createTestDocument({ type: 'invoice', status: 'draft', refNumber: 'INV-0733', date: '2026-04-01' }, []);
      for (let n = 0; n < 5; n += 1) await createTestDocument({ type: 'return', status: 'draft', refNumber: `65${n}`, date: '2026-05-01', notes: `مرجوعی فاکتور 733${n}` }, []);
      const { document: newer } = await createTestDocument({ type: 'return', status: 'draft', refNumber: '660', date: '2026-04-02', notes: 'مرجوعی فاکتور 733 (نیمه)' }, []);
      await mustFind('فاکتور ۷۳۳', 'documents', newer.id, true);
      await mustFind('فاکتور ۰۷۳۳', 'documents', prefixed.id, true);
      await mustFind('فاکتور ۷۳۳ (نیمه', 'documents', newer.id, true);
      // a direction mark or a half-space alone is no search
      for (const empty of ['\u2066', '\u200c']) {
        const found = await searchOf(admin, empty);
        if (['items', 'documents', 'projects', ...NEW_SECTIONS].some(section => ids(found, section).length > 0)) problems.push(`an invisible character ${JSON.stringify(empty)} found records`);
      }

      await orm.insert(appSettings).values({ key: 'currency', value: 'TOMAN' }).onConflictDoUpdate({ target: appSettings.key, set: { value: 'TOMAN' } });
      invalidateSettingsCache();
      try {
        await mustFind('4,873,190', 'vouchers', r.voucher.id);
        await mustFind('48,731,900 ریال', 'vouchers', r.voucher.id);
        if (ids(await searchOf(admin, '48,731,900'), 'vouchers').length > 0) problems.push('with amounts shown in toman, a number in rials found the voucher');
      } finally {
        invalidateSettingsCache();
      }
      assertNoProblems(problems);
      return 'found by number, name, kind and amount';
    }));
    invalidateSettingsCache();
  }

  const access = 'reg_global_search_records_access_v12';
  if (shouldRun(access, 'v12', 'search', 'global', 'permissions')) {
    await runCase(results, access, 'v12: each section of the global search answers only a reader who may open its page, by text and by amount', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      await seedRecords();
      const texts = ['7110', '48731900', 'PAY-5533', '63418200', 'علی زاده', 'جاری فروشگاه', '6037991122334455', 'REC-9417', '27655300'];
      const cases: Array<[string[], string[]]> = [
        [['daily_logs.view'], []],
        [['documents.view', 'customers.view', 'products.view', 'projects.view'], []],
        [['accounting.vouchers'], ['vouchers']],
        [['accounting.treasury'], ['treasury', 'bankAccounts']],
        [['accounting.cheques'], []],
        [['personnel.view'], ['personnel']],
        // the work-log page without the payslip amounts, and the amounts without the page
        [['piecework.view'], []],
        [['personnel.manage'], []],
        [['piecework.view', 'piecework.payroll'], ['payslips']],
      ];
      for (const [permissions, open] of cases) {
        const client = await sandboxClientWith(permissions);
        const seen = new Set<string>();
        for (const q of texts) {
          const found = await searchOf(client, q);
          for (const section of NEW_SECTIONS) if (ids(found, section).length > 0) seen.add(section);
        }
        const got = NEW_SECTIONS.filter(section => seen.has(section));
        const want = NEW_SECTIONS.filter(section => open.includes(section));
        if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${permissions.join(', ')} found ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
      }
      // the fields the colleagues list hides are not searched either
      const hidden = await sandboxClientWith(['personnel.view']);
      for (const q of ['0499370899', '5022291012345678']) {
        if (ids(await searchOf(hidden, q), 'personnel').length > 0) problems.push(`personnel.view found a colleague by q=${encodeURIComponent(q)}, a field its list hides`);
      }
      const clerk = await sandboxClientWith(['documents.view']);
      if (ids(await searchOf(clerk, '12250000'), 'documents').length !== 1) problems.push('a documents reader did not find the invoice by its amount');
      const other = await sandboxClientWith(['customers.view']);
      if (ids(await searchOf(other, '12250000'), 'documents').length !== 0) problems.push('a reader without the documents keys found an invoice by its amount');
      assertNoProblems(problems);
      return 'each new section follows its page';
    }));
  }
  return results;
}
