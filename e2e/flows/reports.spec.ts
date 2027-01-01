import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  adminApi, businessToday, closeDb, createSupplier, dataOf, db, signIn, uniqueSuffix, type AdminApi, type Json,
} from '../support/flowKit';
import { isoToJalaliDate, toStorageDate } from '../../src/utils/calendarDate';
import { toEnglishDigits, toPersianDigits } from '../../src/utils/persianNumber';

/**
 * v12: report numbers from the server to the screen. One small business day is registered through the API, its figures are
 * worked out by hand below, and each report is opened in the browser on that day and must show them. A server test alone
 * does not see a page that reads another field name and shows zero, and a page test alone makes up its own answer.
 *
 * The day (rials), a day of its own on which nothing else is registered; each piece costs 400,000:
 *   purchase        10 × 400,000                      = 4,000,000   approved
 *   invoice A        4 × 900,000 − 200,000 discount   = 3,400,000   approved, VAT 10% = 340,000
 *   return from A    1 × 850,000, its net price in A  =   850,000   approved, VAT 10% =  85,000
 *   invoice B        1 × 1,000,000                    = 1,000,000   its voucher stays a draft
 *   invoice C        1 × 500,000                      =   500,000   approved, then voided (reversed today)
 *   money in   1,000,000 from the customer, 50,000 bank interest    approved
 *   money out    400,000 to the supplier, 150,000 rent              approved
 *
 * The management reports count the documents (A, its return and B) or every voucher; the official statements count the
 * approved vouchers of that day (A, its return and C, whose reversal is on the day of the void) and say that one draft is
 * left out. The balance sheet and the ratios add up everything until that day: the first is read as the difference with
 * the day before, and the ratios stay the same when the days before are this same day again (a second local run).
 *
 * The stock value list is of the end of that day: 10 bought, 1 returned and 5 sold leave 6 pieces at 400,000. The voided C is
 * not counted there while the ledger still holds its piece on that day.
 *
 * Both dashboards are of today and of every party: a cheque of 305,000 comes from the customer today, and what they showed
 * before the day was registered is taken from what they show now.
 *
 * The project profit is of a project of its own, registered today before any of this: 5 pieces planned and delivered, of 5
 * × 100,000 of material, a registered expense of 100,000 and 4 × 50,000 of piecework. Two are sold for 300,000 each with an
 * invoice of the project and one for 250,000 with an invoice that names no project.
 *
 * The production cost is of a day of its own from 1 Mehr 1405 on, without a project and with drafts alone: 3 × 200,000 of
 * material used, 150,000 of workshop costs, and 2 products received at 300,000 each.
 */
const COST = 400_000;
const LINES = {
  purchase: { quantity: 10, unit_price: COST },
  A: { quantity: 4, unit_price: 900_000, discount: 200_000 },
  returned: { quantity: 1, unit_price: 850_000 },
  B: { quantity: 1, unit_price: 1_000_000 },
  C: { quantity: 1, unit_price: 500_000 },
} as const;
const MONEY = { fromCustomer: 1_000_000, interest: 50_000, toSupplier: 400_000, rent: 150_000, chequeToday: 305_000 } as const;

