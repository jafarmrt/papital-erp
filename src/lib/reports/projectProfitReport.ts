import { formatPersianCode, formatPersianNumber } from '../../utils/persianNumber.js';
import { fin, FinancialMath, type FinancialDecimal } from '../financialDecimal.js';
import { projectStatusLabel } from '../projects/projectStatus.js';
import { reportDayFileName, type ReportCell, type ReportSheet } from './reportExport.js';

/**
 * v12: the contract of «سود پروژه‌ها», shared by the server (`GET /reports/project-profit` and
 * `GET /reports/project-profit/:id`), its tab of «گزارش‌های مدیریتی» and the card of a project's page.
 *
 * - Cost: the materials and waste issued to the project at their Kardex cost, the vouchers that name it on an expense account,
 *   and the piecework logged with it. Fixed salaries, eidi and insurance are in no project's cost, and the piecework is a
 *   total without names.
 * - Sales: the invoices that name the project, whole, and an estimate for goods it made for stock: the oldest stock is taken
 *   as sold first. Net of discounts, returns and VAT, foreign invoices at their own rate.
 * - Every unit the project delivered carries the same share of its cost, so a profit is only worked out for a finished project
 *   that delivered and sold something; before that the figures are «تا امروز».
 */

export const PROJECT_PROFIT_TITLE = 'سود پروژه‌ها';

export const PROJECT_PROFIT_SORTS = ['newest', 'profit', 'cost'] as const;
export type ProjectProfitSort = typeof PROJECT_PROFIT_SORTS[number];
export const PROJECT_PROFIT_SORT_LABELS: Record<ProjectProfitSort, string> = {
  newest: 'تازه‌ترین پروژه',
  profit: 'بیشترین سود',
  cost: 'بیشترین هزینه',
};

export const PROJECT_PROFIT_STATES = ['finished', 'open'] as const;
export type ProjectProfitState = typeof PROJECT_PROFIT_STATES[number];
export const PROJECT_PROFIT_STATE_LABELS: Record<ProjectProfitState, string> = {
  finished: 'تمام‌شده',
  open: 'ناتمام',
};

export const PROJECT_PROFIT_DEFAULT_LIMIT = 50;
export const PROJECT_PROFIT_MAX_LIMIT = 200;
export const PROJECT_PROFIT_SEARCH_MAX = 100;

export interface ProjectProfitParams {
  search: string;
  state: ProjectProfitState | null;
  sort: ProjectProfitSort;
  page: number;
  limit: number;
}

/** one amount without and with the piecework, in rials */
export interface WagePair {
  withoutWages: string;
  withWages: string;
}

export interface ProjectProfitCost extends WagePair {
  materials: string;
  waste: string;
  /** vouchers that name the project on an expense or cost-of-sales account */
  expenses: string;
  /** put on the project's work in progress by a manual voucher, less what one moved from it to another project */
  workInProgress: string;
  wages: string;
}

export interface ProjectProfitSales {
  /** the invoices that name the project, less their returns */
  linked: string;
  /** of `linked`, goods the project did not deliver itself */
  otherGoods: string;
  estimated: string;
  total: string;
}

export interface ProjectProfitProduct {
  itemId: number;
  code: string;
  name: string;
  unit: string | null;
  planned: string;
  /** brought into stock, less what went back to the project for rework */
  delivered: string;
  /** brought into stock and gone back to the project since, so not in `delivered` */
  sentBack: string;
  soldLinked: string;
  soldEstimated: string;
  wasted: string;
  /** of `wasted`, goods on a waste document without a project, the oldest stock taken first */
  wastedEstimated: string;
  /** left the stock without a sale of this project and not as waste */
  otherOut: string;
  inStock: string;
  sales: string;
  /** none until the project is finished, as its cost is not whole */
  unitCost: WagePair | null;
  profit: WagePair | null;
}

