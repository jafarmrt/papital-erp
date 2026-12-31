import { toEnglishDigits } from '../../utils/persianNumber.js';
import type { TreasuryImportRow } from './treasuryHistoryImport.js';
import { purchaseRefKeys } from '../treasury/purchaseRef.js';

/**
 * v11 history import, tool 1: reading the two Excel sheets of past money and turning each row, through the names the user
 * mapped once, into a row the server takes. Pure functions shared by the import window and its tests.
 *
 * Sheet «دریافت و پرداخت»: تاریخ · نوع (دریافت / پرداخت) · حساب نقد و بانک · طرف حساب · مبلغ · شماره مرجع-فاکتور ·
 * مرکز هزینه · شرح سند. Sheet «هزینه‌ها»: تاریخ · شماره مرجع-فاکتور · نوع هزینه · مرکز هزینه · طرف حساب (the seller) ·
 * مبلغ · حساب نقد و بانک (the account that paid) · شرح سند. Either may add «کد حساب مقابل» (an account code for that row).
 * Columns are found by their header, so their order and the extra columns (سال، ماه، روز، تاریخ میلادی) do not matter.
 */

export type TreasurySheetShape = 'moves' | 'expenses';

export interface ParsedTreasuryRow {
  sheet: string;
  rowNo: number;
  shape: TreasurySheetShape;
  date: string;
  /** moves: «دریافت» or «پرداخت»; expenses: the expense type */
  typeText: string;
  bankName: string;
  partyName: string;
  amount: string;
  invoiceRef: string;
  costCenter: string;
  description: string;
  contraCode: string;
  /** v12 colleague sales part B2: the optional «نرخ تسعیر» column (rials per unit of a foreign account, or per euro of a partner's rial row) */
  rate: string;
}

const HEADERS = {
  date: 'تاریخ',
  type: 'نوع',
  expenseType: 'نوع هزینه',
  bank: 'حساب نقد و بانک',
  party: 'طرف حساب',
  amount: 'مبلغ',
  ref: 'شماره مرجع-فاکتور',
  costCenter: 'مرکز هزینه',
  description: 'شرح سند',
  contraCode: 'کد حساب مقابل',
  rate: 'نرخ تسعیر',
} as const;

/** Header text compared without spaces, ZWNJ or the Arabic forms of «ی» and «ک». */
export const headerKey = (value: unknown): string => String(value ?? '')
  .replace(/[‌\s]/g, '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').trim();

export function detectTreasurySheet(header: readonly unknown[]): TreasurySheetShape | null {
  const keys = header.map(headerKey);
  const has = (h: string) => keys.includes(headerKey(h));
  if (!has(HEADERS.date) || !has(HEADERS.bank) || !has(HEADERS.party) || !has(HEADERS.amount)) return null;
  if (has(HEADERS.expenseType)) return 'expenses';
  if (has(HEADERS.type)) return 'moves';
  return null;
}

const cellText = (value: unknown): string => (value === null || value === undefined ? '' : String(value).trim());

/**
 * An amount cell: a number as it is, a text with thousands separators («,» or «٬» between groups of three) without them.
 * Anything else is kept as written, so the server names the row whose amount it cannot read.
 */
export function amountText(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const text = toEnglishDigits(cellText(value));
  if (/^\d{1,3}([,٬]\d{3})+(\.\d+)?$/.test(text)) return text.replace(/[,٬]/g, '');
  return text;
}

