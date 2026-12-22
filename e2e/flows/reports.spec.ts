import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  adminApi, closeDb, createSupplier, dataOf, db, signIn, uniqueSuffix, type AdminApi, type Json,
} from '../support/flowKit';
import { isoToJalaliDate, toStorageDate } from '../../src/utils/calendarDate';
import { toEnglishDigits, toPersianDigits } from '../../src/utils/persianNumber';

/**
 * v12: report numbers from the server to the screen. One small business day is registered through the API, its figures are
 * worked out by hand below, and each report is opened in the browser on that day and must show them. A server test alone
 * does not see a page that reads another field name and shows zero, and a page test alone makes up its own answer.
 *
 * The day (rials), a day of its own on which nothing else is registered:
 *   purchase        10 × 400,000                                  = 4,000,000   approved
 *   invoice A        3 × 900,000 − 200,000 discount               = 2,500,000   approved, VAT 10% = 250,000
 *   invoice B        1 × 1,000,000                                = 1,000,000   its voucher stays a draft
 *   invoice C        1 × 500,000                                  =   500,000   approved, then voided (reversed today)
 *   money in from the customer 1,000,000, money out to the supplier 400,000    approved
 *
 * The management reports count the documents (A and B) or every voucher; the official statements count the approved
 * vouchers of that day (A and C, whose reversal is on the day of the void) and say that one draft is left out.
 */
const COST = 400_000;
const PURCHASE = 10 * COST;
const A = { quantity: 3, price: 900_000, discount: 200_000, net: 2_500_000, vat: 250_000 };
const B = { quantity: 1, price: 1_000_000 };
const C = { quantity: 1, price: 500_000 };
const MONEY_IN = 1_000_000;
const MONEY_OUT = 400_000;

const TEXT = {
  apply: { trial: 'اعمال تاریخ', income: 'به‌روزرسانی', balance: 'به‌روزرسانی ترازنامه', cashFlow: 'نمایش گزارش' },
  subsidiaryLevel: 'سطح ۳: معین',
  cashFlowButton: 'گزارش جریان نقدینگی',
  payables: 'بدهی به تأمین‌کنندگان',
} as const;

interface Day { iso: string; jalali: string; customer: string; supplier: string; bank: string; voided: string }

let kit: AdminApi;
let day: Day;

const shiftDay = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The first day from 1 Ordibehesht 1405 on which no voucher stands, so a second run on the same database has a day of its own */
async function freeDay(): Promise<{ iso: string; jalali: string }> {
  const [first, end] = ['1405/02/01', '1405/07/01'].map(d => String(toStorageDate(d)));
  const [last] = await db<{ day: string | null }>('SELECT MAX(date) AS day FROM journal_vouchers WHERE date >= $1 AND date < $2', [first, end]);
  const iso = last.day ? shiftDay(last.day.slice(0, 10), 1) : first;
  return { iso, jalali: isoToJalaliDate(iso) };
}