/** why there is no profit */
export type ProjectProfitGap = 'unfinished' | 'nothing_delivered' | 'nothing_sold';
export const PROJECT_PROFIT_GAP_LABELS: Record<ProjectProfitGap, string> = {
  unfinished: 'پروژه ناتمام است',
  nothing_delivered: 'محصول آماده‌ای ندارد',
  nothing_sold: 'هنوز فروشی ندارد',
};
export const PROJECT_PROFIT_GAP_NOTES: Record<ProjectProfitGap, string> = {
  unfinished: 'پروژه هنوز تمام نشده است، پس هزینه و فروش «تا امروز» است و سود حساب نمی‌شود.',
  nothing_delivered: 'محصول آماده‌ای از این پروژه در حساب انبار نیست، پس بهای هر واحد و سود حساب نمی‌شود.',
  nothing_sold: 'از محصول این پروژه هنوز چیزی فروخته نشده است، پس سودی حساب نمی‌شود.',
};

export interface ProjectProfitNotes {
  /** rows of materials and waste issued to the project */
  issues: number;
  /** of those, the ones without a cost */
  issuesWithoutCost: number;
  wageLogs: number;
  /** foreign invoices without a rate that name the project or took its goods, left out of its sales */
  unratedInvoices: string[];
  /** taken off the project's work in progress by manual vouchers without an expense of the project; the cost is not less by it */
  withdrawnByHand: string;
  /** cleared by manual vouchers of the difference between the typed and the real cost of the project's receipts; no cost */
  clearedDifference: string;
  /** purchase prices corrected after some receipts leave the shares of its products at different prices; the cost of the project itself is right */
  correctedUnevenly: boolean;
}

export interface ProjectProfitRow {
  projectId: number;
  projectCode: string;
  title: string;
  customerName: string;
  status: string;
  finished: boolean;
  cost: ProjectProfitCost;
  sales: ProjectProfitSales;
  /** the cost of what was sold; none until the project is finished and has delivered, like the three after it */
  soldCost: WagePair | null;
  /** the cost of finished goods that went to waste, a loss of the project */
  wastedCost: WagePair | null;
  /** the cost of what left the stock in another way; it stands outside the profit and is named beside it */
  otherOutCost: WagePair | null;
  /** the cost of what still stands in stock */
  inStockCost: WagePair | null;
  profit: WagePair | null;
  gap: ProjectProfitGap | null;
  products: ProjectProfitProduct[];
  notes: ProjectProfitNotes;
}

export interface ProjectProfitReport {
  rows: ProjectProfitRow[];
  total: number;
  page: number;
  limit: number;
  totals: {
    projects: number;
    /** projects with a profit, which the profit below is the sum of */
    withProfit: number;
    cost: WagePair;
    wages: string;
    sales: string;
    estimatedSales: string;
    profit: WagePair;
  };
}

export function defaultProjectProfitParams(): ProjectProfitParams {
  return { search: '', state: null, sort: 'newest', page: 1, limit: PROJECT_PROFIT_DEFAULT_LIMIT };
}

/** the query of the report's address; an empty filter is not sent */
export function projectProfitSearch(params: Partial<ProjectProfitParams> & { export?: boolean }): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const text = typeof value === 'string' ? value.trim() : value;
    if (text === undefined || text === null || text === '' || text === false) continue;
    query.set(key, String(text));
  }
  return query.toString();
}

export const isZeroAmount = (value: string): boolean => Number(value) === 0;

const inRials = (value: string): string => `${formatPersianNumber(value, 0)} ریال`;

