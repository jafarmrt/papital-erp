import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { errorMessageOf, formatPersianNumber, safeExtractArray } from '../../utils';
import type { BankAccount, BankAccountOption, BankReconciliationReport, TreasuryTransaction } from '../../types';
import { ACCOUNTING_LIST_QUERY_OPTIONS, fetchAccountingList, silentMutationError, type AccountingListQueryOptions } from './accountingQueryConfig';
import { invalidateAfterReconciliation, invalidateAfterTreasuryChange } from './accountingInvalidation';
import { useOnDemandReport, type OnDemandReportSpec } from './useOnDemandReport';
import type { TreasuryRelinkOption } from '../../lib/treasury/treasuryRelink';
import type { PurchaseAdvance } from '../../lib/treasury/purchaseAdvance';
import type { CashFlowReport } from '../../lib/treasury/cashFlowReport';
import type { BankBookBalance, BankMatchLine, ReconcilableCheque } from '../../lib/treasury/reconcilableCheque';
import type { StatutoryRemittanceKind, StatutoryRemittanceOptions } from '../../lib/treasury/statutoryRemittance';
import { isRecordConflict } from '../../lib/recordVersion';

/**
 * خزانه‌داری: حساب‌های بانکی و تراکنش‌های خزانه با useQuery؛ حساب بانکی، دریافت/پرداخت، ابطال، انتقال بین‌بانکی،
 * آشتی‌سنجی و همگام‌سازی مانده‌ها با useMutation (همان آدرس‌ها، بدنه‌ها و پیام‌های صفحه پیشین).
 */

/** بدنه فرم‌های خزانه (همان داده مودال‌های حساب بانکی، تراکنش و انتقال) */
export type TreasuryPayload = object;

export function useBankAccountsQuery({ enabled = true }: AccountingListQueryOptions = {}) {
  return useQuery<BankAccount[]>({
    queryKey: QUERY_KEYS.accounting.bankAccounts(),
    queryFn: ({ signal }) => fetchAccountingList<BankAccount>('/accounting/bank-accounts', signal, 'bank accounts'),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
    enabled,
  });
}

/** v9.0.97 (TD-505، ت۷): فهرست انتخاب حساب‌های خزانه (بی شماره حساب و مانده) برای دفتر چک */
export function useBankAccountOptionsQuery({ enabled = true, readOnEveryOpening = false }: AccountingListQueryOptions = {}) {
  return useQuery<BankAccountOption[]>({
    queryKey: QUERY_KEYS.accounting.bankAccountOptions(),
    queryFn: ({ signal }) => fetchAccountingList<BankAccountOption>('/accounting/bank-accounts/options', signal, 'bank account options'),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
    ...(readOnEveryOpening ? { staleTime: 0, networkMode: 'always' as const } : {}),
    enabled,
  });
}

/** v12 request 18: the supplier payments made before their goods that still have money on account */
export function usePurchaseAdvancesQuery() {
  return useQuery<PurchaseAdvance[]>({
    queryKey: QUERY_KEYS.accounting.purchaseAdvances(),
    queryFn: ({ signal }) => fetchAccountingList<PurchaseAdvance>('/accounting/treasury/purchase-advances', signal, 'purchase advances'),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
  });
}

/** فیلترهای جدول خزانه؛ مقدار «all» یا خالی یعنی بی‌فیلتر */
export interface TreasuryListFilters {
  type: string;
  method: string;
  bankAccountId: string;
  startDate: string;
  endDate: string;
  q: string;
}

export interface TreasuryTransactionPage {
  data: TreasuryTransaction[];
  total: number;
  page: number;
  limit: number;
}

function treasuryListParams(filters: TreasuryListFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.type && filters.type !== 'all') params.set('type', filters.type);
  if (filters.method && filters.method !== 'all') params.set('method', filters.method);
  if (filters.bankAccountId && filters.bankAccountId !== 'all') params.set('bankAccountId', filters.bankAccountId);
  if (filters.startDate) params.set('startDate', filters.startDate);
  if (filters.endDate) params.set('endDate', filters.endDate);
  if (filters.q.trim()) params.set('q', filters.q.trim());
  return params;
}

/**
 * v9.0.102 (TD-509، B04-13): جدول خزانه فقط صفحه جاری را از سرور می‌خواند (فیلتر، شمار کل و مانده جاری در سرور)؛ پیش‌تر
 * با هر باز شدن صفحه کل فهرست (۲۰٬۰۰۰ ردیف، ۱۵٫۸۸ MB) خوانده و در مرورگر فیلتر می‌شد.
 */