const SALES = {
  net: 4_400_000, // A 3,400,000 + B 1,000,000
  returns: 850_000,
  afterReturns: 3_550_000,
  grossProfit: 1_950_000, // less 4 pieces: A 4 + B 1 − returned 1
  ledger: 4_050_000, // the voided C is still in the ledger of that day
  voided: 500_000,
};
const PURCHASES = 4_000_000;
const STOCK = { quantity: 6, value: 2_400_000 }; // 10 − A 4 + returned 1 − B 1, each 400,000
const VAT = { sales: 340_000, returns: 85_000, net: 255_000 };
const OWED = {
  customer: 3_305_000, // A 3,740,000 + B 1,000,000 + C 500,000 − return 935,000 − received 1,000,000
  draft: 1_000_000,
  supplier: 3_600_000,
  // the purchase and A are to be paid the same day, so the day after all of the first and what is left of A are past due:
  // A 3,740,000 − return 935,000 − received 1,000,000
  customerPastDue: 1_805_000,
};
/** on the dashboards, today: the voided C is gone, and the cheque moved from the invoices to the cheques */
const OPEN = {
  receivables: 2_805_000, // A 3,740,000 + B 1,000,000 − return 935,000 − received 1,000,000; of it 305,000 is the cheque
  cheque: 305_000,
  waiting: 1_000_000, // the draft voucher of B; that of the cheque only moves the debt from the invoice to the cheque
  payables: 3_600_000,
};
const CASH = { in: 1_050_000, out: 550_000, net: 500_000 };
/** debit and credit of the day by account */
const TURNOVER: Array<[code: string, debit: number, credit: number]> = [
  ['1003', 1_050_000, 550_000], // bank
  ['1201', 4_240_000, 1_935_000], // customers: A and C with VAT; the return and the receipt
  ['1403', 4_400_000, 2_000_000], // finished goods: 10 bought and 1 returned; 5 sold
  ['3001', 400_000, 4_000_000], // suppliers
  ['3203', 85_000, 340_000], // VAT
  ['5001', 0, 4_100_000], // sales before the discount: A 3,600,000 + C 500,000
  ['7002', 150_000, 0], // rent
];
const INCOME = {
  sales: 3_050_000, // A 3,400,000 + C 500,000 − return 850,000
  costOfSales: 1_600_000,
  gross: 1_450_000,
  expenses: 150_000,
  operating: 1_300_000,
  other: 50_000,
  net: 1_350_000,
};
const BALANCE = {
  assets: 5_205_000, // bank 500,000 + customers 2,305,000 + goods 2,400,000
  liabilities: 3_855_000, // supplier 3,600,000 + VAT 255,000
  profit: 1_350_000,
};
const DRAFT_VOUCHER = 1_400_000; // B 1,000,000 and its cost 400,000
/** 5,205,000 ÷ 3,855,000, without goods 2,805,000 ÷ 3,855,000, cash 500,000 ÷ 3,855,000; profits ÷ 3,050,000 */
const RATIOS = { current: 1.35, quick: 0.73, cash: 0.13, grossMargin: 47.5, operatingMargin: 42.6, netMargin: 44.3 };

const PROJECT = { pieces: 5, material: 100_000, expense: 100_000, work: { quantity: 4, rate: 50_000 }, own: { quantity: 2, unit_price: 300_000 }, plain: { quantity: 1, unit_price: 250_000 } } as const;
const PROFIT = {
  withoutWages: { cost: 600_000, one: 120_000, sold: 360_000, profit: 490_000, inStock: 240_000 }, // material 500,000 + expense 100,000; 3 sold, 2 left
  withWages: { cost: 800_000, one: 160_000, sold: 480_000, profit: 370_000, inStock: 320_000 }, // and 200,000 of piecework
  wages: 200_000,
  linked: 600_000,
  estimated: 250_000,
  sales: 850_000,
};

const PRODUCTION = { material: { quantity: 3, unit_price: 200_000 }, workshop: 150_000, product: { quantity: 2, unit_price: 300_000 } } as const;
const PRODUCTION_COST = { materials: 600_000, workshop: 150_000, spent: 750_000, products: 600_000, inProjects: 0, gap: 150_000, percent: 25 };

const TEXT = {
  apply: { income: 'به‌روزرسانی', balance: 'به‌روزرسانی ترازنامه', cashFlow: 'نمایش گزارش' },
  subsidiaryLevel: 'سطح ۳: معین',
  treasuryMenu: 'کارهای دیگر خزانه',
  cashFlowButton: 'گزارش جریان نقدینگی',
  receivables: 'مطالبات از مشتریان',
  payables: 'بدهی به تأمین‌کنندگان',
} as const;

interface OpenBalances { receivables: number; cheques: number; waiting: number; payables: number }
interface Day { iso: string; jalali: string; customer: string; supplier: string; bank: string; voided: string; item: string; before: OpenBalances }

let kit: AdminApi;
let day: Day;
let project: { id: number; code: string; title: string };
let productionDay: string;

const shiftDay = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The first day of the range on which no voucher stands, so a second run on the same database has a day of its own */
async function freeDay(from = '1405/02/01', before = '1405/07/01'): Promise<{ iso: string; jalali: string }> {
  const [first, end] = [from, before].map(d => String(toStorageDate(d)));
  const [last] = await db<{ day: string | null }>('SELECT MAX(date) AS day FROM journal_vouchers WHERE date >= $1 AND date < $2', [first, end]);
  const iso = last.day ? shiftDay(last.day.slice(0, 10), 1) : first;
  return { iso, jalali: isoToJalaliDate(iso) };
}

/** what the dashboards show before the day is registered */
async function openBalancesNow(api: AdminApi): Promise<OpenBalances> {
  const { receivables, payables } = (await api.get('/api/accounting/summary')).stats as Record<'receivables' | 'payables', Record<string, string>>;
  return {
    receivables: Number(receivables.total), cheques: Number(receivables.pendingCheques), waiting: Number(receivables.draftAdded), payables: Number(payables.total),
  };
}