/** The rows of one sheet (the first row is the header); a row with no date, account, party and amount is left out. */
export function parseTreasurySheet(sheet: string, rows: readonly (readonly unknown[])[]): ParsedTreasuryRow[] {
  const header = rows[0] ?? [];
  const shape = detectTreasurySheet(header);
  if (!shape) return [];
  const keys = header.map(headerKey);
  const col = (h: string) => keys.indexOf(headerKey(h));
  const at = (row: readonly unknown[], h: string) => {
    const i = col(h);
    return i < 0 ? '' : row[i];
  };
  const parsed: ParsedTreasuryRow[] = [];
  rows.slice(1).forEach((row, i) => {
    const out: ParsedTreasuryRow = {
      sheet,
      rowNo: i + 2,
      shape,
      date: toEnglishDigits(cellText(at(row, HEADERS.date))),
      typeText: cellText(at(row, shape === 'expenses' ? HEADERS.expenseType : HEADERS.type)),
      bankName: cellText(at(row, HEADERS.bank)),
      partyName: cellText(at(row, HEADERS.party)),
      amount: amountText(at(row, HEADERS.amount)),
      invoiceRef: cellText(at(row, HEADERS.ref)),
      costCenter: cellText(at(row, HEADERS.costCenter)),
      description: cellText(at(row, HEADERS.description)),
      contraCode: toEnglishDigits(cellText(at(row, HEADERS.contraCode))),
      rate: amountText(at(row, HEADERS.rate)),
    };
    if (out.date || out.bankName || out.partyName || out.amount) parsed.push(out);
  });
  return parsed;
}

/**
 * «حساب نقد و بانک»: one of our accounts, or in the sheet «هزینه‌ها» the colleague who paid from their own pocket (tool 4) or
 * the supplier themselves, which means the purchase is on credit (request 20)
 */
export type BankTarget =
  | { kind: 'bank'; bankAccountId: number }
  | { kind: 'personnel'; personnelId: number; name: string }
  | { kind: 'supplier'; partyId: number; name: string }
  | { kind: 'skip' };
export type PartyTarget =
  | { kind: 'customer' | 'supplier'; partyId: number; name: string }
  | { kind: 'personnel'; personnelId: number; name: string }
  | { kind: 'bank'; bankAccountId: number }
  | { kind: 'account'; accountId: number }
  | { kind: 'skip' };
export type ExpenseTarget = { kind: 'account'; accountId: number } | { kind: 'supplier' } | { kind: 'skip' };
/** tool 5: «مرکز هزینه» → the production project its expenses were spent on, or none (general and office costs) */
export type CostCentreTarget = { kind: 'project'; projectId: number; name: string } | { kind: 'none' };

export interface TreasuryImportMapping {
  banks: Record<string, BankTarget>;
  parties: Record<string, PartyTarget>;
  expenses: Record<string, ExpenseTarget>;
  /** tool 5: each cost centre once (kept by the browser with the rest) */
  costCentres?: Record<string, CostCentreTarget>;
}

export const emptyTreasuryMapping = (): TreasuryImportMapping => ({ banks: {}, parties: {}, expenses: {}, costCentres: {} });

/** Cost centres of the company as a whole, not of one project (the owner's list, 7 Aban 1405): offered as «بدون پروژه». */
export const GENERAL_COST_CENTRES = ['عمومی و مشترک', 'هزینه های دفتر', 'فروش ایران'];

/** The cost centre a later import offers by itself: a general one as none, a project whose code or title is the same text. */
export function suggestCostCentre(name: string, projects: ReadonlyArray<{ id: number; projectCode: string; title: string }>): CostCentreTarget | null {
  const key = headerKey(name);
  if (GENERAL_COST_CENTRES.some(g => headerKey(g) === key)) return { kind: 'none' };
  const project = projects.find(p => headerKey(p.projectCode) === key || headerKey(p.title) === key);
  return project ? { kind: 'project', projectId: project.id, name: `${project.projectCode} - ${project.title}` } : null;
}

/** A row's project from its cost centre: none when the cell is empty or the centre maps to none, `undefined` while unmapped. */
function projectOfRow(parsed: ParsedTreasuryRow, mapping: TreasuryImportMapping): number | null | undefined {
  const centre = parsed.costCenter.trim();
  if (!centre) return null;
  const target = mapping.costCentres?.[centre];
  if (!target) return undefined;
  return target.kind === 'project' ? target.projectId : null;
}