/** what a reader must know before trusting the figures of a project; the screen writes the amount in its own unit */
export function projectProfitWarnings(row: Pick<ProjectProfitRow, 'notes' | 'finished' | 'products' | 'gap' | 'cost'>, amountText: (value: string) => string = inRials): string[] {
  const { notes } = row;
  const list: string[] = [];
  const named = (rest: (product: ProjectProfitProduct) => FinancialDecimal) => row.products.filter(p => rest(p).isPositive())
    .map(p => `${formatPersianNumber(rest(p).toString(), 4)} ${p.unit ?? ''} «${p.name}»`.replace(/\s+/g, ' '));
  // goods that came in and went back to the project: handed to the customer this way, they are no sale
  const back = named(p => { const short = fin(p.planned).subtract(p.delivered); return short.lessThan(p.sentBack) ? short : fin(p.sentBack); });
  if (back.length > 0) {
    list.push(`${back.join('، ')} پس از ورود به انبار با سندی به نام همین پروژه بیرون رفته و برگشت به کارگاه حساب شده است، نه فروش. اگر به مشتری تحویل شده، به جای آن سند فاکتور فروش ثبت کنید.`);
  }
  // a project counts as finished by its status too, so the units it still owes the stock are named
  const names = row.finished && row.gap !== 'nothing_delivered' ? named(p => fin(p.planned).subtract(p.delivered).subtract(p.sentBack)) : [];
  if (names.length > 0) {
    list.push(`از برنامهٔ پروژه ${names.join('، ')} وارد انبار نشده و هزینه بر واحدهای واردشده تقسیم شده است. اگر بقیه هم وارد شود، بهای هر واحد و سود عوض می‌شود.`);
  }
  const cameIn = row.products.some(product => fin(product.delivered).add(product.sentBack).isPositive());
  if (row.finished && cameIn && notes.issues === 0 && isZeroAmount(row.cost.workInProgress)) list.push('هیچ ماده‌ای از انبار به نام این پروژه بیرون نرفته است، پس هزینهٔ پروژه کمتر از واقع دیده می‌شود.');
  if (notes.issuesWithoutCost > 0) list.push(`${formatPersianNumber(notes.issuesWithoutCost)} ردیف از مواد این پروژه بهایی ندارد و با مبلغ صفر شمرده شده است.`);
  if (notes.unratedInvoices.length > 0) {
    list.push(`فاکتور ارزی بی نرخ تبدیل در فروش این پروژه نیست: ${notes.unratedInvoices.map(formatPersianCode).join('، ')}.`);
  }
  if (!isZeroAmount(notes.withdrawnByHand)) {
    list.push(`با سند دستی ${amountText(notes.withdrawnByHand)} از «کالای در جریان ساخت» این پروژه برداشته شده است. این مبلغ از هزینهٔ پروژه کم نشده است.`);
  }
  if (!isZeroAmount(notes.clearedDifference)) {
    list.push(`با سند دستی ${amountText(notes.clearedDifference)} از «اختلاف بهای تولید» این پروژه بسته شده است. این مبلغ هزینهٔ پروژه حساب نشده است.`);
  }
  if (notes.correctedUnevenly) {
    list.push('بهای خرید مواد این پروژه (قیمت آن‌ها یا هزینه‌ای مثل کرایه) پس از ورود همه یا بخشی از محصول‌ها به انبار عوض شده است. هزینهٔ کل پروژه با بهای تازه است، ولی به نسبت بهای ثبت‌شدهٔ هر ورود میان محصول‌ها تقسیم می‌شود، پس بهای هر واحد و سود شاید دقیق نباشد.');
  }
  return list;
}

/** what the figures leave out or estimate, under every project */
export function projectProfitExplanations(row: Pick<ProjectProfitRow, 'sales' | 'products' | 'profit'>): string[] {
  return [
    'کارمزد فقط همان است که با نام این پروژه ثبت شده است؛ حقوق ثابت، عیدی و بیمه در هزینهٔ پروژه نیست.',
    'مبلغ فروش پس از کسر تخفیف و برگشت است و مالیات و هزینهٔ ارسال در آن نیست.',
    ...(isZeroAmount(row.sales.estimated) ? [] : [
      'فروش از انبار برآورد است: فاکتوری که نام پروژه ندارد، به پای کالایی نوشته می‌شود که زودتر وارد انبار شده است. با پر کردن خانهٔ «پروژه» در فاکتور، این عدد دقیق می‌شود.',
    ]),
    ...(row.products.every(product => isZeroAmount(product.wastedEstimated)) ? [] : [
      `ضایعاتی که سند آن نام پروژه ندارد برآورد است: کالایی ضایع‌شده به حساب می‌آید که زودتر وارد انبار شده است.${row.profit ? ' بهای آن از سود کم شده است.' : ''}`,
    ]),
    ...(row.products.every(product => isZeroAmount(product.otherOut)) ? [] : [
      `«خروج دیگر» کالایی است که نه با فروش این پروژه و نه با سند ضایعات از انبار بیرون رفته است، مثل حواله یا کسری انبارگردانی.${row.profit ? ' بهای آن از سود کم نشده است.' : ''}`,
    ]),
  ];
}