async function prepareProject(api: AdminApi): Promise<typeof project> {
  const suffix = uniqueSuffix();
  const { iso } = businessToday();
  const send = async (url: string, data: Json) => dataOf(await api.send('post', url, data));
  const supplier = await createSupplier(api, `تأمین‌کننده پروژه آزمون ${suffix}`);
  const material = await send('/api/items', { type: 'raw_material', name: `سنگ پروژه ${suffix}`, code: `RPM-${suffix}`, unit: 'عدد', category: 'سنگ' });
  const product = await send('/api/items', { type: 'product', name: `انگشتر پروژه ${suffix}`, code: `RPP-${suffix}`, unit: 'عدد', category: 'انگشتر' });
  const document = (docType: 'receipt' | 'invoice', itemId: unknown, line: Json, more: Json) => send('/api/documents', {
    docType, inOut: docType === 'invoice' ? 'out' : 'in', status: 'final', date: iso, items: [{ itemId, ...line }], ...more,
  });
  await document('receipt', material.id, { quantity: 10, unit_price: PROJECT.material }, { partyId: supplier.id, buyerName: supplier.name, refNumber: `RPM-REC-${suffix}` });
  const title = `پروژه سود آزمون ${suffix}`;
  const created = await send('/api/projects', {
    title, start_date: iso, end_date: iso, quantity: PROJECT.pieces, unit: 'عدد',
    products: [{ id: `prod-${suffix}`, item_id: product.id, item_code: product.code, item_name: product.name, customer_code: '', quantity: PROJECT.pieces, unit: 'عدد', needs_assembly: true }],
  });
  const projectId = Number(created.id);
  await send('/api/inventory/allocations/allocate', { projectId, allocations: [{ itemId: material.id, quantity: PROJECT.pieces }] });
  const accounts = await db<{ id: number; code: string }>("SELECT id, code FROM accounts WHERE code IN ('7002', '1001') AND is_deleted = 0");
  const account = (code: string) => accounts.find(a => a.code === code)?.id;
  await send('/api/accounting/vouchers', {
    date: iso, status: 'draft', description: title, controlReason: title,
    items: [
      { accountId: account('7002'), debit: PROJECT.expense, credit: 0, detailedType: 'project', detailedId: projectId },
      { accountId: account('1001'), debit: 0, credit: PROJECT.expense },
    ],
  });
  const worker = await send('/api/personnel', { firstName: 'پروژه', lastName: suffix, fullName: `پروژه ${suffix}`, personnelCode: `RPW-${suffix}`, salaryType: 'piecework', jobTitle: 'سازنده' });
  const task = await send('/api/piecework/tasks', { code: `RPT-${suffix}`, title: `ساخت ${suffix}`, defaultRate: String(PROJECT.work.rate), unit: 'عدد' });
  await send('/api/piecework/logs', { items: [{ personnelId: Number(worker.id), taskId: Number(task.id), projectId, date: iso, quantity: PROJECT.work.quantity }] });
  await send(`/api/projects/${projectId}/add-to-inventory`, { itemsToAdd: [{ itemId: product.id, quantity: PROJECT.pieces }] });
  const buyerName = `مشتری پروژه آزمون ${suffix}`;
  const buyer = await send('/api/customers', { name: buyerName, phone: `0915${String(Date.now()).slice(-7)}`, type: 'customer' });
  const sale = { partyId: buyer.id, buyerName, refNumber: 'auto' };
  await document('invoice', product.id, PROJECT.own, { ...sale, projectId });
  await document('invoice', product.id, PROJECT.plain, sale);
  return { id: projectId, code: String(created.project_code ?? created.projectCode), title };
}