/**
 * What a colleague's row is: wages paid through their payslips, an advance, their running account (petty cash given, their
 * out-of-pocket expenses paid back, money handed back; tool 4), or another payment with a counter account.
 */
export type PersonnelUse = 'payslip' | 'advance' | 'colleague_account' | 'partner_account' | 'other';

/** The default use of a colleague's row, read from its description; the user can change it row by row. */
export function guessPersonnelUse(row: Pick<ParsedTreasuryRow, 'description' | 'partyName' | 'typeText'>): PersonnelUse {
  const spaced = `${row.description} ${row.partyName}`.replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  // phrases compared without spaces and ZWNJ, so «تن خواه», «خرج‌کرد» and «هزینه کرد» read as written together
  const text = spaced.replace(/[\s‌]+/g, '');
  if (text.includes('مساعده')) return 'advance';
  // v12 colleague sales part B2: a partner's euro account
  if (text.includes('حسابجاریشریک') || text.includes('حسابجاریشرکا')) return 'partner_account';
  if (row.typeText === 'پرداخت' && /حقوق|دستمزد/.test(text)) return 'payslip';
  // a loan repaid («بازپرداخت وام») is not the running account; such a row waits for the user's choice. «وام» and «قسط»
  // are read as words of the spaced text, so «خسرو امیری» or «تنخواه و امور» do not read as «وام»
  if (/(?<![\u0600-\u06FF])(وام|قسط)/.test(spaced)) return 'other';
  if (/تنخواه|بازپرداخت|ازجیب|خرجکرد|هزینهکرد/.test(text)) return 'colleague_account';
  return 'other';
}

/** The key of a row in the per-row choices of the window. */
export const rowKey = (row: Pick<ParsedTreasuryRow, 'sheet' | 'rowNo'>) => `${row.sheet}#${row.rowNo}`;

export type ResolvedTreasuryRow =
  | { status: 'ready'; parsed: ParsedTreasuryRow; row: TreasuryImportRow; personnel: boolean }
  | { status: 'skipped'; parsed: ParsedTreasuryRow; reason: string }
  /** `personnel`: a colleague row held back for its use, so the window still offers the use select on it */
  | { status: 'unresolved'; parsed: ParsedTreasuryRow; reason: string; personnel?: boolean };

/**
 * The names of a set of rows that still need a mapping: banks, parties and expense types. The window lists the mapped ones too,
 * by an emptied `mapping`; `banks` then says what each account is.
 */
export function unmappedNames(rows: readonly ParsedTreasuryRow[], mapping: TreasuryImportMapping, banks: TreasuryImportMapping['banks'] = mapping.banks) {
  const bankNames = new Set<string>();
  const parties = new Set<string>();
  const expenses = new Set<string>();
  const costCentres = new Set<string>();
  for (const r of rows) {
    if (r.bankName && !mapping.banks[r.bankName]) bankNames.add(r.bankName);
    if (r.costCenter.trim() && !mapping.costCentres?.[r.costCenter.trim()] && takesProject(r, mapping)) costCentres.add(r.costCenter.trim());
    if (r.shape === 'expenses') {
      if (r.typeText && !mapping.expenses[r.typeText]) expenses.add(r.typeText);
      const bank = banks[r.bankName];
      // request 20: the party of a purchase on credit is asked for when it is spelt another way than its supplier
      const otherName = bank?.kind === 'supplier' && mapping.expenses[r.typeText]?.kind !== 'skip' && ![r.bankName, bank.name].some(name => headerKey(name) === headerKey(r.partyName));
      if ((mapping.expenses[r.typeText]?.kind === 'supplier' || otherName) && r.partyName && !mapping.parties[r.partyName]) parties.add(r.partyName);
    } else if (r.partyName && !mapping.parties[r.partyName]) {
      parties.add(r.partyName);
    }
  }
  return { banks: [...bankNames], parties: [...parties], expenses: [...expenses], costCentres: [...costCentres] };
}