async function prepare(api: AdminApi): Promise<Day> {
  const suffix = uniqueSuffix();
  const { iso, jalali } = await freeDay();
  const customerName = `مشتری گزارش آزمون ${suffix}`;
  const customer = dataOf(await api.send('post', '/api/customers', {
    name: customerName, phone: `0914${String(Date.now()).slice(-7)}`, type: 'customer',
  }));
  const supplier = await createSupplier(api, `تأمین‌کننده گزارش آزمون ${suffix}`);
  const item = dataOf(await api.send('post', '/api/items', {
    type: 'product', name: `انگشتر گزارش ${suffix}`, code: `RP-${suffix}`, unit: 'عدد', category: 'انگشتر',
  }));
  const document = async (docType: string, line: Json, more: Json) => Number(dataOf(await api.send('post', '/api/documents', {
    docType, inOut: docType === 'receipt' ? 'in' : 'out', status: 'final', date: jalali, items: [{ itemId: item.id, ...line }], ...more,
  })).docId);
  const buyer = { partyId: customer.id, buyerName: customerName, refNumber: 'auto' };
  await document('receipt', { quantity: 10, unit_price: COST }, { partyId: supplier.id, buyerName: supplier.name, refNumber: `RP-REC-${suffix}` });
  await document('invoice', { quantity: A.quantity, unit_price: A.price, discount: A.discount }, { ...buyer, vatPercent: 10 });
  const draftId = await document('invoice', { quantity: B.quantity, unit_price: B.price }, buyer);
  const voidedId = await document('invoice', { quantity: C.quantity, unit_price: C.price }, buyer);

  const [ledger] = await db<{ id: number }>(
    "SELECT a.id FROM accounts a JOIN accounts p ON p.id = a.parent_id WHERE a.code = '1003' AND p.code = '10' AND a.is_deleted = 0");
  const bankTitle = `بانک گزارش آزمون ${suffix}`;
  const bank = dataOf(await api.send('post', '/api/accounting/bank-accounts', {
    title: bankTitle, type: 'bank', bankName: 'بانک آزمون', currency: 'IRR', initialBalance: '0', accountId: ledger.id,
  }));
  const treasury = (type: 'receipt' | 'payment', amount: number, party: Json) => api.send('post', '/api/accounting/treasury', {
    type, amount, method: 'bank_transfer', date: iso, bankAccountId: bank.id, ...party,
  });
  await treasury('receipt', MONEY_IN, { partyType: 'customer', partyId: customer.id, partyName: customerName });
  await treasury('payment', MONEY_OUT, { partyType: 'supplier', partyId: supplier.id, partyName: supplier.name });

  const vouchers = await db<{ id: number }>(
    'SELECT id FROM journal_vouchers WHERE date = $1 AND is_deleted = 0 AND source_document_id IS DISTINCT FROM $2', [iso, draftId]);
  await api.send('post', '/api/accounting/vouchers/batch-approve', { ids: vouchers.map(v => v.id) });
  await api.send('delete', `/api/documents/${voidedId}`);
  const [voided] = await db<{ ref: string }>('SELECT ref_number AS ref FROM documents WHERE id = $1', [voidedId]);
  return { iso, jalali, customer: customerName, supplier: supplier.name, bank: bankTitle, voided: voided.ref };
}

/** The number in a text of the page: Persian digits, separators and a unit are left aside, and a lone dash is zero */
function numberIn(text: string): number {
  const plain = toEnglishDigits(text).replace(/[٬,\s\u200e\u200f]/g, '').replace('٫', '.').replace('−', '-');
  if (/^[-—]$/.test(plain)) return 0;
  const found = /-?\d+(\.\d+)?/.exec(plain);
  return found ? Number(found[0]) : Number.NaN;
}

/** Waits until the element shows the number, as the page fetches again after a change of the day */
async function expectNumber(where: Locator, expected: number, what: string): Promise<void> {
  await expect(where, what).toBeVisible();
  await expect.poll(async () => numberIn(await where.innerText()), { message: what }).toBe(expected);
}

/** The numbers of the cells of a table row, from the given column on */
async function expectCells(row: Locator, from: number, expected: number[], what: string): Promise<void> {
  await expect(row, what).toBeVisible();
  await expect.poll(async () => (await row.locator('td').allInnerTexts()).slice(from, from + expected.length).map(numberIn), { message: what }).toEqual(expected);
}

const afterTitle = (page: Page, title: string) => page.getByText(title, { exact: true }).first().locator('xpath=following-sibling::*[1]');

async function pickDay(input: Locator, jalali: string): Promise<void> {
  // the calendar of an empty field opens on today and writes it, so the field is opened before the day is typed
  await input.click();
  await expect(input).not.toHaveValue('');
  await input.fill(toPersianDigits(jalali));
  await input.press('Enter');
  await expect(input).toHaveValue(toPersianDigits(jalali));
}

/** The day in both date fields of a management report */
async function setRange(page: Page): Promise<void> {
  const dates = page.getByText('از:', { exact: true }).locator('xpath=..').locator('input');
  // the start first: an end before the start would be refused
  await pickDay(dates.nth(0), day.jalali);
  await pickDay(dates.nth(1), day.jalali);
}

/** The value of a card of the ratios page, whose label may stand beside a badge */
const ratio = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]').locator('.font-mono');

async function openStatement(page: Page, subTab: string): Promise<void> {
  await signIn(page);
  await page.goto(`/accounting/reports?subTab=${subTab}`);
}

test.beforeAll(async () => {
  kit = await adminApi();
  day = await prepare(kit);
});

test.afterAll(async () => {
  await kit?.dispose();
  await closeDb();
});