async function prepareProduction(api: AdminApi): Promise<string> {
  const suffix = uniqueSuffix();
  const { iso, jalali } = await freeDay('1405/07/01', '1405/09/01');
  const supplier = await createSupplier(api, `تأمین‌کننده تولید آزمون ${suffix}`);
  const item = async (type: 'raw_material' | 'product', code: string) => Number(dataOf(await api.send('post', '/api/items', {
    type, name: `${code} ${suffix}`, code: `${code}-${suffix}`, unit: 'عدد', category: type === 'product' ? 'انگشتر' : 'سنگ',
  })).id);
  const [material, product] = [await item('raw_material', 'RCM'), await item('product', 'RCP')];
  const document = (docType: string, inOut: 'in' | 'out', line: Json, more: Json = {}) => api.send('post', '/api/documents', {
    docType, inOut, status: 'final', date: iso, refNumber: 'auto', items: [line], ...more,
  });
  await document('receipt', 'in', { itemId: material, ...PRODUCTION.material }, { partyId: supplier.id, buyerName: supplier.name });
  await document('remittance', 'out', { itemId: material, quantity: PRODUCTION.material.quantity, unit_price: 0 });
  await document('production_receipt', 'in', { itemId: product, ...PRODUCTION.product });
  const [workshop] = await db<{ id: number }>("SELECT id FROM accounts WHERE code = '6003' AND is_deleted = 0");
  const [cash] = await db<{ id: number }>("SELECT id FROM accounts WHERE code = '1001' AND is_deleted = 0");
  const title = `هزینه کارگاه آزمون ${suffix}`;
  await api.send('post', '/api/accounting/vouchers', {
    date: iso, status: 'draft', description: title, controlReason: title,
    items: [{ accountId: workshop.id, debit: PRODUCTION.workshop, credit: 0 }, { accountId: cash.id, debit: 0, credit: PRODUCTION.workshop }],
  });
  return jalali;
}

async function prepare(api: AdminApi): Promise<Day> {
  const suffix = uniqueSuffix();
  const before = await openBalancesNow(api);
  const { iso, jalali } = await freeDay();
  const customerName = `مشتری گزارش آزمون ${suffix}`;
  const customer = dataOf(await api.send('post', '/api/customers', {
    name: customerName, phone: `0914${String(Date.now()).slice(-7)}`, type: 'customer',
  }));
  const supplier = await createSupplier(api, `تأمین‌کننده گزارش آزمون ${suffix}`);
  const itemName = `انگشتر گزارش ${suffix}`;
  const item = dataOf(await api.send('post', '/api/items', {
    type: 'product', name: itemName, code: `RP-${suffix}`, unit: 'عدد', category: 'انگشتر',
  }));
  const document = async (docType: string, line: Json, more: Json) => Number(dataOf(await api.send('post', '/api/documents', {
    docType, inOut: docType === 'invoice' ? 'out' : 'in', status: 'final', date: jalali, items: [{ itemId: item.id, ...line }], ...more,
  })).docId);
  const buyer = { partyId: customer.id, buyerName: customerName, refNumber: 'auto' };
  await document('receipt', LINES.purchase, { dueDate: iso, partyId: supplier.id, buyerName: supplier.name, refNumber: `RP-REC-${suffix}` });
  const soldId = await document('invoice', LINES.A, { ...buyer, vatPercent: 10, dueDate: iso });
  await document('return', LINES.returned, { ...buyer, vatPercent: 10, returnOfDocumentId: soldId });
  const draftId = await document('invoice', LINES.B, buyer);
  const voidedId = await document('invoice', LINES.C, buyer);

  const [ledger] = await db<{ id: number }>(
    "SELECT a.id FROM accounts a JOIN accounts p ON p.id = a.parent_id WHERE a.code = '1003' AND p.code = '10' AND a.is_deleted = 0");
  const bankTitle = `بانک گزارش آزمون ${suffix}`;
  const bank = dataOf(await api.send('post', '/api/accounting/bank-accounts', {
    title: bankTitle, type: 'bank', bankName: 'بانک آزمون', currency: 'IRR', initialBalance: '0', accountId: ledger.id,
  }));
  const treasury = (type: 'receipt' | 'payment', amount: number, party: Json) => api.send('post', '/api/accounting/treasury', {
    type, amount, method: 'bank_transfer', date: iso, bankAccountId: bank.id, ...party,
  });
  const other = async (code: string) => {
    const [account] = await db<{ id: number }>('SELECT id FROM accounts WHERE code = $1 AND is_deleted = 0', [code]);
    return { partyType: 'other', partyName: 'متفرقه', contraAccountId: account.id };
  };
  const [payer, payee] = [{ partyType: 'customer', partyId: customer.id, partyName: customerName }, { partyType: 'supplier', partyId: supplier.id, partyName: supplier.name }];
  await treasury('receipt', MONEY.fromCustomer, payer);
  await treasury('receipt', MONEY.interest, await other('5202'));
  await treasury('payment', MONEY.toSupplier, payee);
  await treasury('payment', MONEY.rent, await other('7002'));

  const vouchers = await db<{ id: number }>(
    'SELECT id FROM journal_vouchers WHERE date = $1 AND is_deleted = 0 AND source_document_id IS DISTINCT FROM $2', [iso, draftId]);
  await api.send('post', '/api/accounting/vouchers/batch-approve', { ids: vouchers.map(v => v.id) });
  await api.send('delete', `/api/documents/${voidedId}`);
  const [voided] = await db<{ ref: string }>('SELECT ref_number AS ref FROM documents WHERE id = $1', [voidedId]);
  const [{ today }] = await db<{ today: string }>("SELECT to_char(now() AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD') AS today");
  await api.send('post', '/api/accounting/cheques', {
    type: 'received', chequeNumber: `RP-${suffix}`, bankName: 'بانک آزمون', issueDate: today, dueDate: shiftDay(today, 30), amount: MONEY.chequeToday, currency: 'IRR', ...payer,
  });
  return { iso, jalali, customer: customerName, supplier: supplier.name, bank: bankTitle, voided: voided.ref, item: itemName, before };
}