/** Whether a row can carry a project: an expense posted to an account (from our account or a colleague's pocket), or a row of
 * «دریافت و پرداخت» whose party is an account. A supplier payment, a customer receipt or a colleague's move carries none. */
function takesProject(r: ParsedTreasuryRow, mapping: TreasuryImportMapping): boolean {
  if (r.shape === 'expenses') return mapping.expenses[r.typeText]?.kind !== 'supplier';
  const party = mapping.parties[r.partyName];
  return !party || party.kind === 'account';
}

const unmappedCentre = (parsed: ParsedTreasuryRow) => `مرکز هزینهٔ «${parsed.costCenter.trim()}» هنوز به پروژه‌ای (یا «بدون پروژه») وصل نشده است.`;
const SKIP = (parsed: ParsedTreasuryRow, reason: string): ResolvedTreasuryRow => ({ status: 'skipped', parsed, reason });
const UNRESOLVED = (parsed: ParsedTreasuryRow, reason: string): ResolvedTreasuryRow => ({ status: 'unresolved', parsed, reason });

const sellerUnknown = (parsed: ParsedTreasuryRow) => `فروشندهٔ «${parsed.partyName}» باید به یک تأمین‌کننده وصل شود (خرید مواد، رسید انبار آن را ثبت کرده است).`;

/**
 * Request 20: a row of «هزینه‌ها» whose «حساب نقد و بانک» is the supplier: nobody has paid, so the account of its type is
 * debited and the supplier credited. Materials are refused: their warehouse receipt already made the same debt.
 */
function creditPurchaseRow(
  parsed: ParsedTreasuryRow,
  supplier: Extract<BankTarget, { kind: 'supplier' }>,
  expense: Exclude<ExpenseTarget, { kind: 'skip' }>,
  party: PartyTarget | undefined,
  rowContra: number | null,
  projectId: number | null | undefined,
  ready: (row: Pick<TreasuryImportRow, 'kind' | 'partyType' | 'partyId' | 'partyName' | 'contraAccountId' | 'projectId'>) => ResolvedTreasuryRow,
): ResolvedTreasuryRow {
  if (expense.kind === 'supplier') {
    return UNRESOLVED(parsed, `خرید نسیهٔ مواد از «${supplier.name}» اینجا ثبت نمی‌شود، چون رسید انبار همین خرید بدهی را ساخته است و دو بار حساب می‌شود. ردیف را از پرونده بردارید؛ پرداخت آن، ردیفی است که «حساب نقد و بانک» آن حساب شرکت باشد.`);
  }
  const named = parsed.partyName.trim();
  const same = !named || headerKey(named) === headerKey(parsed.bankName) || headerKey(named) === headerKey(supplier.name) || (party?.kind === 'supplier' && party.partyId === supplier.partyId);
  if (!same) {
    return UNRESOLVED(parsed, `«حساب نقد و بانک» این ردیف تأمین‌کنندهٔ «${supplier.name}» است و «طرف حساب» آن «${named}»؛ در خرید نسیه هر دو یک نفرند. یکی را درست کنید.`);
  }
  if (projectId === undefined) return UNRESOLVED(parsed, unmappedCentre(parsed));
  return ready({ kind: 'credit_purchase', partyType: 'supplier', partyId: supplier.partyId, partyName: supplier.name, contraAccountId: rowContra ?? expense.accountId, projectId });
}

/**
 * One Excel row through the mapping. `uses` holds the user's choice for a colleague's row (default `guessPersonnelUse`),
 * `accountIdOfCode` reads the optional «کد حساب مقابل» column, `accepted` the rows the user accepted as not duplicates,
 * `advances` the advance the user accepted on a wages row (the amount the preview showed), `awaited` the purchase numbers whose
 * goods the user said have not come in (`awaitedReceiptKey`).
 */