export function useTreasuryTransactionPageQuery(filters: TreasuryListFilters, page: number, limit: number) {
  return useQuery<TreasuryTransactionPage>({
    queryKey: [...QUERY_KEYS.accounting.treasuryTransactions(), 'page', filters, page, limit],
    queryFn: async ({ signal }) => {
      const params = treasuryListParams(filters);
      params.set('page', String(page));
      params.set('limit', String(limit));
      const res = await fetchJson<unknown>(`/accounting/treasury?${params.toString()}`, { signal });
      const body = res as Partial<TreasuryTransactionPage> | null;
      const data = Array.isArray(body?.data) ? body.data : (Array.isArray(res) ? res as TreasuryTransaction[] : []);
      return { data, total: Number(body?.total ?? data.length) || 0, page, limit };
    },
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
    placeholderData: keepPreviousData,
  });
}

/** همه تراکنش‌های منطبق با فیلترها (خروجی اکسل جدول خزانه) */
export async function fetchTreasuryTransactions(filters: TreasuryListFilters): Promise<TreasuryTransaction[]> {
  const params = treasuryListParams(filters).toString();
  return safeExtractArray<TreasuryTransaction>(await fetchJson<unknown>(`/accounting/treasury${params ? `?${params}` : ''}`));
}

/**
 * v11 phase 6.1ch (M13): the treasury rows of one account within a statement's days (`statementCandidateRange`), the
 * candidates of a bank statement's matching. The reconciliation window reads them when a statement is processed; before,
 * it read every row of the account as soon as it opened. Without a range (no date in the statement could be read) every
 * row of the account is read, as before.
 */
export function bankReconcileCandidatesQuery(bankAccountId: number, range: { startDate: string; endDate: string; matchedFrom: string; matchedTo: string } | null) {
  const params = new URLSearchParams({ bankAccountId: String(bankAccountId) });
  for (const [name, day] of Object.entries(range ?? {})) params.set(name, day);
  return queryOptions<TreasuryTransaction[]>({
    queryKey: [...QUERY_KEYS.accounting.treasuryTransactions(), 'bank', bankAccountId, range],
    queryFn: ({ signal }) => fetchAccountingList<TreasuryTransaction>(`/accounting/treasury?${params.toString()}`, signal, 'bank treasury transactions'),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
  });
}

/** v10.0.254 (TD-971): چک‌های وصول‌شده حساب، نامزد تطبیق صورت‌حساب */
export function useBankReconcileChequesQuery(bankAccountId: number | null) {
  return useQuery<ReconcilableCheque[]>({
    queryKey: [...QUERY_KEYS.accounting.treasury(), 'reconcile-cheques', bankAccountId],
    queryFn: ({ signal }) => fetchAccountingList<ReconcilableCheque>(`/accounting/treasury/reconcile-cheques?bankAccountId=${bankAccountId}`, signal, 'bank reconcile cheques'),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
    enabled: bankAccountId !== null,
  });
}

/** v12: the account's balance in the program at the end of a day, beside the closing balance of the bank's statement */
export function useBankBookBalanceQuery(bankAccountId: number | null, asOf: string | null) {
  return useQuery<BankBookBalance>({
    queryKey: [...QUERY_KEYS.accounting.treasury(), 'reconcile-balance', bankAccountId, asOf],
    queryFn: ({ signal }) => fetchJson<BankBookBalance>(`/accounting/treasury/reconcile-balance?bankAccountId=${bankAccountId}&asOf=${asOf}`, { signal }),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
    enabled: bankAccountId !== null && asOf !== null,
  });
}

/** v9.0.82 (TD-507): سرفصل‌های مجاز طرف مقابل «متفرقه» و «سایر» پرسنل؛ فقط وقتی فرم آن را لازم دارد خوانده می‌شود */
export interface ContraAccountOption {
  id: number;
  code: string;
  name: string;
  accountType: string;
}

export function useContraAccountsQuery(enabled: boolean) {
  return useQuery<ContraAccountOption[]>({
    queryKey: QUERY_KEYS.accounting.contraAccounts(),
    queryFn: ({ signal }) => fetchAccountingList<ContraAccountOption>('/accounting/treasury/contra-accounts', signal, 'contra accounts'),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
    enabled,
  });
}