/** The number in a text of the page: Persian digits, separators and a unit are left aside. The trial balance writes zero as «-»; «—» is a missing value and never a number */
function numberIn(text: string): number {
  const plain = toEnglishDigits(text).replace(/[٬,\s\u200e\u200f]/g, '').replace('٫', '.').replace('−', '-');
  if (plain === '-') return 0;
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

/** The line that compares a management report with the ledger */
const ledgerLine = (page: Page) => page.getByText('هم‌خوانی با دفتر کل', { exact: true }).locator('xpath=..');

async function pickDay(input: Locator, jalali: string): Promise<void> {
  // the calendar of an empty field opens on today and writes it, so the field is opened before the day is typed
  await input.click();
  await expect(input).not.toHaveValue('');
  await input.fill(toPersianDigits(jalali));
  await input.press('Enter');
  await expect(input).toHaveValue(toPersianDigits(jalali));
}

/** The day in both date fields of a management report */
async function setRange(page: Page, jalali = day.jalali): Promise<void> {
  const dates = page.getByText('از:', { exact: true }).locator('xpath=..').locator('input');
  // the start first: an end before the start would be refused
  await pickDay(dates.nth(0), jalali);
  await pickDay(dates.nth(1), jalali);
}

/** The value of a card of the ratios page, whose label may stand beside a badge */
const ratio = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]').locator('.font-mono');

async function openStatement(page: Page, subTab: string): Promise<void> {
  await signIn(page);
  await page.goto(`/accounting/reports?subTab=${subTab}`);
}

test.beforeAll(async () => {
  kit = await adminApi();
  project = await prepareProject(kit);
  // before the day, whose dashboards start from what is owed then
  productionDay = await prepareProduction(kit);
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
  await expectNumber(afterTitle(page, 'فروش خالص (پس از تخفیف)'), SALES.net, 'net sales');
  await expectNumber(afterTitle(page, 'برگشت از فروش'), SALES.returns, 'returns');
  await expectNumber(afterTitle(page, 'فروش خالص پس از برگشت'), SALES.afterReturns, 'net sales after returns');
  await expectNumber(afterTitle(page, 'سود ناخالص'), SALES.grossProfit, 'gross profit');
  const line = ledgerLine(page);
  await expectNumber(line.getByText(/^دفتر کل:/), SALES.ledger, 'sales in the ledger');
  await expectNumber(line.getByText(/^تفاوت:/), -SALES.voided, 'difference with the ledger');
  const voided = page.getByTestId('ledger-check-voided').locator('tbody tr');
  await expect(voided).toHaveCount(1);
  await expect(voided.locator('td').first()).toHaveText(`فاکتور فروش ${toPersianDigits(day.voided)}`);
  await expectCells(voided, 1, [SALES.voided], 'voided invoice in the ledger');
});

test('the purchase report shows the purchase of the day and equals the ledger', async ({ page }) => {
  await signIn(page);
  await page.goto('/management-reports/purchases');
  await setRange(page);
  await expectNumber(afterTitle(page, 'خرید خالص'), PURCHASES, 'net purchases');
  await expectNumber(ledgerLine(page).getByText(/^دفتر کل:/), PURCHASES, 'purchases in the ledger');
  await expectNumber(ledgerLine(page).getByText(/^تفاوت:/), 0, 'difference with the ledger');
});

test('the stock value list shows the stock left at the end of the day at its cost', async ({ page }) => {
  await signIn(page);
  await page.goto('/management-reports/inventory-value');
  await pickDay(page.getByText('موجودی پایان روز:', { exact: true }).locator('xpath=..').locator('input'), day.jalali);
  // quantity, unit cost and value
  await expectCells(page.getByRole('table', { name: 'ارزش انبار به تفکیک کالا' }).locator('tbody tr', { hasText: day.item }), 1, [STOCK.quantity, COST, STOCK.value], 'the item');
  // the ledger of that day still holds the voided invoice's piece
  const voided = page.getByTestId('ledger-check-voided').locator('tbody tr', { hasText: toPersianDigits(day.voided) });
  await expectCells(voided, 1, [-COST], 'voided invoice in the stock accounts');
});