test('the sales report shows the invoices of the day and explains its difference with the ledger', async ({ page }) => {
  await signIn(page);
  await page.goto('/management-reports/sales');
  await setRange(page);
  const net = A.net + B.price;
  await expectNumber(afterTitle(page, 'فروش خالص (پس از تخفیف)'), net, 'net sales');
  await expectNumber(afterTitle(page, 'فروش خالص پس از برگشت'), net, 'net sales after returns');
  await expectNumber(afterTitle(page, 'سود ناخالص'), net - (A.quantity + B.quantity) * COST, 'gross profit');
  const line = page.getByText('هم‌خوانی با دفتر کل', { exact: true }).locator('xpath=..');
  await expectNumber(line.getByText(/^دفتر کل:/), net + C.price, 'sales in the ledger');
  await expectNumber(line.getByText(/^تفاوت:/), -C.price, 'difference with the ledger');
  const voided = page.getByTestId('ledger-check-voided').locator('tbody tr');
  await expect(voided).toHaveCount(1);
  await expect(voided.locator('td').first()).toHaveText(`فاکتور فروش ${toPersianDigits(day.voided)}`);
  await expectCells(voided, 1, [C.price], 'voided invoice in the ledger');
});

test('the purchase report shows the purchase of the day and equals the ledger', async ({ page }) => {
  await signIn(page);
  await page.goto('/management-reports/purchases');
  await setRange(page);
  await expectNumber(afterTitle(page, 'خرید خالص'), PURCHASE, 'net purchases');
  const line = page.getByText('هم‌خوانی با دفتر کل', { exact: true }).locator('xpath=..');
  await expectNumber(line.getByText(/^دفتر کل:/), PURCHASE, 'purchases in the ledger');
  await expectNumber(line.getByText(/^تفاوت:/), 0, 'difference with the ledger');
});

test('the VAT report shows the VAT of the invoices and of the ledger', async ({ page }) => {
  await signIn(page);
  await page.goto('/management-reports/vat');
  await setRange(page);
  await expectNumber(afterTitle(page, 'مالیات فاکتورهای فروش'), A.vat, 'VAT of the invoices');
  await expectCells(page.getByTestId('vat-ledger-figures').locator('tr', { hasText: 'بستانکار دوره' }), 1, [A.vat], 'VAT in the ledger');
});

test('the aging report shows what the customer owes and what is owed to the supplier on that day', async ({ page }) => {
  await signIn(page);
  await page.goto('/management-reports/aging');
  await pickDay(page.getByText('تاریخ گزارش:', { exact: true }).locator('xpath=..').locator('input'), day.jalali);
  // the voided invoice was still owed on that day; the draft one is counted and told apart
  const owed = A.net + A.vat + B.price + C.price - MONEY_IN;
  await expectCells(page.locator('tbody tr', { hasText: day.customer }), 1, [owed, owed, 0, 0, 0, 0, 0, B.price], 'the customer');
  await page.getByRole('button', { name: TEXT.payables, exact: true }).click();
  const due = PURCHASE - MONEY_OUT;
  await expectCells(page.locator('tbody tr', { hasText: day.supplier }), 1, [due, due, 0, 0, 0, 0, 0, 0], 'the supplier');
});

test('the cash flow report shows the money in and out of the bank account', async ({ page }) => {
  await signIn(page);
  await page.goto('/accounting/treasury');
  await page.getByRole('button', { name: TEXT.cashFlowButton }).click();
  const dialog = page.getByRole('dialog');
  await pickDay(dialog.locator('input').nth(0), day.jalali);
  await pickDay(dialog.locator('input').nth(1), day.jalali);
  await dialog.getByRole('button', { name: TEXT.apply.cashFlow }).click();
  await expectCells(dialog.locator('tbody tr', { hasText: day.bank }), 1, [0, MONEY_IN, MONEY_OUT, MONEY_IN - MONEY_OUT], 'the bank account');
  await expectNumber(afterTitle(page, 'ورودی نقدینگی'), MONEY_IN, 'money in');
  await expectNumber(afterTitle(page, 'خروجی نقدینگی'), MONEY_OUT, 'money out');
  await expectNumber(afterTitle(page, 'جریان خالص نقد'), MONEY_IN - MONEY_OUT, 'net cash flow');
});

test('the trial balance shows the turnover of the approved vouchers of the day', async ({ page }) => {
  await openStatement(page, 'trial_balance');
  await pickDay(page.getByPlaceholder('از تاریخ...'), day.jalali);
  await pickDay(page.getByPlaceholder('تا تاریخ...'), day.jalali);
  await page.getByRole('button', { name: TEXT.subsidiaryLevel }).click();
  const owed = A.net + A.vat + C.price;
  const costOfSales = (A.quantity + C.quantity) * COST;
  // the turnover of the day; the balance beside it also holds what came before
  const rows: Array<[code: string, debit: number, credit: number]> = [
    ['1003', MONEY_IN, MONEY_OUT],
    ['1201', owed, MONEY_IN],
    ['1403', PURCHASE, costOfSales],
    ['3001', MONEY_OUT, PURCHASE],
    ['3203', 0, A.vat],
    ['5001', 0, A.quantity * A.price + C.price],
  ];
  for (const [code, ...expected] of rows) {
    const row = page.locator('tbody tr', { has: page.getByRole('cell', { name: toPersianDigits(code), exact: true }) });
    await expectCells(row, 4, expected, `account ${code}`);
  }
});