/**
 * 10.3 (ARCH review finding 3): who has approved insurance or tax in a Jalali month and what each still owes, for the
 * statutory remittance form (`GET /accounting/treasury/statutory-remittance/options`); read again on every opening
 */
export function useStatutoryRemittanceOptionsQuery(kind: StatutoryRemittanceKind, year: number, month: number) {
  return useQuery<StatutoryRemittanceOptions>({
    queryKey: QUERY_KEYS.accounting.statutoryRemittanceOptions(kind, year, month),
    queryFn: ({ signal }) => fetchJson<StatutoryRemittanceOptions>(`/accounting/treasury/statutory-remittance/options?kind=${kind}&year=${year}&month=${month}`, { signal }),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
    staleTime: 0,
  });
}

export interface ReconcileVariables {
  bankAccountId: number;
  txIds: number[];
  /** v10.0.254 (TD-971): چک‌های وصول‌شده همین حساب */
  chequeIds?: number[];
  batch: string;
  reconciled: boolean;
  /** v12: the statement line of each new match */
  lines?: BankMatchLine[];
}

// v8.0.74 (TD-340، تصمیم مالک محصول): مانده از تراکنش‌ها ساخته می‌شود و اختلاف با دفتر کل فقط گزارش می‌شود
function notifyBankSync(report: BankReconciliationReport): void {
  const { syncedCount, discrepantCount } = report;
  // v10.1.63 (OBS-PR-11): an account that only waits for its draft vouchers is named apart, not as a discrepancy
  const pending = report.pendingApprovalCount ?? 0;
  const pendingNote = pending > 0 ? ` ${formatPersianNumber(pending)} حساب فقط در انتظار تأیید سند است.` : '';
  if (discrepantCount === 0) {
    toast.success(`مانده ${formatPersianNumber(syncedCount)} حساب بانکی و صندوق از تراکنش‌ها ساخته شد و با دفتر کل یکی است.${pendingNote}`);
  } else {
    toast(`مانده حساب‌ها از تراکنش‌ها ساخته شد: ${formatPersianNumber(syncedCount)} حساب با دفتر کل یکی است و ${formatPersianNumber(discrepantCount)} حساب با دفتر کل اختلاف دارد (فقط گزارش شد).${pendingNote}`, {
      icon: '⚠️',
      duration: 5000,
    });
  }
}

