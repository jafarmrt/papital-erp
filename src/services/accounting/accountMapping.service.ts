import { orm, type DbExecutor } from '../../db/drizzle.js';
import { accounts, appSettings, bankAccounts } from '../../db/schema.js';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { ChartOfAccountsService } from './chartOfAccounts.service.js';
import type { Account } from '../../types.js';
import { AppError, ValidationError } from '../../errors/customErrors.js';
import { toLatinDigits } from '../../lib/numericInput.js';
import { POSTING_ACCOUNT_LEVELS, postingAccountsOf, postingRefusal, postingRefusalText } from '../../lib/accounting/postingAccount.js';
import {
  ACCOUNT_MAPPING_CONCEPTS, accountMappingConcept, accountTypeFitsConcept, conceptAccountTypesText, type AccountMappingKey,
} from '../../lib/accounting/accountMappingConcepts.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import type { ControlAccountEntry, ControlAccountKind } from '../../lib/accounting/controlAccounts.js';

/**
 * v9.0.199 (TD-550، B03-08): فهرست مفهوم‌ها، برچسب، کد پیش‌فرض و نوع‌های پذیرفته هر مفهوم در
 * `src/lib/accounting/accountMappingConcepts.ts` است (مشترک سرور و صفحه نگاشت)؛ این نوع و پیش‌فرض‌ها از همان ساخته می‌شوند.
 */
export type ConceptualAccountMappingConfig = Record<AccountMappingKey, string>;

export const DEFAULT_ACCOUNT_MAPPINGS: ConceptualAccountMappingConfig = Object.fromEntries(
  ACCOUNT_MAPPING_CONCEPTS.map(c => [c.key, c.defaultCode]),
) as ConceptualAccountMappingConfig;

export interface AccountMappingIssue {
  key: AccountMappingKey;
  label: string;
  code: string;
  reason: string;
}

/**
 * v9.0.199 (TD-550): کد نگاشت فقط به حساب قابل ثبت (فعال، معین یا تفصیلی، بی زیرحساب فعال) از نوع‌های همان مفهوم
 * می‌رسد؛ برای هر کد ناپذیرفته دلیل فارسی برمی‌گردد.
 */
export function accountMappingIssues(entries: Array<[AccountMappingKey, string]>, chart: Account[]): AccountMappingIssue[] {
  const posting = new Set(postingAccountsOf(chart).map(a => a.id));
  const issues: AccountMappingIssue[] = [];
  for (const [key, code] of entries) {
    const concept = accountMappingConcept(key);
    if (!concept) continue;
    const account = chart.find(a => a.code === code);
    let reason = '';
    if (!account) reason = 'حسابی با این کد در سرفصل نیست';
    else if (!posting.has(account.id)) {
      const hasChild = chart.some(c => c.parentId === account.id && Number(c.isActive ?? 1) === 1);
      reason = postingRefusalText(postingRefusal(account, hasChild) ?? 'summary_level');
    } else if (!accountTypeFitsConcept(concept, account.accountType)) {
      reason = `نوع حساب باید ${conceptAccountTypesText(concept)} باشد`;
    }
    if (reason) issues.push({ key, label: concept.label, code, reason });
  }
  return issues;
}

const SETTINGS_KEY = 'accounting_account_mappings';
const DISABLED_KEY = 'accounting_mappings_disabled';

