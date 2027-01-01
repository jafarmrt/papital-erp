/**
 * v9.0.199 (TD-550، B03-08): مفهوم‌های نگاشت حساب سندهای خودکار، مشترک سرور (اعتبارسنجی ذخیره و بررسی سلامت) و
 * صفحه نگاشت. هر مفهوم فقط به حساب قابل ثبت (`postingAccount.ts`) از نوع‌های همان مفهوم نگاشت می‌شود؛ پیش‌تر هر کدی
 * ذخیره می‌شد و «۵۰۰۱ درآمد» به جای موجودی مواد اولیه پذیرفته شد.
 */

export type AccountTypeCode = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense' | 'cost_of_sales';

export interface AccountMappingConcept {
  key: string;
  label: string;
  description: string;
  defaultCode: string;
  accountTypes: readonly AccountTypeCode[];
}

const ASSET = ['asset'] as const;
const LIABILITY = ['liability'] as const;
const EQUITY = ['equity'] as const;
const REVENUE = ['revenue'] as const;
const EXPENSE = ['cost_of_sales', 'expense'] as const;
const PROFIT_AND_LOSS = ['revenue', 'cost_of_sales', 'expense'] as const;

export const ACCOUNT_MAPPING_CONCEPTS = [
  { key: 'tradeReceivablesAccountCode', label: 'حساب‌های دریافتنی تجاری', description: 'طرف حساب فروش، دریافت وجه از مشتری و چک دریافتی', defaultCode: '1201', accountTypes: ASSET },
  { key: 'tradePayablesAccountCode', label: 'حساب‌های پرداختنی تجاری', description: 'طرف حساب خرید، پرداخت وجه به تأمین‌کننده و چک پرداختی', defaultCode: '3001', accountTypes: LIABILITY },
  { key: 'wagesPayableAccountCode', label: 'حقوق و دستمزد پرداختنی', description: 'فیش حقوق، پرداخت حقوق و دریافت وجه از پرسنل', defaultCode: '3201', accountTypes: LIABILITY },
  // v9.0.286 (TD-554، تصمیم ت۶ الف): پیش‌فرض ۳۲۰۵؛ پیش‌تر ۳۲۰۲ «پیش‌دریافت‌ها از مشتریان» بود
  { key: 'employeeDeductionsPayableAccountCode', label: 'سایر کسورات حقوق پرداختنی', description: '«سایر کسورات» فیش حقوق، مانند قسط وام و جریمه', defaultCode: '3205', accountTypes: LIABILITY },
  // v10.0.210 (TD-1087، طرح حقوق §۳.۳ بند ۴): بیمه سهم کارگر و کارفرما، مالیات حقوق و هزینه سهم کارفرما
  { key: 'insurancePayableAccountCode', label: 'بیمه پرداختنی', description: 'بیمه سهم کارگر و سهم کارفرما در فیش حقوق، تا پرداخت به تأمین اجتماعی', defaultCode: '3204', accountTypes: LIABILITY },
  { key: 'payrollTaxPayableAccountCode', label: 'مالیات حقوق پرداختنی', description: 'مالیات حقوق کسرشده در فیش، تا پرداخت به امور مالیاتی', defaultCode: '3206', accountTypes: LIABILITY },
  { key: 'employerInsuranceExpenseAccountCode', label: 'هزینه بیمه سهم کارفرما', description: 'سهم کارفرمای بیمه در فیش حقوق', defaultCode: '7013', accountTypes: EXPENSE },
  // v10.0.222 (TD-1089، طرح حقوق §۳.۸): سهم عیدی فیش‌ها و فیش عیدی
  { key: 'eidiPayableAccountCode', label: 'عیدی پرداختنی', description: 'سهم عیدی انباشته فیش‌های حقوق، تا پرداخت با «فیش عیدی»', defaultCode: '3207', accountTypes: LIABILITY },
  // v11 (the 1405 replay, tool 4): each colleague's running account, either side: their out-of-pocket expenses, petty cash in hand, paybacks
  { key: 'colleagueCurrentAccountCode', label: 'حساب جاری همکاران', description: 'هزینه‌ای که همکار از جیب داده (بستانکار) و تنخواه یا بازپرداختی که به او داده می‌شود (بدهکار)، با تفصیلی همان همکار', defaultCode: '3208', accountTypes: LIABILITY },
  // v12 colleague sales: a partner's purchases (and later their receipts and payments), with the partner's personnel detail
  { key: 'partnersCurrentAccountCode', label: 'حساب جاری شرکا', description: 'فاکتور فروش به شریکی که طرف حسابش به پرسنل وصل است (بدهکار)، با تفصیلی همان شریک', defaultCode: '4101', accountTypes: EQUITY },
  // v12 colleague sales part B2 (owner's decision of 7 Azar 1405): the rial difference of a partner's euro receipt or payment
  // against the average rate of their open euro balance on 4101
  { key: 'fxGainAccountCode', label: 'سود تسعیر ارز', description: 'فرق ریالی تسویهٔ ارزی مشتری، تأمین‌کننده یا شریک با نرخ میانگین ماندهٔ ارزی همان طرف حساب، وقتی به سود شرکت است', defaultCode: '5201', accountTypes: REVENUE },
  { key: 'fxLossAccountCode', label: 'زیان تسعیر ارز', description: 'همان فرق، وقتی به زیان شرکت است', defaultCode: '7008', accountTypes: EXPENSE },
  { key: 'eidiExpenseAccountCode', label: 'هزینه عیدی و پاداش', description: 'سهم عیدی هر فیش حقوق و عیدی سالانه‌ای که انباشته نشده است', defaultCode: '7014', accountTypes: EXPENSE },
  // v12 evaluation: what a seller earns on their invoices, paid with the payslip
  { key: 'salesCommissionExpenseAccountCode', label: 'هزینه پورسانت فروش', description: 'پورسانت فروشنده در فیش حقوق', defaultCode: '7017', accountTypes: EXPENSE },
  // v12: fixed assets; the accounts of each group of assets are in the group itself
  { key: 'depreciationExpenseAccountCode', label: 'هزینه استهلاک', description: 'سند ماهانه استهلاک دارایی‌های ثابت', defaultCode: '7015', accountTypes: EXPENSE },
  { key: 'assetDisposalGainAccountCode', label: 'سود فروش دارایی ثابت', description: 'فروش دارایی ثابت به بیش از ارزش باقی‌مانده آن', defaultCode: '5205', accountTypes: REVENUE },
  { key: 'assetDisposalLossAccountCode', label: 'زیان فروش و کنار گذاشتن دارایی ثابت', description: 'فروش دارایی ثابت به کمتر از ارزش باقی‌مانده آن، یا کنار گذاشتن آن', defaultCode: '7016', accountTypes: EXPENSE },
  { key: 'chequeReceivableAccountCode', label: 'اسناد دریافتنی نزد صندوق', description: 'ثبت چک دریافتی و بازگشت آن از جریان وصول', defaultCode: '1101', accountTypes: ASSET },
  { key: 'chequeInCollectionAccountCode', label: 'اسناد در جریان وصول', description: 'فرستادن چک به بانک برای وصول، تا پاس یا برگشت', defaultCode: '1102', accountTypes: ASSET },
  { key: 'chequeProtestAccountCode', label: 'اسناد واخواستی', description: 'برگشت چک دریافتی', defaultCode: '1103', accountTypes: ASSET },
  { key: 'chequePayableAccountCode', label: 'اسناد پرداختنی تجاری', description: 'صدور چک پرداختی و پاس شدن آن', defaultCode: '3101', accountTypes: LIABILITY },
  { key: 'employeeAdvanceAccountCode', label: 'مساعده و وام پرسنل', description: 'پرداخت مساعده و وام به پرسنل تا کسر از حقوق', defaultCode: '1301', accountTypes: ASSET },
  { key: 'salesRevenueAccountCode', label: 'درآمد فروش', description: 'سند خودکار فاکتور فروش قطعی', defaultCode: '5001', accountTypes: REVENUE },
  { key: 'salesDiscountAccountCode', label: 'تخفیف فروش', description: 'تخفیف ردیف‌های فاکتور فروش', defaultCode: '5102', accountTypes: REVENUE },
  { key: 'serviceRevenueAccountCode', label: 'درآمد حمل و خدمات', description: 'هزینه ارسال و کارمزد فاکتور فروش', defaultCode: '5004', accountTypes: REVENUE },
  { key: 'salesVatPayableAccountCode', label: 'مالیات بر ارزش افزوده', description: 'بستانکار مالیات بر ارزش افزوده در سند فروش', defaultCode: '3203', accountTypes: LIABILITY },
  { key: 'inventoryRawMaterialsCode', label: 'موجودی مواد اولیه', description: 'رسید و خرید مواد اولیه و حواله به تولید', defaultCode: '1401', accountTypes: ASSET },
  { key: 'workInProgressCode', label: 'کالای در جریان ساخت', description: 'تخصیص مواد به پروژه و رسید تولید', defaultCode: '1402', accountTypes: ASSET },
  { key: 'inventoryFinishedGoodsCode', label: 'موجودی کالای ساخته‌شده', description: 'رسید تولید و فروش کالای ساخته‌شده', defaultCode: '1403', accountTypes: ASSET },
  { key: 'inventoryCountDifferenceAccountCode', label: 'کسری و اضافات انبار', description: 'انبارگردانی، اصلاح موجودی از اکسل و اصلاح میانگین موزون بها', defaultCode: '7012', accountTypes: PROFIT_AND_LOSS },
  { key: 'donatedGoodsIncomeAccountCode', label: 'درآمد کالای اهدایی', description: 'کالای رایگان رسید و فاکتور خرید که به میانگین موزون بها وارد انبار می‌شود', defaultCode: '5204', accountTypes: REVENUE },
  { key: 'costOfGoodsSoldCode', label: 'بهای تمام‌شده کالای فروش‌رفته', description: 'بهای تمام‌شده فروش و برگشت از فروش', defaultCode: '6001', accountTypes: EXPENSE },
  { key: 'wasteExpenseAccountCode', label: 'ضایعات و افت کیفی', description: 'سند خودکار ضایعات انبار به بهای کاردکس', defaultCode: '6004', accountTypes: EXPENSE },
  // v11 phase 6.1ث (S2، تصمیم ت۵۲-۳): رسید تولید پروژه کالای در جریان ساخت را به بهای واقعی می‌بندد و اختلاف بهای واردشده اینجا می‌رود
  { key: 'productionVarianceAccountCode', label: 'اختلاف بهای تولید', description: 'اختلاف بهای رسید تولید پروژه با کالای در جریان ساخت آن (بهای واردشده با دلیل یا گرد کردن)', defaultCode: '6005', accountTypes: PROFIT_AND_LOSS },
  // v10.0.175 (TD-948، تصمیم ت۴ ب فاز ۵): حواله بی پروژه دیگر به کالای در جریان ساخت (۱۴۰۲) نمی‌رود
  { key: 'unassignedConsumptionAccountCode', label: 'مصرف مواد بی پروژه', description: 'حواله خروج از انبار که به هیچ پروژه‌ای پیوند ندارد، و بستانکار رسید تولید بی پروژه', defaultCode: '6003', accountTypes: EXPENSE },
  { key: 'directProductionWagesAccountCode', label: 'دستمزد مستقیم تولید', description: 'کارکرد قطعه‌کاری در فیش حقوق', defaultCode: '6002', accountTypes: EXPENSE },
  { key: 'fixedSalaryExpenseAccountCode', label: 'هزینه حقوق ثابت', description: 'بخش حقوق ثابت فیش حقوق', defaultCode: '6003', accountTypes: EXPENSE },
  { key: 'summaryProfitLossCode', label: 'خلاصه سود و زیان', description: 'بستن حساب‌های موقت در پایان سال مالی', defaultCode: '4301', accountTypes: EQUITY },
  { key: 'retainedEarningsCode', label: 'سود (زیان) انباشته', description: 'انتقال نتیجه سال مالی', defaultCode: '4201', accountTypes: EQUITY },
  { key: 'closingBalanceAccountCode', label: 'تراز اختتامیه و افتتاحیه', description: 'سند اختتامیه و افتتاحیه ترازنامه', defaultCode: '4401', accountTypes: EQUITY },
  { key: 'openingCapitalAccountCode', label: 'سرمایه اولیه', description: 'طرف حساب اسناد افتتاحیه موجودی خزانه و انبار', defaultCode: '4001', accountTypes: EQUITY },
] as const satisfies readonly AccountMappingConcept[];

export type AccountMappingKey = (typeof ACCOUNT_MAPPING_CONCEPTS)[number]['key'];

export const ACCOUNT_TYPE_LABELS: Record<AccountTypeCode, string> = {
  asset: 'دارایی',
  liability: 'بدهی',
  equity: 'حقوق صاحبان سرمایه',
  revenue: 'درآمد',
  expense: 'هزینه',
  cost_of_sales: 'بهای تمام‌شده',
};

export function accountMappingConcept(key: string): AccountMappingConcept | undefined {
  return (ACCOUNT_MAPPING_CONCEPTS as readonly AccountMappingConcept[]).find(c => c.key === key);
}

/** نوع حساب با مفهوم سازگار است؟ */
export function accountTypeFitsConcept(concept: AccountMappingConcept, accountType: string | null | undefined): boolean {
  return (concept.accountTypes as readonly string[]).includes(String(accountType ?? ''));
}

/** نوع‌های پذیرفته یک مفهوم به فارسی («دارایی» یا «بهای تمام‌شده / هزینه») */
export function conceptAccountTypesText(concept: AccountMappingConcept): string {
  return concept.accountTypes.map(t => ACCOUNT_TYPE_LABELS[t]).join(' / ');
}