test('the project profit list and the card of the project show its cost, sales and profit', async ({ page }) => {
  const { withoutWages, withWages, wages, linked, estimated, sales } = PROFIT;
  await signIn(page);
  await page.goto('/management-reports/project-profit');
  await page.getByRole('searchbox', { name: 'جست‌وجوی پروژه' }).fill(project.title);
  const list = page.getByRole('table', { name: 'سود به تفکیک پروژه' }).locator('tbody > tr');
  await expect(list).toHaveCount(1);
  await expectCells(list, 2, [withoutWages.cost, wages, sales, withoutWages.profit, withWages.profit], 'the row of the project');
  await list.getByRole('link', { name: project.title }).click();
  // the card on the page of the project
  const row = (table: string, label: string) => page.getByRole('table', { name: table }).locator('tbody tr', { hasText: label });
  await expectCells(row('هزینهٔ پروژه', '، بی دستمزد'), 1, [withoutWages.cost, withoutWages.one], 'cost without piecework');
  await expectCells(row('هزینهٔ پروژه', '، با دستمزد'), 1, [withWages.cost, withWages.one], 'cost with piecework');
  await expectCells(row('فروش پروژه', 'فاکتورهای همین پروژه'), 1, [linked], 'sales of the project');
  await expectCells(row('فروش پروژه', 'فروش از انبار (برآورد)'), 1, [estimated], 'estimated sales');
  await expectCells(row('سود پروژه', 'منهای بهای کالای فروخته‌شده'), 1, [withoutWages.sold, withWages.sold], 'cost of the sold pieces');
  await expectCells(row('سود پروژه', 'سود یا زیان'), 1, [withoutWages.profit, withWages.profit], 'profit');
  await expectCells(row('سود پروژه', 'مانده در انبار'), 1, [withoutWages.inStock, withWages.inStock], 'pieces left');
});

test('the production cost report counts the drafts of the day once asked, and shows what no product carries', async ({ page }) => {
  const { materials, workshop, spent, products, inProjects, gap, percent } = PRODUCTION_COST;
  await signIn(page);
  await page.goto('/management-reports/production-cost');
  await setRange(page, productionDay);
  const notice = page.getByTestId('uncounted-drafts');
  await expect(notice).toContainText('۳ سند پیش‌نویس');
  await expect(page.getByText(/نه هزینهٔ تولیدی ثبت شده/)).toBeVisible();
  await page.getByLabel('با پیش‌نویس‌ها').check();
  const table = page.getByRole('table', { name: 'هزینهٔ تولید ماه به ماه' });
  const row = table.locator('tbody tr');
  await expect(row).toHaveCount(1);
  // an amount of zero is a dash here
  const cells = async () => (await row.locator('td').allInnerTexts()).slice(1).map(text => (text.trim() === '—' ? 0 : numberIn(text)));
  await expect.poll(cells, { message: 'the month' }).toEqual([materials, 0, 0, 0, workshop, spent, products, inProjects, gap, percent]);
  await expect(page.getByTestId('production-cost-verdict')).toContainText('در بهای هیچ محصولی نیامده است');
  await expect(notice).toContainText('پیش‌نمایش');
});

test('the VAT report shows the VAT of the documents and of the ledger', async ({ page }) => {
  await signIn(page);
  await page.goto('/management-reports/vat');
  await setRange(page);
  await expectNumber(afterTitle(page, 'مالیات فاکتورهای فروش'), VAT.sales, 'VAT of the invoices');
  await expectNumber(afterTitle(page, 'مالیات برگشت از فروش (کاهنده)'), VAT.returns, 'VAT of the return');
  await expectNumber(afterTitle(page, 'خالص مالیات فروش دوره'), VAT.net, 'net VAT');
  const figures = page.getByTestId('vat-ledger-figures');
  await expectCells(figures.locator('tr', { hasText: 'بستانکار دوره' }), 1, [VAT.sales], 'VAT credited in the ledger');
  await expectCells(figures.locator('tr', { hasText: 'بدهکار دوره' }), 1, [VAT.returns], 'VAT debited in the ledger');
});