test('the income statement shows the profit of the approved vouchers and the draft it leaves out', async ({ page }) => {
  await openStatement(page, 'income_statement');
  const dates = page.getByText('از:', { exact: true }).locator('xpath=..').locator('input');
  await pickDay(dates.nth(0), day.jalali);
  await pickDay(dates.nth(1), day.jalali);
  await dates.first().locator('xpath=ancestor::div[contains(@class,"no-print")][1]').getByRole('button', { name: TEXT.apply.income, exact: true }).click();
  const sales = A.net + C.price;
  const costOfSales = (A.quantity + C.quantity) * COST;
  await expectNumber(afterTitle(page, 'درآمد فروش و خدمات (الف)'), sales, 'sales');
  await expectNumber(afterTitle(page, 'بهای تمام شده کالای فروش رفته (ب)'), costOfSales, 'cost of sales');
  await expectNumber(afterTitle(page, 'سود ناخالص (الف - ب)'), sales - costOfSales, 'gross profit');
  await expectNumber(afterTitle(page, 'سود خالص (سود عملیاتی + د)'), sales - costOfSales, 'net profit');
  await expectNumber(afterTitle(page, 'سود (زیان) خالص دوره مالی:'), sales - costOfSales, 'net profit on top');
  const notice = page.getByTestId('uncounted-drafts');
  await expect(notice).toContainText('۱ سند پیش‌نویس');
  await expectNumber(notice.locator('strong').nth(1), B.price + B.quantity * COST, 'amount of the draft voucher');
});

test('the balance sheet grows by what the day added', async ({ page }) => {
  await openStatement(page, 'balance_sheet');
  const asOf = page.getByText('تا تاریخ:', { exact: true }).locator('xpath=..').locator('input');
  const read = async (jalali: string) => {
    await pickDay(asOf, jalali);
    const answer = page.waitForResponse(r => r.url().includes('/reports/balance-sheet') && r.url().includes(String(toStorageDate(jalali))));
    await page.getByRole('button', { name: TEXT.apply.balance }).click();
    expect((await answer).status()).toBe(200);
    await expect(page.getByRole('button', { name: TEXT.apply.balance })).toBeEnabled();
    const at = async (title: string) => numberIn(await afterTitle(page, title).innerText());
    return { assets: await at('دارایی‌ها'), liabilities: await at('بدهی‌های جاری'), profit: await at('سود (زیان) دوره'), both: await at('بدهی‌ها و حقوق صاحبان سهام') };
  };
  const before = await read(isoToJalaliDate(shiftDay(day.iso, -1)));
  const after = await read(day.jalali);
  const costOfSales = (A.quantity + C.quantity) * COST;
  const profit = A.net + C.price - costOfSales;
  const liabilities = PURCHASE - MONEY_OUT + A.vat;
  expect({
    assets: after.assets - before.assets, liabilities: after.liabilities - before.liabilities, profit: after.profit - before.profit, both: after.both - before.both,
  }).toEqual({ assets: liabilities + profit, liabilities, profit, both: liabilities + profit });
});

test('the ratios come from the same amounts', async ({ page }) => {
  await openStatement(page, 'ratios');
  await pickDay(page.getByText('تا تاریخ:', { exact: true }).locator('xpath=..').locator('input'), day.jalali);
  // cash 600,000, customers 2,250,000 and stock 2,400,000 against 3,850,000 of suppliers and VAT; a profit of 1,400,000 on sales of 3,000,000
  await expectNumber(ratio(page, 'نسبت جاری'), 1.36, 'current ratio');
  await expectNumber(ratio(page, 'نسبت آنی (سریع)'), 0.74, 'quick ratio');
  await expectNumber(ratio(page, 'نسبت نقدی'), 0.16, 'cash ratio');
  await expectNumber(ratio(page, 'حاشیه سود ناخالص'), 46.7, 'gross margin');
  await expectNumber(ratio(page, 'حاشیه سود خالص'), 46.7, 'net margin');
});