export function resolveTreasuryRow(
  parsed: ParsedTreasuryRow,
  mapping: TreasuryImportMapping,
  options: { uses?: Record<string, PersonnelUse>; accountIdOfCode?: (code: string) => number | null; accepted?: ReadonlySet<string>; advances?: Readonly<Record<string, string>>; awaited?: Readonly<Record<string, string>> } = {},
): ResolvedTreasuryRow {
  const bank = mapping.banks[parsed.bankName];
  if (!parsed.bankName) return UNRESOLVED(parsed, 'حساب نقد و بانک ردیف خالی است.');
  if (!bank) return UNRESOLVED(parsed, `حساب «${parsed.bankName}» هنوز به حسابی در برنامه وصل نشده است.`);
  if (bank.kind === 'skip') return SKIP(parsed, `ردیف‌های حساب «${parsed.bankName}» کنار گذاشته شده‌اند.`);
  if (bank.kind === 'personnel' && parsed.shape !== 'expenses') {
    return UNRESOLVED(parsed, `«${parsed.bankName}» همکار است، نه حساب؛ در «دریافت و پرداخت» حساب نقد و بانک باید یکی از حساب‌های شرکت باشد.`);
  }
  if (bank.kind === 'supplier' && parsed.shape !== 'expenses') {
    return UNRESOLVED(parsed, `«${parsed.bankName}» تأمین‌کننده است، نه حساب؛ خرید نسیه در برگهٔ «هزینه‌ها» نوشته می‌شود و پرداخت آن در «دریافت و پرداخت» از یکی از حساب‌های شرکت است.`);
  }
  let rowContra: number | null = null;
  if (parsed.contraCode) {
    rowContra = options.accountIdOfCode?.(parsed.contraCode) ?? null;
    if (!rowContra) return UNRESOLVED(parsed, `کد حساب مقابل «${parsed.contraCode}» در فهرست حساب‌های قابل انتخاب نیست.`);
  }
  const base = {
    rowNo: parsed.rowNo, sheet: parsed.sheet, date: parsed.date, bankAccountId: bank.kind === 'bank' ? bank.bankAccountId : 0, amount: parsed.amount,
    invoiceRef: parsed.invoiceRef, costCenter: parsed.costCenter, description: parsed.description,
    // v12 full review, package 5: a row on a foreign account needs the rate of its own day; the server asks for it
    rate: parsed.rate || undefined,
    duplicateAccepted: options.accepted?.has(rowKey(parsed)) || undefined,
  };
  const ready = (row: Omit<TreasuryImportRow, keyof typeof base>, personnel = false): ResolvedTreasuryRow =>
    ({ status: 'ready', parsed, row: { ...base, ...row }, personnel });

  if (parsed.shape === 'expenses') {
    const expense = mapping.expenses[parsed.typeText];
    if (!parsed.typeText) return UNRESOLVED(parsed, 'نوع هزینه ردیف خالی است.');
    if (!expense) return UNRESOLVED(parsed, `نوع هزینه «${parsed.typeText}» هنوز به حسابی وصل نشده است.`);
    if (expense.kind === 'skip') return SKIP(parsed, `ردیف‌های نوع هزینه «${parsed.typeText}» کنار گذاشته شده‌اند.`);
    // request 20: the party of an account's row, when it is a supplier: the server says if its number is a debt's
    const party = mapping.parties[parsed.partyName];
    const namedSupplierId = party?.kind === 'supplier' ? party.partyId : undefined;
    if (bank.kind === 'supplier') return creditPurchaseRow(parsed, bank, expense, party, rowContra, projectOfRow(parsed, mapping), ready);
    if (bank.kind === 'personnel') {
      // tool 4: a colleague paid it from their own pocket; the same name as «طرف حساب» is an accrual (wages), not a payment
      if (headerKey(parsed.partyName) === headerKey(parsed.bankName)) {
        return UNRESOLVED(parsed, `«حساب نقد و بانک» و «طرف حساب» هر دو «${parsed.bankName}» است؛ این ردیف پرداخت نیست (حقوق یا بستانکاری). حقوق از فیش ثبت می‌شود: نوع آن را کنار بگذارید یا ردیف را درست کنید.`);
      }
      if (expense.kind !== 'account') {
        // request 20: goods the warehouse sheet holds: the receipt their number names is settled, and the colleague is owed
        if (party?.kind !== 'supplier') return UNRESOLVED(parsed, sellerUnknown(parsed));
        return ready({ kind: 'colleague_purchase', personnelId: bank.personnelId, partyType: 'supplier', partyId: party.partyId, partyName: party.name, purchaseRef: purchaseRefKeys(parsed.invoiceRef).join('+') });
      }
      const projectId = projectOfRow(parsed, mapping);
      if (projectId === undefined) return UNRESOLVED(parsed, unmappedCentre(parsed));
      return ready({ kind: 'colleague_expense', personnelId: bank.personnelId, partyName: parsed.partyName, contraAccountId: rowContra ?? expense.accountId, projectId, namedSupplierId });
    }
    if (expense.kind === 'account') {
      const projectId = projectOfRow(parsed, mapping);
      if (projectId === undefined) return UNRESOLVED(parsed, unmappedCentre(parsed));
      return ready({ kind: 'payment', partyType: 'other', partyName: parsed.partyName || parsed.typeText, contraAccountId: rowContra ?? expense.accountId, projectId, namedSupplierId });
    }
    if (party?.kind !== 'supplier') return UNRESOLVED(parsed, sellerUnknown(parsed));
    // each number in its key form, joined by «+», so the server splits the cell exactly as the stock import split the receipt's
    const purchaseRef = purchaseRefKeys(parsed.invoiceRef).join('+');
    return ready({ kind: 'payment', partyType: 'supplier', partyId: party.partyId, partyName: party.name, settleOldest: true, ...(purchaseRef ? { purchaseRef, receiptAwaited: options.awaited?.[rowKey(parsed)] } : {}) });
  }

  if (bank.kind !== 'bank') return UNRESOLVED(parsed, `«${parsed.bankName}» حساب شرکت نیست.`);
  const kind = parsed.typeText === 'دریافت' ? 'receipt' : parsed.typeText === 'پرداخت' ? 'payment' : null;
  if (!kind) return UNRESOLVED(parsed, `نوع ردیف «${parsed.typeText}» باید «دریافت» یا «پرداخت» باشد.`);
  const party = mapping.parties[parsed.partyName];
  if (!parsed.partyName) return UNRESOLVED(parsed, 'طرف حساب ردیف خالی است.');
  if (!party) return UNRESOLVED(parsed, `طرف حساب «${parsed.partyName}» هنوز به چیزی در برنامه وصل نشده است.`);
  switch (party.kind) {
    case 'skip':
      return SKIP(parsed, `ردیف‌های طرف حساب «${parsed.partyName}» کنار گذاشته شده‌اند.`);
    case 'customer':
    case 'supplier':
      return ready({
        kind, partyType: party.kind, partyId: party.partyId, partyName: party.name,
        settleOldest: (kind === 'receipt') === (party.kind === 'customer'),
      });
    case 'bank':
      if (party.bankAccountId === bank.bankAccountId) return UNRESOLVED(parsed, 'حساب مبدأ و مقصد انتقال یکی است.');
      return kind === 'payment'
        ? ready({ kind: 'transfer', toBankAccountId: party.bankAccountId })
        : { status: 'ready', parsed, personnel: false, row: { ...base, kind: 'transfer', bankAccountId: party.bankAccountId, toBankAccountId: bank.bankAccountId } };
    case 'account': {
      const projectId = projectOfRow(parsed, mapping);
      if (projectId === undefined) return UNRESOLVED(parsed, unmappedCentre(parsed));
      return ready({ kind, partyType: 'other', partyName: parsed.partyName, contraAccountId: rowContra ?? party.accountId, projectId });
    }
    case 'personnel': {
      const use = options.uses?.[rowKey(parsed)] ?? guessPersonnelUse(parsed);
      if (use === 'payslip' && kind === 'payment') return ready({ kind: 'payslip', personnelId: party.personnelId, advanceAccepted: options.advances?.[rowKey(parsed)] }, true);
      if (use === 'advance') return ready({ kind, partyType: 'personnel', partyId: party.personnelId, partyName: party.name, purpose: 'advance' }, true);
      if (use === 'colleague_account') return ready({ kind, partyType: 'personnel', partyId: party.personnelId, partyName: party.name, purpose: 'colleague_account' }, true);
      // v12 colleague sales part B2: the partner's euro account; the row's «نرخ تسعیر» is the euro rate (rials per euro)
      if (use === 'partner_account') {
        if (!parsed.rate) {
          return { status: 'unresolved', parsed, personnel: true, reason: 'ردیف «حساب جاری شریک» نرخ یورو می‌خواهد: ستون «نرخ تسعیر» همین ردیف را (ریال برای هر یورو) در اکسل بنویسید.' };
        }
        return ready({ kind, partyType: 'personnel', partyId: party.personnelId, partyName: party.name, purpose: 'partner_account' }, true);
      }
      // «پرداخت دیگر» to a colleague (a loan, a repayment) takes the account its own row names, never a shared fallback
      if (!rowContra) {
        return { status: 'unresolved', parsed, personnel: true, reason: '«پرداخت دیگر» به همکار حساب مقابل خودش را می‌خواهد: «کد حساب مقابل» همین ردیف را در اکسل بنویسید، یا کاربرد ردیف را از فهرست کنارش عوض کنید (حقوق، مساعده یا حساب جاری همکار).' };
      }
      return ready({ kind, partyType: 'personnel', partyId: party.personnelId, partyName: party.name, purpose: 'other', contraAccountId: rowContra }, true);
    }
  }
}