export interface ProjectCostLine {
  label: string;
  amount: string;
  /** for one unit, when the project made a single product and its cost is whole */
  perUnit: string | null;
  strong?: true;
}

/** the product and quantity a cost of one unit stands for: a finished project that delivered one product alone */
export function projectSingleProduct(row: Pick<ProjectProfitRow, 'products'>): ProjectProfitProduct | null {
  const made = row.products.filter(product => fin(product.delivered).isPositive());
  return made.length === 1 && made[0].unitCost ? made[0] : null;
}

/** the lines of the cost, down to the two totals; a kind of cost the project does not have is left out */
export function projectCostLines(row: Pick<ProjectProfitRow, 'cost' | 'products' | 'finished'>): ProjectCostLine[] {
  const { cost } = row;
  const single = projectSingleProduct(row);
  const line = (label: string, amount: string, strong?: true): ProjectCostLine => ({
    label, amount, perUnit: single && fin(amount).divide(single.delivered, 4).toString(), ...(strong ? { strong } : {}),
  });
  const total = single
    ? `بهای ${formatPersianNumber(single.delivered, 4)} ${single.unit ?? 'واحد'}`
    : row.finished ? 'هزینهٔ پروژه' : 'هزینه تا امروز';
  return [
    line('مواد مصرف‌شده', cost.materials),
    ...(isZeroAmount(cost.waste) ? [] : [line('ضایعات مواد', cost.waste)]),
    line('هزینه‌های ثبت‌شده با نام پروژه', cost.expenses),
    ...(isZeroAmount(cost.workInProgress) ? [] : [
      line(fin(cost.workInProgress).isNegative() ? 'منتقل‌شده به پروژهٔ دیگر با سند دستی' : 'ثبت دستی روی «کالای در جریان ساخت»', cost.workInProgress),
    ]),
    line(`${total}، بی دستمزد`, cost.withoutWages, true),
    line('دستمزد (کارمزد ثبت‌شده)', cost.wages),
    line(`${total}، با دستمزد`, cost.withWages, true),
  ];
}

/** the choices of the list, for the print and the Excel file; the file is in rials and says so, the print names the unit in its columns */
export function projectProfitMeta(params: Pick<ProjectProfitParams, 'search' | 'state'>): Array<[string, string]> {
  return [
    ['پروژه‌ها', params.state ? PROJECT_PROFIT_STATE_LABELS[params.state] : 'همه'],
    ...(params.search.trim() ? [['جست‌وجو', params.search.trim()] as [string, string]] : []),
  ];
}

const amount = (value: string | null | undefined): ReportCell => (value === null || value === undefined ? '' : Number(value));