export function useTreasuryMutations() {
  const queryClient = useQueryClient();
  const onSuccess = () => { void invalidateAfterTreasuryChange(queryClient); };
  const common = { onSuccess, onError: silentMutationError };

  const createBankAccount = useMutation<unknown, unknown, TreasuryPayload>({
    mutationFn: (data) => fetchJson('/accounting/bank-accounts', { method: 'POST', body: JSON.stringify(data) }),
    ...common,
  });

  const updateBankAccount = useMutation<unknown, unknown, { id: number; data: TreasuryPayload }>({
    mutationFn: ({ id, data }) => fetchJson(`/accounting/bank-accounts/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    onSuccess,
    onError: (err) => {
      if (isRecordConflict(err)) void onSuccess();
    },
  });

  const deleteBankAccount = useMutation<unknown, unknown, number>({
    mutationFn: (id) => fetchJson(`/accounting/bank-accounts/${id}`, { method: 'DELETE' }),
    ...common,
  });

  const createTransaction = useMutation<unknown, unknown, TreasuryPayload>({
    mutationFn: (data) => fetchJson('/accounting/treasury', { method: 'POST', body: JSON.stringify(data) }),
    ...common,
  });

  // V1.4.0: ابطال تراکنش خزانه با سند معکوس
  const voidTransaction = useMutation<unknown, unknown, { id: number; reason: string; confirmMatched?: boolean }>({
    mutationFn: ({ id, reason, confirmMatched }) => fetchJson(`/accounting/treasury/${id}/void`, { method: 'POST', body: JSON.stringify({ reason, confirmMatched }) }),
    ...common,
  });

  // V1.5.0: انتقال بین‌بانکی
  const createTransfer = useMutation<unknown, unknown, TreasuryPayload>({
    mutationFn: (data) => fetchJson('/accounting/treasury/transfer', { method: 'POST', body: JSON.stringify(data) }),
    ...common,
  });

  // V1.6.0: ثبت گروهی آشتی‌سنجی بانکی
  const reconcileTransactions = useMutation<unknown, unknown, ReconcileVariables>({
    mutationFn: ({ bankAccountId, txIds, chequeIds, batch, reconciled, lines }) => fetchJson('/accounting/treasury/reconcile', {
      method: 'POST',
      body: JSON.stringify({ bankAccountId, txIds, chequeIds: chequeIds ?? [], batch, reconciled, lines }),
    }),
    onSuccess: () => { void invalidateAfterReconciliation(queryClient); },
    onError: silentMutationError,
  });

  // همگام‌سازی مانده حساب‌های بانکی با دفاتر؛ پیام نتیجه/خطا همین‌جا اعلام می‌شود (مثل قبل)
  const syncAndReconcileBanks = useMutation<{ report?: BankReconciliationReport } | null, unknown, void>({
    mutationFn: () => fetchJson<{ report?: BankReconciliationReport } | null>('/accounting/bank-accounts/sync-reconcile', {
      method: 'POST',
    }),
    onSuccess: (res) => {
      if (res?.report) notifyBankSync(res.report);
      onSuccess();
    },
    onError: (err: unknown) => {
      console.error('Error syncing banks:', err);
      toast.error(errorMessageOf(err) || 'خطا در همگام‌سازی مانده حساب‌های بانکی');
    },
  });

  return {
    createBankAccount,
    updateBankAccount,
    deleteBankAccount,
    createTransaction,
    voidTransaction,
    createTransfer,
    reconcileTransactions,
    syncAndReconcileBanks,
  };
}

/**
 * v9.0.272 (TD-779، ت۴ الف): جدا کردن دریافت یا پرداخت از سندش («علی‌الحساب»)؛ فاکتوری که دریافت زنده دارد باطل نمی‌شود
 * و این راه کاربر برای ابطال آن است. فهرست خزانه و وضعیت تسویه اسناد تازه می‌شوند.
 */
export function useTreasuryDocumentDetach() {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, number>({
    mutationFn: (id) => fetchJson(`/accounting/treasury/${id}/document`, { method: 'PUT', body: JSON.stringify({ documentId: null }) }),
    onSuccess: () => {
      void invalidateAfterTreasuryChange(queryClient);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.documents.all });
    },
    onError: silentMutationError,
  });
}

export interface CashFlowParams {
  startDate?: string;
  endDate?: string;
}

// V1.6.0: گزارش جریان نقدی (مودال خزانه)
const CASH_FLOW_REPORT: OnDemandReportSpec<CashFlowParams, CashFlowReport | null> = {
  key: (p) => QUERY_KEYS.accounting.report('cash-flow', p),
  idleKey: QUERY_KEYS.accounting.report('cash-flow', { idle: true }),
  url: ({ startDate, endDate }) => {
    const q = new URLSearchParams();
    if (startDate) q.append('startDate', startDate);
    if (endDate) q.append('endDate', endDate);
    return `/accounting/reports/cash-flow?${q.toString()}`;
  },
  parse: (res) => (res ?? null) as CashFlowReport | null,
  errorText: 'دریافت گزارش جریان نقدینگی انجام نشد',
};

export function useCashFlowReport() {
  return useOnDemandReport(CASH_FLOW_REPORT);
}


/** v10.0.123 (TD-1122): سندهایی که ردیف خزانه به آن‌ها منتقل می‌شود؛ فقط وقتی پنجره باز است خوانده می‌شود */
export function useTreasuryRelinkOptionsQuery(id: number | null) {
  return useQuery<TreasuryRelinkOption[]>({
    queryKey: QUERY_KEYS.accounting.treasuryRelinkOptions(id ?? 0),
    queryFn: ({ signal }) => fetchJson(`/accounting/treasury/${id}/document-options`, { signal }).then(r => safeExtractArray<TreasuryRelinkOption>(r)),
    enabled: id !== null,
    staleTime: 0,
  });
}

/** v10.0.123 (TD-1122): انتقال دریافت یا پرداخت به سند فعال دیگر هم‌طرف (همان مسیر TD-779) */
export function useTreasuryDocumentRelink() {
  const queryClient = useQueryClient();
  return useMutation<unknown, unknown, { id: number; documentId: number }>({
    mutationFn: ({ id, documentId }) => fetchJson(`/accounting/treasury/${id}/document`, { method: 'PUT', body: JSON.stringify({ documentId }) }),
    onSuccess: () => {
      void invalidateAfterTreasuryChange(queryClient);
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.documents.all });
    },
    onError: silentMutationError,
  });
}