/**
 * What a «حساب نقد و بانک» name is offered as: an account of the same title, or a supplier of the same name (request 20: a
 * purchase on credit). A name that is a colleague's as well is left to the user.
 */
export function suggestBankTarget(
  name: string,
  lists: {
    banks: ReadonlyArray<{ id: number; title: string }>;
    parties: ReadonlyArray<{ id: number; name: string; type: string }>;
    personnel: ReadonlyArray<{ id: number; name: string }>;
  },
): BankTarget | null {
  const bank = lists.banks.find(b => b.title.trim() === name);
  if (bank) return { kind: 'bank', bankAccountId: bank.id };
  const key = headerKey(name);
  const suppliers = lists.parties.filter(p => p.type !== 'customer' && headerKey(p.name) === key);
  if (suppliers.length !== 1 || lists.personnel.some(p => headerKey(p.name) === key)) return null;
  return { kind: 'supplier', partyId: suppliers[0].id, name: suppliers[0].name };
}

/** Names a later import offers automatically: the same text as a customer, supplier, colleague or account title. */
export function suggestPartyTarget(
  name: string,
  lists: {
    parties: ReadonlyArray<{ id: number; name: string; type: string }>;
    personnel: ReadonlyArray<{ id: number; name: string }>;
    banks: ReadonlyArray<{ id: number; title: string }>;
  },
): PartyTarget | null {
  const key = headerKey(name);
  const advance = /^مساعده\s*-\s*(.+)$/.exec(name.trim());
  const person = lists.personnel.find(p => headerKey(p.name) === headerKey(advance ? advance[1] : name));
  if (person) return { kind: 'personnel', personnelId: person.id, name: person.name };
  const bank = lists.banks.find(b => headerKey(b.title) === key);
  if (bank) return { kind: 'bank', bankAccountId: bank.id };
  const party = lists.parties.find(p => headerKey(p.name) === key);
  if (party) return { kind: party.type === 'supplier' ? 'supplier' : 'customer', partyId: party.id, name: party.name };
  return null;
}