/** the amounts of a project in the file, in the order that adds up: the cost, the sales, and the profit with what it is made of */
const PROJECT_AMOUNTS: Array<[column: string, valueOf: (row: ProjectProfitRow) => string | null | undefined]> = [
  ['مواد', row => row.cost.materials],
  ['ضایعات مواد', row => row.cost.waste],
  ['هزینه‌های ثبت‌شده', row => row.cost.expenses],
  ['ثبت دستی در جریان ساخت', row => row.cost.workInProgress],
  ['هزینه بی دستمزد', row => row.cost.withoutWages],
  ['کارمزد', row => row.cost.wages],
  ['هزینه با دستمزد', row => row.cost.withWages],
  ['فروش فاکتورهای پروژه', row => row.sales.linked],
  ['از آن: کالای دیگر', row => row.sales.otherGoods],
  ['فروش از انبار (برآورد)', row => row.sales.estimated],
  ['جمع فروش', row => row.sales.total],
  ['بهای فروخته‌شده بی دستمزد', row => row.soldCost?.withoutWages],
  ['بهای محصول ضایع‌شده بی دستمزد', row => row.wastedCost?.withoutWages],
  ['سود بی دستمزد', row => row.profit?.withoutWages],
  ['بهای فروخته‌شده با دستمزد', row => row.soldCost?.withWages],
  ['بهای محصول ضایع‌شده با دستمزد', row => row.wastedCost?.withWages],
  ['سود با دستمزد', row => row.profit?.withWages],
  ['بهای خروج دیگر بی دستمزد', row => row.otherOutCost?.withoutWages],
  ['بهای خروج دیگر با دستمزد', row => row.otherOutCost?.withWages],
  ['بهای مانده در انبار بی دستمزد', row => row.inStockCost?.withoutWages],
  ['بهای مانده در انبار با دستمزد', row => row.inStockCost?.withWages],
];

/** the sheet of the projects, one row each, in rials; `report` holds every row, so the last line is the sum of the column */
export function projectProfitSheet(report: ProjectProfitReport, params: Pick<ProjectProfitParams, 'search' | 'state'>): ReportSheet {
  return {
    name: PROJECT_PROFIT_TITLE,
    title: PROJECT_PROFIT_TITLE,
    meta: [...projectProfitMeta(params), ['مبلغ‌ها', 'ریال']],
    columns: ['کد پروژه', 'پروژه', 'مشتری', 'وضعیت', ...PROJECT_AMOUNTS.map(([column]) => column), 'توضیح'],
    rows: report.rows.map((row): ReportCell[] => [
      row.projectCode, row.title, row.customerName, projectStatusLabel(row.status), ...PROJECT_AMOUNTS.map(([, valueOf]) => amount(valueOf(row))),
      [...(row.gap ? [`${PROJECT_PROFIT_GAP_LABELS[row.gap]}.`] : []), ...projectProfitWarnings(row)].join(' '),
    ]),
    totals: ['جمع', '', '', '', ...PROJECT_AMOUNTS.map(([, valueOf]) => amount(FinancialMath.sum(report.rows.map(row => fin(valueOf(row) ?? '0'))).toString())), ''],
  };
}

/** the sheet of the products of each project, with what one unit cost and where the units went */
export function projectProfitProductSheet(report: ProjectProfitReport, params: Pick<ProjectProfitParams, 'search' | 'state'>): ReportSheet {
  return {
    name: 'محصول‌ها',
    title: 'محصول‌های هر پروژه',
    meta: [...projectProfitMeta(params), ['مبلغ‌ها', 'ریال']],
    columns: [
      'کد پروژه', 'پروژه', 'کد کالا', 'کالا', 'واحد', 'برنامه', 'واردشده به انبار، پس از کسر برگشت به کارگاه', 'برگشت به کارگاه', 'فروش با فاکتور پروژه', 'فروش از انبار (برآورد)', 'ضایعات', 'از آن: برآورد', 'خروج دیگر', 'مانده در انبار',
      'بهای هر واحد بی دستمزد', 'بهای هر واحد با دستمزد', 'مبلغ فروش', 'سود بی دستمزد', 'سود با دستمزد',
    ],
    rows: report.rows.flatMap(row => row.products.map((product): ReportCell[] => [
      row.projectCode, row.title, product.code, product.name, product.unit ?? '',
      ...[product.planned, product.delivered, product.sentBack, product.soldLinked, product.soldEstimated, product.wasted, product.wastedEstimated, product.otherOut, product.inStock].map(amount),
      amount(product.unitCost?.withoutWages), amount(product.unitCost?.withWages), amount(product.sales),
      amount(product.profit?.withoutWages), amount(product.profit?.withWages),
    ])),
  };
}

/** «سود-پروژه‌ها-۱۴۰۵-۱۰-۰۲.xlsx» */
export function projectProfitFileName(todayIso: string): string {
  return reportDayFileName(PROJECT_PROFIT_TITLE, todayIso);
}