/** v10.0.251 (TD-968): a stored mapping that is not valid JSON reads as undefined, then refused by the caller (422, so the user sees why) */
function parseStoredSetting(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function unreadableMappingError(what: string): AppError {
  return new AppError(
    `${what} در تنظیمات خوانا نیست؛ سند خودکار صادر نمی‌شود. نگاشت حساب‌ها را در بخش حسابداری دوباره ذخیره کنید.`,
    422,
    'ACCOUNT_MAPPING_UNREADABLE',
  );
}

/** the mapped accounts that are control accounts, by kind (the account mapping page may move any of them) */
const MAPPED_CONTROL_CONCEPTS: ReadonlyArray<[keyof ConceptualAccountMappingConfig, ControlAccountKind]> = [
  ['tradeReceivablesAccountCode', 'party'],
  ['tradePayablesAccountCode', 'party'],
  ['wagesPayableAccountCode', 'payroll'],
  ['employeeDeductionsPayableAccountCode', 'payroll'],
  ['insurancePayableAccountCode', 'statutory'],
  ['payrollTaxPayableAccountCode', 'statutory'],
  ['eidiPayableAccountCode', 'eidi'],
  ['employeeAdvanceAccountCode', 'advance'],
  ['colleagueCurrentAccountCode', 'colleague_account'],
  ['chequeReceivableAccountCode', 'cheque'],
  ['chequeInCollectionAccountCode', 'cheque'],
  ['chequeProtestAccountCode', 'cheque'],
  ['chequePayableAccountCode', 'cheque'],
  ['inventoryRawMaterialsCode', 'inventory'],
  ['workInProgressCode', 'inventory'],
  ['inventoryFinishedGoodsCode', 'inventory'],
];

export class AccountMappingService {
  /**
   * Get all conceptual account mapping configurations
   */
  static async getMappings(tx?: DbExecutor): Promise<ConceptualAccountMappingConfig> {
    // v10.0.251 (TD-968): a database error or an unreadable stored value is never replaced with the defaults,
    // which would post automatic vouchers to accounts the accountant did not choose
    const executor = tx || orm;
    const [setting] = await executor.select().from(appSettings).where(eq(appSettings.key, SETTINGS_KEY));
    if (!setting?.value) return { ...DEFAULT_ACCOUNT_MAPPINGS };
    const parsed = parseStoredSetting(setting.value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw unreadableMappingError('نگاشت حساب‌ها');
    return { ...DEFAULT_ACCOUNT_MAPPINGS, ...(parsed as Partial<ConceptualAccountMappingConfig>) };
  }

  /**
   * Save or update conceptual account mapping configurations.
   * v9.0.199 (TD-550، B03-08): کدها لاتین می‌شوند و هر کد ناخالیِ مفهومی که خاموش نیست باید حساب قابل ثبت با نوع
   * سازگار باشد، وگرنه ۴۲۲ `ACCOUNT_MAPPING_INVALID` با فهرست همه مفهوم‌های نادرست و هیچ چیز ذخیره نمی‌شود. پیش‌تر کد
   * ناموجود یا حساب درآمد به جای موجودی بی‌صدا ذخیره می‌شد. با `disabled` فهرست مفهوم‌های خاموش در همان تراکنش نوشته می‌شود.
   */
  static async saveMappings(mappings: Partial<ConceptualAccountMappingConfig>, disabled?: string[]): Promise<ConceptualAccountMappingConfig> {
    return idempotentTransaction(async (tx) => {
      const current = await this.getMappings(tx);
      const disabledNow = disabled ?? await this.getDisabledMappings(tx);
      const incoming = Object.fromEntries(Object.entries(mappings)
        .filter(([key]) => accountMappingConcept(key))
        .map(([key, value]) => [key, toLatinDigits(String(value ?? '')).trim()])) as Partial<ConceptualAccountMappingConfig>;
      const toCheck = (Object.entries(incoming) as Array<[AccountMappingKey, string]>)
        .filter(([key, code]) => code !== '' && !disabledNow.includes(key));
      if (toCheck.length > 0) {
        const issues = accountMappingIssues(toCheck, await ChartOfAccountsService.getAllAccounts(tx));
        if (issues.length > 0) {
          const lines = issues.map(i => `«${i.label}» (کد ${toPersianDigits(i.code)}): ${i.reason}`);
          throw new ValidationError(`نگاشت حساب ذخیره نشد؛ ${lines.join('؛ ')}.`, { issues }, 'ACCOUNT_MAPPING_INVALID');
        }
      }
      const updated = { ...current, ...incoming };
      // v11 tool 4: the colleague running account shares no account with another control concept (wages payable, the
      // advance account...), or the colleague's balances and those of payroll mix on the same personnel detail
      const colleagueCode = updated.colleagueCurrentAccountCode || DEFAULT_ACCOUNT_MAPPINGS.colleagueCurrentAccountCode;
      if (Object.keys(incoming).some(key => MAPPED_CONTROL_CONCEPTS.some(([concept]) => concept === key))) {
        const clash = MAPPED_CONTROL_CONCEPTS.find(([concept]) => concept !== 'colleagueCurrentAccountCode'
          && (updated[concept] || DEFAULT_ACCOUNT_MAPPINGS[concept]) === colleagueCode);
        if (clash) {
          throw new ValidationError(`نگاشت حساب ذخیره نشد؛ «حساب جاری همکاران» (کد ${toPersianDigits(colleagueCode)}) با «${accountMappingConcept(clash[0])?.label ?? clash[0]}» یکی است؛ برای هر کدام حساب جدا بگذارید.`, { concept: clash[0] }, 'ACCOUNT_MAPPING_INVALID');
        }
      }
      await tx.insert(appSettings).values({
        key: SETTINGS_KEY,
        value: JSON.stringify(updated)
      }).onConflictDoUpdate({
        target: appSettings.key,
        set: { value: JSON.stringify(updated) }
      });
      if (disabled !== undefined) await this.setDisabledMappings(disabled, tx);
      return updated;
    });
  }

  /**
   * Resolve a conceptual account to its concrete database Account entity
   * V1.7.0: مفاهیم «غیرفعال‌شده» همیشه به کدینگ پیش‌فرض برمی‌گردند (bypass سفارشی‌سازی)
   */
  static async resolveAccount(concept: keyof ConceptualAccountMappingConfig, tx?: DbExecutor): Promise<Account | null> {
    return (await this.resolveAccounts([concept], tx))[0];
  }

  /** v12: the accounts of several concepts, in their order, with one read of the mappings and the chart */
  static async resolveAccounts(concepts: ReadonlyArray<keyof ConceptualAccountMappingConfig>, tx?: DbExecutor): Promise<Array<Account | null>> {
    const mappings = await this.getMappings(tx);
    const disabled = await this.getDisabledMappings(tx);
    // v9.0.199 (TD-550، B03-08): فقط حساب معین یا تفصیلی؛ کد نگاشت‌شده‌ای که نیست یا گروه و کل است به کد پیش‌فرض
    // مفهوم می‌رود و هرگز به حساب کل (دو رقم اول کد) نمی‌افتد. پیش‌تر کد ناموجود «۱۴۹۹» سند رسید را روی حساب کل ۱۴ می‌برد
    const allAccs = await ChartOfAccountsService.getAllAccounts(tx);
    const usable = (code: string) => allAccs.find(a => a.code === code && (POSTING_ACCOUNT_LEVELS as readonly string[]).includes(a.level));
    return concepts.map(concept => {
      const standardCode = DEFAULT_ACCOUNT_MAPPINGS[concept];
      const targetCode = disabled.includes(String(concept)) ? standardCode : (mappings[concept] || standardCode);
      return usable(targetCode) ?? (targetCode !== standardCode ? usable(standardCode) : undefined) ?? null;
    });
  }

  /**
   * V1.7.0: لیست مفاهیم غیرفعال (سفارشی‌سازی خاموش → کدینگ پیش‌فرض)
   */
  static async getDisabledMappings(tx?: DbExecutor): Promise<string[]> {
    const executor = tx || orm;
    const [setting] = await executor.select().from(appSettings).where(eq(appSettings.key, DISABLED_KEY));
    if (!setting?.value) return [];
    const parsed = parseStoredSetting(setting.value);
    if (!Array.isArray(parsed)) throw unreadableMappingError('فهرست مفهوم‌های خاموش نگاشت حساب‌ها');
    return parsed.map(String);
  }

  static async setDisabledMappings(list: string[], tx?: DbExecutor): Promise<string[]> {
    const executor = tx || orm;
    const clean = (Array.isArray(list) ? list : []).map(String);
    await executor.insert(appSettings).values({
      key: DISABLED_KEY,
      value: JSON.stringify(clean)
    }).onConflictDoUpdate({
      target: appSettings.key,
      set: { value: JSON.stringify(clean) }
    });
    return clean;
  }

  /**
   * V1.7.0: متادیتای کامل برای تب «تنظیمات حسابداری»
   */
  static async getMappingsWithMeta(tx?: DbExecutor): Promise<{
    mappings: ConceptualAccountMappingConfig;
    disabled: string[];
    accountsCount: number;
    chartHasAccounts: boolean;
  }> {
    const mappings = await this.getMappings(tx);
    const disabled = await this.getDisabledMappings(tx);
    const allAccs = await ChartOfAccountsService.getAllAccounts(tx);
    return {
      mappings,
      disabled,
      accountsCount: allAccs.length,
      chartHasAccounts: allAccs.length > 0,
    };
  }

  /**
   * Resolve Direct Production Wages Account (هزینه دستمزد مستقیم تولید)
   */
  static async getDirectProductionWagesAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('directProductionWagesAccountCode', tx);
  }

  /**
   * Resolve Wages Payable Account (حقوق و دستمزد پرداختنی پرسنل)
   */
  static async getWagesPayableAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('wagesPayableAccountCode', tx);
  }

  /**
   * Resolve Trade Receivables Account (حساب‌های دریافتنی تجاری / بدهکاران)
   */
  static async getTradeReceivablesAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('tradeReceivablesAccountCode', tx);
  }

  /**
   * Resolve Trade Payables Account (حساب‌های پرداختنی تجاری / بستانکاران)
   */
  static async getTradePayablesAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('tradePayablesAccountCode', tx);
  }

  /**
   * Resolve Sales Revenue Account (درآمد فروش)
   */
  static async getSalesRevenueAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('salesRevenueAccountCode', tx);
  }

  /**
   * Resolve Sales Discount Account (تخفیفات اعطایی)
   */
  static async getSalesDiscountAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('salesDiscountAccountCode', tx);
  }

  /**
   * Resolve Shipping & Service Revenue Account (درآمد حمل و خدمات — v7.0.103، TD-191)
   */
  static async getServiceRevenueAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('serviceRevenueAccountCode', tx);
  }

  /**
   * Resolve VAT Payable Account (مالیات بر ارزش افزوده)
   */
  static async getSalesVatPayableAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('salesVatPayableAccountCode', tx);
  }

  /**
   * Resolve Summary Profit & Loss Account (خلاصه سود و زیان سال جاری)
   */
  static async getSummaryProfitLossAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('summaryProfitLossCode', tx);
  }

  /**
   * Resolve Retained Earnings Account (سود و زیان انباشته)
   */
  static async getRetainedEarningsAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('retainedEarningsCode', tx);
  }

  /**
   * Resolve Closing/Opening Balance Sheet Clearing Account
   */
  static async getClosingBalanceAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('closingBalanceAccountCode', tx);
  }

  /**
   * V1.7.0: مفاهیم چرخه چک صیادی
   */
  static async getChequeReceivableAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('chequeReceivableAccountCode', tx);
  }

  static async getChequeInCollectionAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('chequeInCollectionAccountCode', tx);
  }

  static async getChequeProtestAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('chequeProtestAccountCode', tx);
  }

  static async getChequePayableAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('chequePayableAccountCode', tx);
  }

  /**
   * V1.8.0: مساعده و وام پرسنل (مطالبات از کارکنان)
   */
  static async getEmployeeAdvanceAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('employeeAdvanceAccountCode', tx);
  }

  /**
   * V1.9.0: هزینه حقوق و دستمزد ثابت (بخش غیرپرکیسی فیش)
   */
  static async getFixedSalaryExpenseAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('fixedSalaryExpenseAccountCode', tx);
  }

  /**
   * V1.9.0: کسورات حقوق پرداختنی (بیمه/مالیات سهم کارکنان)؛ v9.0.286 (TD-554): پیش‌فرض ۳۲۰۵
   */
  static async getEmployeeDeductionsPayableAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('employeeDeductionsPayableAccountCode', tx);
  }

  /** v10.0.210 (TD-1087): بیمه پرداختنی (سهم کارگر و کارفرما)؛ پیش‌فرض ۳۲۰۴ */
  static async getInsurancePayableAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('insurancePayableAccountCode', tx);
  }

  /** v10.0.210 (TD-1087): مالیات حقوق پرداختنی؛ پیش‌فرض ۳۲۰۶ (۳۲۰۳ حساب مالیات بر ارزش افزوده است) */
  static async getPayrollTaxPayableAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('payrollTaxPayableAccountCode', tx);
  }

  /** v10.0.210 (TD-1087): هزینه بیمه سهم کارفرما؛ پیش‌فرض ۷۰۱۳ */
  static async getEmployerInsuranceExpenseAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('employerInsuranceExpenseAccountCode', tx);
  }

  /** v10.0.222 (TD-1089): عیدی پرداختنی؛ پیش‌فرض ۳۲۰۷ */
  static async getEidiPayableAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('eidiPayableAccountCode', tx);
  }

  /** v10.0.222 (TD-1089): هزینه عیدی و پاداش؛ پیش‌فرض ۷۰۱۴ */
  /** v11 (the 1405 replay, tool 4): each colleague's running account (out-of-pocket expenses, petty cash, paybacks); default 3208 */
  static async getColleagueCurrentAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('colleagueCurrentAccountCode', tx);
  }

  /** v12 colleague sales: the partners' running account (a partner's purchases on their personnel detail); default 4101 */
  static async getPartnersCurrentAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('partnersCurrentAccountCode', tx);
  }

  /** v12 colleague sales part B2: the exchange gain and loss of a partner's euro moves (5201 and 7008 by default) */
  static async getFxGainAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('fxGainAccountCode', tx);
  }

  static async getFxLossAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('fxLossAccountCode', tx);
  }

  static async getEidiExpenseAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('eidiExpenseAccountCode', tx);
  }

  /** v12 evaluation: the sales commission of a payslip (7017 by default) */
  static async getSalesCommissionExpenseAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('salesCommissionExpenseAccountCode', tx);
  }

  /**
   * V2.0.0: حساب سرمایه اولیه — طرف حساب اسناد افتتاحیه (موجودی اولیه خزانه/انبار)
   */
  static async getOpeningCapitalAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('openingCapitalAccountCode', tx);
  }

  /**
   * V2.0.0: موجودی مواد اولیه (1401)
   */
  static async getInventoryRawMaterialsAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('inventoryRawMaterialsCode', tx);
  }

  /**
   * V2.0.0: موجودی کالای تولیدشده (1403)
   */
  static async getInventoryFinishedGoodsAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('inventoryFinishedGoodsCode', tx);
  }

  /**
   * V5.0.17 (TD-120): بهای تمام‌شده کالای فروش‌رفته (6001)
   */
  static async getCostOfGoodsSoldAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('costOfGoodsSoldCode', tx);
  }

  /**
   * v8.0.3 (TD-255): کسری و اضافات انبار (7012) — طرف حساب اصلاح موجودی در انبارگردانی و درون‌ریزی اکسل
   */
  static async getInventoryCountDifferenceAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('inventoryCountDifferenceAccountCode', tx);
  }

  /**
   * v8.0.17 (TD-268): درآمد کالای اهدایی (5204) — بستانکار کالای رایگان رسید و خرید که به میانگین موزون وارد انبار می‌شود
   */
  static async getDonatedGoodsIncomeAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('donatedGoodsIncomeAccountCode', tx);
  }

  /**
   * v8.0.114 (TD-413): ضایعات و افت کیفی (6004) — بدهکار سند ضایعات؛ پیش‌تر کد ثابت ۶۰۰۳ (سربار ساخت)
   */
  static async getWasteExpenseAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('wasteExpenseAccountCode', tx);
  }

  /** v11 phase 6.1ث (S2، تصمیم ت۵۲-۳): اختلاف بهای رسید تولید پروژه با کالای در جریان ساخت آن */
  static async getProductionVarianceAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('productionVarianceAccountCode', tx);
  }

  /**
   * v10.0.175 (TD-948): بدهکار حواله‌ای که پروژه ندارد (پیش‌فرض ۶۰۰۳ سربار ساخت و هزینه‌های کارگاه)
   */
  static async getUnassignedConsumptionAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('unassignedConsumptionAccountCode', tx);
  }

  /**
   * V5.0.17 (TD-121): کالای در جریان ساخت (1402)
   */
  static async getWorkInProgressAccount(tx?: DbExecutor): Promise<Account | null> {
    return this.resolveAccount('workInProgressCode', tx);
  }

  /**
   * v11 phase 6.1b (M3, M6): the control accounts (`src/lib/accounting/controlAccounts.ts`) by account id: the ledger
   * account of every live treasury account, the mapped party, payroll, statutory, eidi, advance, cheque and inventory
   * accounts and the accounts under them, and every posting account of the inventory group 14 (the ledger side of the stock
   * health check, `inventoryLedgerValue.ts`). An account in two roles keeps the first kind found, treasury first.
   */
  static async controlAccountsById(tx: DbExecutor): Promise<Map<number, ControlAccountEntry>> {
    const found = new Map<number, ControlAccountEntry>();
    const add = (row: { id: number; code: string | null; name: string | null }, kind: ControlAccountKind) => {
      if (!found.has(row.id)) found.set(row.id, { id: row.id, code: String(row.code ?? ''), name: String(row.name ?? ''), kind });
    };

    const treasury = await tx.select({ id: accounts.id, code: accounts.code, name: accounts.name })
      .from(bankAccounts)
      .innerJoin(accounts, eq(accounts.id, bankAccounts.accountId))
      .where(eq(bankAccounts.isDeleted, 0));
    for (const row of treasury) add(row, 'treasury');

    // one read at a time on a transaction's connection (v10.0.262, OWN-01)
    for (const [concept, kind] of MAPPED_CONTROL_CONCEPTS) {
      const account = await this.resolveAccount(concept, tx);
      if (account) add({ id: account.id, code: account.code, name: account.name }, kind);
    }

    // the posting accounts right under a treasury or mapped account belong to its book (a detailed account under the trade
    // receivables or the wages payable); a posting account is a subsidiary or detailed one, so one level holds them all
    const parentKinds = new Map([...found.values()].map(entry => [entry.id, entry.kind]));
    const children = parentKinds.size === 0 ? [] : await tx.select({ id: accounts.id, code: accounts.code, name: accounts.name, parentId: accounts.parentId })
      .from(accounts)
      .where(and(
        inArray(accounts.parentId, [...parentKinds.keys()]),
        inArray(accounts.level, [...POSTING_ACCOUNT_LEVELS]),
        eq(accounts.isDeleted, 0),
      ));
    for (const child of children) {
      const kind = parentKinds.get(Number(child.parentId));
      if (kind) add(child, kind);
    }

    const inventoryGroup = await tx.select({ id: accounts.id, code: accounts.code, name: accounts.name })
      .from(accounts)
      .where(and(
        like(accounts.code, '14%'),
        inArray(accounts.level, [...POSTING_ACCOUNT_LEVELS]),
        eq(accounts.isDeleted, 0),
        sql`COALESCE(${accounts.isActive}, 1) = 1`,
      ));
    for (const row of inventoryGroup) add(row, 'inventory');
    return found;
  }

  /** the control accounts by code, for the voucher forms (`GET /accounting/control-accounts`) */
  static async listControlAccounts(): Promise<ControlAccountEntry[]> {
    const control = await this.controlAccountsById(orm);
    return [...control.values()].sort((a, b) => a.code.localeCompare(b.code));
  }
}