test('the aging report shows what the customer owes and what is owed to the supplier on that day', async ({ page }) => {
  await signIn(page);
  await page.goto('/management-reports/aging');
  const reportDay = page.getByText('تاریخ گزارش:', { exact: true }).locator('xpath=..').locator('input');
  const customer = page.locator('tbody tr', { hasText: day.customer });
  const supplier = page.locator('tbody tr', { hasText: day.supplier });
  await pickDay(reportDay, day.jalali);
  // balance, five ages, past due, advance, drafts; the voided invoice was still owed on that day
  await expectCells(customer, 1, [OWED.customer, OWED.customer, 0, 0, 0, 0, 0, 0, OWED.draft], 'the customer');
  await page.getByRole('button', { name: TEXT.payables, exact: true }).click();
  await expectCells(supplier, 1, [OWED.supplier, OWED.supplier, 0, 0, 0, 0, 0, 0, 0], 'the supplier');
  // the due day itself is in time, the day after it is not
  await pickDay(reportDay, isoToJalaliDate(shiftDay(day.iso, 1)));
  await expectCells(supplier, 1, [OWED.supplier, OWED.supplier, 0, 0, 0, 0, OWED.supplier, 0, 0], 'the supplier a day later');
  await page.getByRole('button', { name: TEXT.receivables, exact: true }).click();
  await expectCells(customer, 1, [OWED.customer, OWED.customer, 0, 0, 0, 0, OWED.customerPastDue, 0, OWED.draft], 'the customer a day later');
});

