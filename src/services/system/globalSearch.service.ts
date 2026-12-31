import { eq, and, or, asc, desc, inArray, sql, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import {
  bankAccounts, customers, documentItems, documents, items, journalVouchers, personnel, pieceworkPayrolls, productionProjects, treasuryTransactions,
} from '../../db/schema.js';
import type { RialDisplayUnit } from '../../lib/rialDisplay.js';
import { parseGlobalSearch, type SectionSearch } from '../../lib/search/globalSearchQuery.js';
import {
  emptyGlobalSearchResult, type GlobalSearchResult, type GlobalSearchSection, type GlobalSearchSections, type GlobalSearchVoucher,
} from '../../lib/search/globalSearchResult.js';
import { containsLikePattern } from '../../lib/sqlLike.js';
import { logger } from '../../middleware/logger.js';
import { phoneMatchKeySql, phoneSearchKey } from '../../lib/search/phoneMatchKey.js';
import { listedVoucherAmount, LISTED_VOUCHER_ROWS_OF_JOURNAL } from '../accounting/voucherListedAmount.js';
import { voucherShownTotalEquals } from '../accounting/voucherShownTotalSql.js';
import { amountEquals, matchesAny, matchesCompact, matchRank } from './globalSearchMatch.js';

/**
 * جستجوی سراسری چندبخشی (GET /global-search).
 * v7.0.53 (audit P2-10): هر بخش فقط وقتی جستجو می‌شود که کاربر مجوز مشاهده همان بخش را داشته باشد
 * (بررسی مجوز در روت انجام می‌شود و این‌جا فقط پرچم آن می‌رسد)؛ بخش بدون مجوز خالی است، نه خطا.
 * نویسه‌های % و _ ورودی escape می‌شوند. v11 phase 6.3p (C12): بخشی که خطا بدهد در `failedSections` نام برده می‌شود.
 * v9.0.291 (TD-675، B16-11): متن ستون و متن جست‌وجو هر دو با `normalizeSearchText` یکسان می‌شوند (ي/ك/ى عربی و ارقام فارسی
 * و عربی)، و نتیجه به ترتیب «برابر، سپس آغاز با، سپس شامل» و بعد کوتاه‌ترین نام می‌آید. پیش‌تر بی ترتیب بود، پس با پنج نام
 * «علی …» خودِ «علی» در پنج نتیجه نمی‌آمد و «كيان» عربی «کیان» را نمی‌یافت.
 * v12: vouchers, payslips, colleagues, treasury accounts and rows too; «فاکتور ۱۱۰» reads the number among the documents, and a
 * number is also looked for as an amount (`parseGlobalSearch`), after the records whose own number it is.
 */

/** a section left out is not searched */
export type GlobalSearchScope = Partial<Record<GlobalSearchSection, boolean>>;

/** a sales document's payable amount, as its list shows it */
const SALES_DOCUMENT_TYPES = ['invoice', 'proforma', 'return'];
const salesPayable: SQL = sql`((SELECT coalesce(sum(di.quantity * coalesce(di.unit_price, 0) - coalesce(di.discount, 0)), 0)
  FROM ${documentItems} di WHERE di.document_id = ${documents.id} AND di.is_deleted = 0) + ${documents.vatAmount} + ${documents.serviceChargeAmount})`;

const SECTION_LIMIT = 5;

type Reader<S extends GlobalSearchSection> = (search: SectionSearch) => Promise<GlobalSearchSections[S]>;

const readItems: Reader<'items'> = search => orm.select({
  id: items.id,
  name: items.name,
  code: items.code,
  type: items.type,
  category: items.category,
  unit: items.unit,
  currentStock: items.currentStock,
  thumbnail: items.thumbnail
})
  .from(items)
  .where(and(eq(items.isDeleted, 0), matchesAny([items.name, items.code, items.category, items.material, items.color], search.texts)))
  .orderBy(matchRank([items.name, items.code], search), sql`length(${items.name})`, asc(items.id))
  .limit(10);

const readCustomers: Reader<'customers'> = search => {
  // OBS-R2-99: a phone-like text also matches the TD-296 phone key
  const phoneKey = phoneSearchKey(search.texts[0]);
  return orm.select({
    id: customers.id,
    name: customers.name,
    city: customers.city,
    province: customers.province,
    address: customers.address
  })
    .from(customers)
    .where(and(eq(customers.isDeleted, 0), or(
      matchesAny([customers.name, customers.city, customers.province, customers.phone], search.texts),
      phoneKey ? sql`${phoneMatchKeySql(customers.phone)} LIKE ${containsLikePattern(phoneKey)}` : undefined,
    )))
    .orderBy(matchRank([customers.name], search), sql`length(${customers.name})`, asc(customers.id))
    .limit(SECTION_LIMIT);
};

const readDocuments: Reader<'documents'> = search => {
  const amount = amountEquals(salesPayable, documents.currency, search.amount);
  const ofAmount = amount && and(inArray(documents.type, SALES_DOCUMENT_TYPES), amount);
  return orm.select({
    id: documents.id,
    ref_number: documents.refNumber,
    buyer_name: documents.buyerName,
    type: documents.type,
    date: documents.date
  })
    .from(documents)
    .where(and(eq(documents.isDeleted, 0), or(matchesAny([documents.refNumber, documents.buyerName, documents.notes], search.texts), ofAmount)))
    .orderBy(matchRank([documents.refNumber, documents.buyerName], search, ofAmount), desc(documents.date), asc(documents.id))
    .limit(SECTION_LIMIT);
};

const readProjects: Reader<'projects'> = search => orm.select({
  id: productionProjects.id,
  project_code: productionProjects.projectCode,
  title: productionProjects.title,
  status: productionProjects.status,
  customer_name: productionProjects.customerName
})
  .from(productionProjects)
  .where(and(
    eq(productionProjects.isDeleted, 0),
    matchesAny([productionProjects.title, productionProjects.projectCode, productionProjects.customerName], search.texts),
  ))
  .orderBy(matchRank([productionProjects.projectCode, productionProjects.title], search), sql`length(${productionProjects.title})`, asc(productionProjects.id))
  .limit(SECTION_LIMIT);

const readPersonnel: Reader<'personnel'> = search => {
  const phoneKey = phoneSearchKey(search.texts[0]);
  return orm.select({
    id: personnel.id,
    fullName: personnel.fullName,
    personnelCode: personnel.personnelCode,
    jobTitle: personnel.jobTitle,
    employmentStatus: personnel.employmentStatus,
  })
    .from(personnel)
    .where(and(eq(personnel.isDeleted, 0), or(
      matchesCompact([personnel.fullName, personnel.personnelCode, personnel.jobTitle], search.texts),
      phoneKey ? sql`${phoneMatchKeySql(personnel.phone)} LIKE ${containsLikePattern(phoneKey)}` : undefined,
    ) ?? sql`false`))
    .orderBy(matchRank([personnel.fullName, personnel.personnelCode], search), sql`length(${personnel.fullName})`, asc(personnel.id))
    .limit(SECTION_LIMIT);
};

async function readVouchers(search: SectionSearch): Promise<GlobalSearchVoucher[]> {
  const amount = search.amount ? voucherShownTotalEquals(search.amount) : undefined;
  const number = sql`CAST(${journalVouchers.voucherNumber} AS TEXT)`;
  const rows = await orm.select({
    id: journalVouchers.id,
    voucherNumber: journalVouchers.voucherNumber,
    date: journalVouchers.date,
    description: journalVouchers.description,
    totalDebit: journalVouchers.totalDebit,
    currency: journalVouchers.currency,
    rows: LISTED_VOUCHER_ROWS_OF_JOURNAL,
  })
    .from(journalVouchers)
    .where(and(eq(journalVouchers.isDeleted, 0), or(
      matchesAny([number, journalVouchers.manualVoucherNumber, journalVouchers.referenceNumber, journalVouchers.description], search.texts),
      amount,
    )))
    .orderBy(matchRank([number, journalVouchers.manualVoucherNumber], search, amount), desc(journalVouchers.date), desc(journalVouchers.id))
    .limit(SECTION_LIMIT);
  return rows.map(({ totalDebit, currency, rows: voucherRows, ...voucher }) => (
    { ...voucher, ...listedVoucherAmount({ totalDebit, currency, rows: voucherRows }) }
  ));
}

const readTreasury: Reader<'treasury'> = async search => {
  const amount = amountEquals(treasuryTransactions.amount, treasuryTransactions.currency, search.amount);
  const rows = await orm.select({
    id: treasuryTransactions.id,
    transactionNumber: treasuryTransactions.transactionNumber,
    type: treasuryTransactions.type,
    date: treasuryTransactions.date,
    partyName: treasuryTransactions.partyName,
    amount: treasuryTransactions.amount,
    currency: treasuryTransactions.currency,
    status: treasuryTransactions.status,
  })
    .from(treasuryTransactions)
    .where(and(eq(treasuryTransactions.isDeleted, 0), or(
      matchesAny([
        treasuryTransactions.transactionNumber, treasuryTransactions.trackingNumber, treasuryTransactions.partyName, treasuryTransactions.description,
      ], search.texts),
      amount,
    )))
    .orderBy(matchRank([treasuryTransactions.transactionNumber, treasuryTransactions.trackingNumber], search, amount), desc(treasuryTransactions.date), desc(treasuryTransactions.id))
    .limit(SECTION_LIMIT);
  return rows.map(row => ({ ...row, amount: row.amount.toNumber() }));
};

const readPayslips: Reader<'payslips'> = async search => {
  const amount = amountEquals(pieceworkPayrolls.netPayable, null, search.amount);
  const rows = await orm.select({
    id: pieceworkPayrolls.id,
    payrollNumber: pieceworkPayrolls.payrollNumber,
    personnelName: personnel.fullName,
    title: pieceworkPayrolls.title,
    netPayable: pieceworkPayrolls.netPayable,
  })
    .from(pieceworkPayrolls)
    .innerJoin(personnel, eq(personnel.id, pieceworkPayrolls.personnelId))
    .where(and(eq(pieceworkPayrolls.isDeleted, 0), or(
      matchesAny([pieceworkPayrolls.payrollNumber, pieceworkPayrolls.title], search.texts),
      matchesCompact([personnel.fullName], search.texts),
      amount,
    )))
    .orderBy(matchRank([pieceworkPayrolls.payrollNumber, personnel.fullName], search, amount), desc(pieceworkPayrolls.endDate), desc(pieceworkPayrolls.id))
    .limit(SECTION_LIMIT);
  return rows.map(row => ({ ...row, netPayable: row.netPayable.toNumber() }));
};

const readBankAccounts: Reader<'bankAccounts'> = search => orm.select({
  id: bankAccounts.id,
  title: bankAccounts.title,
  type: bankAccounts.type,
  bankName: bankAccounts.bankName,
  accountNumber: bankAccounts.accountNumber,
})
  .from(bankAccounts)
  .where(and(eq(bankAccounts.isDeleted, 0), matchesCompact([
    bankAccounts.title, bankAccounts.code, bankAccounts.bankName, bankAccounts.accountNumber, bankAccounts.cardNumber, bankAccounts.shebaNumber,
  ], search.texts) ?? sql`false`))
  .orderBy(matchRank([bankAccounts.title, bankAccounts.code, bankAccounts.accountNumber], search), sql`length(${bankAccounts.title})`, asc(bankAccounts.id))
  .limit(SECTION_LIMIT);

const READERS: { [S in GlobalSearchSection]: Reader<S> } = {
  items: readItems, customers: readCustomers, documents: readDocuments, projects: readProjects, personnel: readPersonnel,
  vouchers: readVouchers, treasury: readTreasury, payslips: readPayslips, bankAccounts: readBankAccounts,
};

/** each wave runs at the same time; two waves, so one search never takes half of the database connections */
const WAVES: ReadonlyArray<readonly GlobalSearchSection[]> = [
  ['items', 'customers', 'documents', 'projects'],
  ['personnel', 'vouchers', 'treasury', 'payslips', 'bankAccounts'],
];

export class GlobalSearchService {
  /**
   * `q` is the trimmed, non-empty search text; `displayUnit` is the unit the reader sees rial amounts in. v11 phase 6.3p (C12):
   * the sections of a wave run at the same time; a section without permission is empty, a failed one is logged and named.
   */
  static async search(q: string, scope: GlobalSearchScope, displayUnit: RialDisplayUnit = 'IRR'): Promise<GlobalSearchResult> {
    const queries = parseGlobalSearch(q, displayUnit);
    const result = emptyGlobalSearchResult();
    const failed = new Set<GlobalSearchSection>();
    const run = async <S extends GlobalSearchSection>(section: S): Promise<void> => {
      if (!scope[section]) return;
      try {
        (result as GlobalSearchSections)[section] = await READERS[section](queries[section]);
      } catch (e) {
        logger.error({ message: `Global search section ${section} failed`, error: e });
        failed.add(section);
      }
    };
    for (const wave of WAVES) await Promise.all(wave.map(section => run(section)));
    result.failedSections = [...failed];
    return result;
  }
}