test('both dashboards show what customers owe and what is owed to suppliers as one number', async ({ page }) => {
  await signIn(page);
  const { before } = day;
  const main = page.getByLabel('عددهای مهم');
  await expectNumber(main.getByText(TEXT.receivables, { exact: true }).locator('xpath=following-sibling::*[1]'), before.receivables + OPEN.receivables, 'receivables on the main dashboard');
  const cheques = main.getByText(/چک‌های وصول‌نشده:/).last();
  await expect(cheques).toBeVisible();
  expect(numberIn((await cheques.innerText()).split('وصول‌نشده:')[1]), 'cheques on the main dashboard').toBe(before.cheques + OPEN.cheque);
  await expectNumber(main.getByText(/در انتظار تأیید/).last(), before.waiting + OPEN.waiting, 'waiting for approval on the main dashboard');

  await page.goto('/accounting/dashboard');
  const card = (title: string) => page.getByText(title, { exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded-2xl")][1]');
  await expectNumber(card(TEXT.receivables).locator('.text-xl'), before.receivables + OPEN.receivables, 'receivables on the accounting dashboard');
  await expectNumber(card(TEXT.payables).locator('.text-xl'), before.payables + OPEN.payables, 'payables on the accounting dashboard');
  // the card leads to the report where the same number stands by party
  await card(TEXT.payables).click();
  await expectNumber(page.getByText(`${TEXT.payables}، با چک‌ها`, { exact: true }).locator('xpath=following-sibling::*[1]'), before.payables + OPEN.payables, 'payables on the aging report');
  await expect(page.locator('tbody tr', { hasText: day.supplier })).toBeVisible();
});

test('the cash flow report shows the money in and out of the bank account', async ({ page }) => {
  await signIn(page);
  await page.goto('/accounting/treasury');
  await page.getByRole('button', { name: TEXT.treasuryMenu }).click();
  await page.getByRole('button', { name: TEXT.cashFlowButton }).click();
  const dialog = page.getByRole('dialog');
  await pickDay(dialog.locator('input').nth(0), day.jalali);
  await pickDay(dialog.locator('input').nth(1), day.jalali);
  await dialog.getByRole('button', { name: TEXT.apply.cashFlow }).click();
  await expectCells(dialog.locator('tbody tr', { hasText: day.bank }), 1, [0, CASH.in, CASH.out, CASH.net], 'the bank account');
  await expectNumber(afterTitle(page, 'ورودی نقدینگی'), CASH.in, 'money in');
  await expectNumber(afterTitle(page, 'خروجی نقدینگی'), CASH.out, 'money out');
  await expectNumber(afterTitle(page, 'جریان خالص نقد'), CASH.net, 'net cash flow');
});

test('the trial balance shows the turnover of the approved vouchers of the day', async ({ page }) => {
  await openStatement(page, 'trial_balance');
  await pickDay(page.getByPlaceholder('از تاریخ...'), day.jalali);
  await pickDay(page.getByPlaceholder('تا تاریخ...'), day.jalali);
  await page.getByRole('button', { name: TEXT.subsidiaryLevel }).click();
  for (const [code, debit, credit] of TURNOVER) {
    const row = page.locator('tbody tr', { has: page.getByRole('cell', { name: toPersianDigits(code), exact: true }) });
    await expectCells(row, 4, [debit, credit], `account ${code}`);
  }
});

test('the income statement shows each profit of the approved vouchers and the draft it leaves out', async ({ page }) => {
  await openStatement(page, 'income_statement');
  const dates = page.getByText('از:', { exact: true }).locator('xpath=..').locator('input');
  await pickDay(dates.nth(0), day.jalali);
  await pickDay(dates.nth(1), day.jalali);
  await dates.first().locator('xpath=ancestor::div[contains(@class,"no-print")][1]').getByRole('button', { name: TEXT.apply.income, exact: true }).click();
  await expectNumber(afterTitle(page, 'درآمد فروش و خدمات (الف)'), INCOME.sales, 'sales');
  await expectNumber(afterTitle(page, 'بهای تمام شده کالای فروش رفته (ب)'), INCOME.costOfSales, 'cost of sales');
  await expectNumber(afterTitle(page, 'سود ناخالص (الف - ب)'), INCOME.gross, 'gross profit');
  await expectNumber(afterTitle(page, 'هزینه‌های عمومی، اداری و تشکیلاتی (ج)'), INCOME.expenses, 'expenses');
  await expectNumber(afterTitle(page, 'سود عملیاتی (سود ناخالص - ج)'), INCOME.operating, 'operating profit');
  await expectNumber(afterTitle(page, 'سایر درآمدها و هزینه‌ها (د)'), INCOME.other, 'other income');
  await expectNumber(afterTitle(page, 'سود خالص (سود عملیاتی + د)'), INCOME.net, 'net profit');
  await expectNumber(afterTitle(page, 'سود (زیان) خالص دوره مالی:'), INCOME.net, 'net profit on top');
  const notice = page.getByTestId('uncounted-drafts');
  await expect(notice).toContainText('۱ سند پیش‌نویس');
  await expectNumber(notice.locator('strong').nth(1), DRAFT_VOUCHER, 'amount of the draft voucher');
});

test('the balance sheet grows by what the day added', async ({ page }) => {
  await openStatement(page, 'balance_sheet');
  const titles = { assets: 'دارایی‌ها', liabilities: 'بدهی‌های جاری', profit: 'سود (زیان) دوره', both: 'بدهی‌ها و حقوق صاحبان سهام' };
  type Figures = Record<keyof typeof titles, number>;
  const shown = async () => Object.fromEntries(await Promise.all(Object.entries(titles)
    .map(async ([key, title]) => [key, numberIn(await afterTitle(page, title).innerText())]))) as Figures;
  const asOf = page.getByText('تا تاریخ:', { exact: true }).locator('xpath=..').locator('input');
  // the page keeps the statement on screen until the next one comes, so the day before is read once it equals its answer
  const eve = shiftDay(day.iso, -1);
  const answer = page.waitForResponse(res => res.url().includes('/reports/balance-sheet') && res.url().includes(eve));
  await pickDay(asOf, isoToJalaliDate(eve));
  await page.getByRole('button', { name: TEXT.apply.balance }).click();
  const sent = JSON.stringify(await (await answer).json());
  await expect.poll(async () => { const now = await shown(); return sent.includes(`"totalAssets":${now.assets},`); }, { message: 'the day before' }).toBe(true);
  const before = await shown();
  await pickDay(asOf, day.jalali);
  await page.getByRole('button', { name: TEXT.apply.balance }).click();
  await expect.poll(async () => {
    const now = await shown();
    return { assets: now.assets - before.assets, liabilities: now.liabilities - before.liabilities, profit: now.profit - before.profit, both: now.both - before.both };
  }, { message: 'what the day added' }).toEqual({ ...BALANCE, both: BALANCE.assets });
});

test('the ratios come from the same amounts', async ({ page }) => {
  await openStatement(page, 'ratios');
  await pickDay(page.getByText('تا تاریخ:', { exact: true }).locator('xpath=..').locator('input'), day.jalali);
  await expectNumber(ratio(page, 'نسبت جاری'), RATIOS.current, 'current ratio');
  await expectNumber(ratio(page, 'نسبت آنی (سریع)'), RATIOS.quick, 'quick ratio');
  await expectNumber(ratio(page, 'نسبت نقدی'), RATIOS.cash, 'cash ratio');
  await expectNumber(ratio(page, 'حاشیه سود ناخالص'), RATIOS.grossMargin, 'gross margin');
  await expectNumber(ratio(page, 'حاشیه سود عملیاتی'), RATIOS.operatingMargin, 'operating margin');
  await expectNumber(ratio(page, 'حاشیه سود خالص'), RATIOS.netMargin, 'net margin');
});
