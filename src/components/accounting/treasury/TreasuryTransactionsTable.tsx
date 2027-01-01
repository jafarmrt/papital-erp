import React, { useMemo } from 'react';
import {
  Search,
  Download,
  Calendar,
  X,
  Copy,
  Check,
  Paperclip,
  AlertTriangle,
  Link2,
  ChevronRight,
  ChevronLeft,
  ArrowDownLeft,
  ArrowUpRight,
  Unlink,
  FileCheck2,
} from 'lucide-react';
import { codeInText, formatPersianPrice, formatPersianDate, formatPersianNumber, formatPersianCode } from '../../../utils';
import { isRialCurrency, rialDisplayOf } from '../../../lib/rialDisplay';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { PAYMENT_METHOD_LABELS, treasuryMethodLabel, treasuryPartyTypeLabel, type PaymentMethodKey } from '../../../lib/treasury/treasuryExport';
import type { BankAccount, TreasuryTransaction, FinancialAttachment } from '../../../types';
import { personnelPurposeLabel } from '../../../lib/treasury/partyPurpose';
import { canRelinkTreasuryRow } from '../../../lib/treasury/treasuryRelink';
import { canAllocateTreasuryRow } from '../../../lib/treasury/settlementAllocation';
import { settlesForeignBalance, settlingSide } from '../../../lib/treasury/foreignSettlement';
import { ListStateRow } from '../../common/ListState';
import type { ReadState } from '../../../lib/readState';

interface TreasuryTransactionsTableProps {
  transactions: TreasuryTransaction[];
  totalFilteredCount: number;
  /** the read behind the rows */
  read: ReadState;
  bankAccounts: BankAccount[];
  runningBalanceMap: Map<number, number>;
  appCurrency: string;
  searchQuery: string;
  setSearchQuery: (s: string) => void;
  selectedTypeFilter: string;
  setSelectedTypeFilter: (t: string) => void;
  selectedMethodFilter: string;
  setSelectedMethodFilter: (m: string) => void;
  txAccountFilter: string;
  setTxAccountFilter: (a: string) => void;
  dateFromFilter: string;
  setDateFromFilter: (d: string) => void;
  dateToFilter: string;
  setDateToFilter: (d: string) => void;
  txPage: number;
  setTxPage: React.Dispatch<React.SetStateAction<number>>;
  pageSize: number;
  copiedId: string | null;
  onCopy: (text: string, id: string) => void;
  onExportExcel: () => void;
  onViewAttachments: (info: { title: string; attachments: FinancialAttachment[] }) => void;
  /** v11 «افزودن پیوست»: the row's files window (see, add, and remove before approval); without it the files only open */
  onOpenAttachments?: (tx: TreasuryTransaction) => void;
  onVoidTransaction: (tx: TreasuryTransaction) => void;
  /** v12: takes the row's match with the bank's statement off */
  onReleaseMatch?: (tx: TreasuryTransaction) => void;
  /** v9.0.272 (TD-779): جدا کردن دریافت یا پرداخت از سندش («علی‌الحساب») */
  onDetachDocument?: (tx: TreasuryTransaction) => void;
  /** v10.0.123 (TD-1122): انتقال دریافت یا پرداخت به سند فعال دیگر همان طرف حساب */
  onRelinkDocument?: (tx: TreasuryTransaction) => void;
  /** v11 phase 6.1t (M11 / U2): «نشاندن روی فاکتورها» of a customer receipt or supplier payment */
  onAllocateDocuments?: (tx: TreasuryTransaction) => void;
  /** v10.1.32 (D-16): ردیف‌های صورت‌هزینه تنخواه */
  onViewPettyCashLines?: (tx: TreasuryTransaction) => void;
}

export const TreasuryTransactionsTable: React.FC<TreasuryTransactionsTableProps> = React.memo(({
  transactions,
  totalFilteredCount,
  read,
  bankAccounts,
  runningBalanceMap,
  appCurrency,
  searchQuery,
  setSearchQuery,
  selectedTypeFilter,
  setSelectedTypeFilter,
  selectedMethodFilter,
  setSelectedMethodFilter,
  txAccountFilter,
  setTxAccountFilter,
  dateFromFilter,
  setDateFromFilter,
  dateToFilter,
  setDateToFilter,
  txPage,
  setTxPage,
  pageSize,
  copiedId,
  onCopy,
  onExportExcel,
  onViewAttachments,
  onOpenAttachments,
  onVoidTransaction,
  onReleaseMatch,
  onDetachDocument,
  onRelinkDocument,
  onAllocateDocuments,
  onViewPettyCashLines,
}) => {
  const rial = useMemo(() => rialDisplayOf(appCurrency), [appCurrency]);
  const totalPages = Math.max(1, Math.ceil(totalFilteredCount / pageSize));
  // v9.0.102 (TD-509): `transactions` همان صفحه جاری است که سرور برگردانده (شمار کل در totalFilteredCount)
  const pagedTransactions = transactions;

  return (
    <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden">
      {/* Header & Filter Bar */}
      <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-700 flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-slate-900 dark:text-white text-base">
              گردش اسناد دریافت و پرداخت خزانه‌داری
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              نمایش {formatPersianNumber(pagedTransactions.length)} از {formatPersianNumber(totalFilteredCount)} تراکنش منطبق با فیلترها
            </p>
          </div>

          <button
            onClick={onExportExcel}
            className="flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 rounded-xl border border-emerald-200 dark:border-emerald-800/60 transition cursor-pointer self-start sm:self-auto"
          >
            <Download size={14} />
            خروجی اکسل گردش خزانه
          </button>
        </div>

        {/* Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-2">
          {/* Search input */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="جست‌وجو در طرف حساب، شماره، شرح..."
              value={searchQuery}
              onChange={e => { setSearchQuery(e.target.value); setTxPage(1); }}
              className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-600 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
            />
          </div>

          {/* Type filter */}
          <select aria-label="نوع تراکنش"
            value={selectedTypeFilter}
            onChange={e => { setSelectedTypeFilter(e.target.value); setTxPage(1); }}
            className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-600 rounded-xl outline-none"
          >
            <option value="all">همه تراکنش‌ها (دریافت و پرداخت)</option>
            <option value="receipt">فقط دریافت‌ها (واریز/رسید)</option>
            <option value="payment">فقط پرداخت‌ها (اعلام پرداخت)</option>
          </select>

          {/* Method filter */}
          <select aria-label="روش پرداخت"
            value={selectedMethodFilter}
            onChange={e => { setSelectedMethodFilter(e.target.value); setTxPage(1); }}
            className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-600 rounded-xl outline-none"
          >
            <option value="all">همه روش‌های پرداخت</option>
            {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethodKey[]).map(m => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}
          </select>

          {/* Account filter */}
          <select aria-label="حساب یا صندوق"
            value={txAccountFilter}
            onChange={e => { setTxAccountFilter(e.target.value); setTxPage(1); }}
            className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-600 rounded-xl outline-none"
          >
            <option value="all">همه حساب‌ها و صندوق‌ها</option>
            {bankAccounts.map(b => (
              <option key={b.id} value={b.id}>
                {b.title} ({codeInText(b.code)})
              </option>
            ))}
          </select>

          {/* Jalali Date Range */}
          <div className="flex items-center gap-1 bg-slate-50 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-600 rounded-xl px-2 py-1">
            <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <JalaliDateInput ariaLabel="از تاریخ"
              value={dateFromFilter}
              onChange={iso => { setDateFromFilter(iso); setTxPage(1); }}
              calendarPosition="bottom-right"
              placeholder="از تاریخ"
              className="w-full bg-transparent text-[11px] outline-none text-center"
              containerClassName="w-full"
            />
            <span className="text-slate-500 text-xs">تا</span>
            <JalaliDateInput ariaLabel="تا تاریخ"
              value={dateToFilter}
              onChange={iso => { setDateToFilter(iso); setTxPage(1); }}
              calendarPosition="bottom-right"
              placeholder="تا تاریخ"
              className="w-full bg-transparent text-[11px] outline-none text-center"
              containerClassName="w-full"
            />
            {(dateFromFilter || dateToFilter) && (
              <button
                onClick={() => { setDateFromFilter(''); setDateToFilter(''); setTxPage(1); }}
                title="پاکسازی تاریخ"
                className="text-slate-500 hover:text-rose-500 p-1"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Transactions Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-right phone-cards">
          <thead className="bg-slate-50/80 dark:bg-slate-700/50 text-slate-600 dark:text-slate-300 font-semibold border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className="py-3 px-3 text-center">#</th>
              <th className="py-3 px-3">شماره رسید</th>
              <th className="py-3 px-3">تاریخ</th>
              <th className="py-3 px-3">نوع</th>
              <th className="py-3 px-3">طرف حساب</th>
              <th className="py-3 px-3">روش و حساب</th>
              <th className="py-3 px-3">شرح</th>
              <th className="py-3 px-3 text-left">مبلغ ({rial.label})</th>
              {txAccountFilter !== 'all' && (
                <th className="py-3 px-3 text-left">مانده جاری</th>
              )}
              <th className="py-3 px-3 text-center">سند حسابداری</th>
              <th className="py-3 px-3 text-center">ثبت‌کننده</th>
              <th className="py-3 px-3 text-center">عملیات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
            {pagedTransactions.length === 0 ? (
              <ListStateRow colSpan={txAccountFilter !== 'all' ? 12 : 11} read={read} failedTitle="فهرست دریافت و پرداخت از سرور خوانده نشد" empty="هیچ تراکنشی منطبق با فیلترهای جاری یافت نشد." />
            ) : (
              pagedTransactions.map((tx, idx) => {
                const isReceipt = tx.type === 'receipt';
                const isVoided = tx.status === 'voided';
                const runningBal = runningBalanceMap.get(tx.id);

                return (
                  <tr
                    key={tx.id}
                    className={`hover:bg-slate-50/60 dark:hover:bg-slate-700/30 transition ${
                      isVoided ? 'opacity-60 bg-rose-50/20 dark:bg-rose-950/10' : ''
                    }`}
                  >
                    <td className="py-3 px-3 text-center text-slate-500 font-mono text-[11px]" data-phone="hide">
                      {formatPersianNumber((txPage - 1) * pageSize + idx + 1)}
                    </td>

                    {/* Receipt / Tx Number */}
                    <td className="py-3 px-3 font-mono font-bold text-slate-800 dark:text-slate-200" data-phone="title">
                      <div className="flex items-center gap-1">
                        <span>{tx.transactionNumber}</span>
                        <button
                          onClick={() => onCopy(tx.transactionNumber, `tx-${tx.id}`)}
                          className="text-slate-500 hover:text-indigo-600 cursor-pointer"
                          title="کپی شماره تراکنش"
                        >
                          {copiedId === `tx-${tx.id}` ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                        </button>
                      </div>
                    </td>

                    {/* Date */}
                    <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300" data-label="تاریخ">
                      {formatPersianDate(tx.date)}
                    </td>

                    {/* Type & Void Status */}
                    <td className="py-3 px-3" data-label="نوع">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            isReceipt
                              ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                              : 'bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {isReceipt ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />}
                          {isReceipt ? 'دریافت' : 'پرداخت'}
                        </span>
                        {isVoided && (
                          <span className="px-1.5 py-0.5 text-[11px] font-bold rounded bg-rose-200 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200">
                            ابطال‌شده
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Party */}
                    <td className="py-3 px-3" data-label="طرف حساب">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">
                        {tx.partyName || '—'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {treasuryPartyTypeLabel(tx.partyType)}
                        {tx.purpose && <span className="mr-1">({personnelPurposeLabel(tx.purpose)})</span>}
                        {tx.contraAccountName && <span className="mr-1">← {tx.contraAccountName}</span>}
                      </div>
                      {onViewPettyCashLines && (tx.pettyCashLineCount ?? 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => onViewPettyCashLines(tx)}
                          className="mt-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
                        >
                          {`ردیف‌های صورت‌هزینه (${formatPersianNumber(tx.pettyCashLineCount ?? 0)})`}
                        </button>
                      )}
                    </td>

                    {/* Method & Bank */}
                    <td className="py-3 px-3" data-label="روش و حساب">
                      <div className="text-slate-800 dark:text-slate-200 font-medium">
                        {tx.bankAccountTitle || '—'}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {treasuryMethodLabel(tx.method)}
                        {tx.trackingNumber && ` • پیگیری: ${tx.trackingNumber}`}
                      </div>
                      {tx.reconciled === 1 && (
                        <div className="text-[11px] font-bold text-teal-700 dark:text-teal-300 mt-0.5">
                          در بانک دیده شده
                          {onReleaseMatch && (
                            <button type="button" onClick={() => onReleaseMatch(tx)} className="mr-1.5 font-normal text-slate-500 hover:text-rose-600 hover:underline cursor-pointer">برداشتن تطبیق</button>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Description & Attachments */}
                    <td className="py-3 px-3 max-w-[200px]" data-label="شرح">
                      <div className="truncate text-slate-600 dark:text-slate-300 text-[11px]" title={tx.description || undefined}>
                        {tx.description || '—'}
                      </div>
                      {((Array.isArray(tx.attachments) && tx.attachments.length > 0) || onOpenAttachments) && (
                        <button
                          type="button"
                          onClick={() => (onOpenAttachments ? onOpenAttachments(tx) : onViewAttachments({
                            title: `پیوست‌های سند ${tx.transactionNumber}`,
                            attachments: tx.attachments as FinancialAttachment[],
                          }))}
                          className="inline-flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline mt-0.5 font-bold cursor-pointer"
                        >
                          <Paperclip size={10} />
                          {Array.isArray(tx.attachments) && tx.attachments.length > 0 ? `${formatPersianNumber(tx.attachments.length)} فایل پیوست` : 'افزودن پیوست'}
                        </button>
                      )}
                    </td>

                    {/* Amount */}
                    <td className="py-3 px-3 text-left font-mono font-bold" data-label="مبلغ">
                      <span className={isReceipt ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                        {isReceipt ? '+' : '-'}{isRialCurrency(tx.currency) ? rial.number(tx.amount) : formatPersianPrice(tx.amount, String(tx.currency).trim())}
                      </span>
                      {settlesForeignBalance(tx) && (
                        <div className="font-sans text-[11px] text-slate-500 mt-0.5">
                          معادل {formatPersianPrice(tx.settlementAmount, String(tx.settlementCurrency), 4)} با نرخ {rial.money(tx.settlementRate, 'IRR')}
                        </div>
                      )}
                      {!isVoided && (tx.allocatedAmount ?? 0) > 0 && (
                        <div className="font-sans text-[11px] font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">
                          روی فاکتورها: {rial.money(tx.allocatedAmount, settlingSide(tx).currency)}
                        </div>
                      )}
                    </td>

                    {/* Running balance (if single account filtered) */}
                    {txAccountFilter !== 'all' && (
                      <td className="py-3 px-3 text-left font-mono font-bold text-slate-700 dark:text-slate-200" data-label="مانده جاری">
                        {runningBal !== undefined ? (
                          <span className={runningBal >= 0 ? 'text-slate-800 dark:text-slate-200' : 'text-rose-600'}>
                            {rial.money(runningBal, tx.currency)}
                          </span>
                        ) : '—'}
                      </td>
                    )}

                    {/* Accounting Voucher */}
                    <td className="py-3 px-3 text-center" data-label="سند حسابداری">
                      {tx.voucherId ? (
                        <span className="inline-block px-2 py-0.5 text-[11px] font-mono font-bold bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 rounded border border-indigo-200 dark:border-indigo-800/50">
                          سند #{formatPersianCode(tx.voucherId)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500">—</span>
                      )}
                    </td>

                    {/* Creator */}
                    <td className="py-3 px-3 text-center text-slate-500 text-[11px]" data-phone="hide">
                      {tx.creatorName || 'سیستم'}
                    </td>

                    {/* Actions */}
                    {/* v9.0.67 (TD-499، ت۱): ردیف معکوس (ابطال تراکنش دیگر) دکمه ابطال ندارد؛ سرور هم آن را رد می‌کند */}
                    <td className="py-3 px-3 text-center" data-phone="actions">
                      {!isVoided && !(tx.reversalOfId ?? tx.reversal_of_id) ? (
                        <div className="inline-flex items-center gap-1">
                          {/* v9.0.272 (TD-779): دریافت یا پرداخت وصل به سند «علی‌الحساب» می‌شود تا سند باطل‌شدنی شود */}
                          {onDetachDocument && (tx.documentId ?? tx.document_id) && !(tx.payrollId ?? tx.payroll_id) ? (
                            <button
                              onClick={() => onDetachDocument(tx)}
                              title="جدا کردن از سند (علی‌الحساب)"
                              aria-label="جدا کردن از سند (علی‌الحساب)"
                              className="p-1.5 text-slate-500 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg transition cursor-pointer"
                            >
                              <Unlink size={14} />
                            </button>
                          ) : null}
                          {onAllocateDocuments && canAllocateTreasuryRow({
                            type: tx.type, partyType: tx.partyType ?? tx.party_type, status: tx.status,
                            reversalOfId: tx.reversalOfId ?? tx.reversal_of_id, payrollId: tx.payrollId ?? tx.payroll_id,
                          }) ? (
                            <button
                              onClick={() => onAllocateDocuments(tx)}
                              title="نشاندن روی فاکتورها"
                              aria-label="نشاندن روی فاکتورها"
                              className="p-1.5 text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg transition cursor-pointer"
                            >
                              <FileCheck2 size={14} />
                            </button>
                          ) : null}
                          {/* a row with parts is changed from «نشاندن روی فاکتورها»; the server refuses the move (409) */}
                          {onRelinkDocument && !((tx.allocatedAmount ?? 0) > 0) && canRelinkTreasuryRow({
                            type: tx.type, partyType: tx.partyType ?? tx.party_type, status: tx.status, settlementCurrency: tx.settlementCurrency,
                            reversalOfId: tx.reversalOfId ?? tx.reversal_of_id, payrollId: tx.payrollId ?? tx.payroll_id,
                          }) ? (
                            <button
                              onClick={() => onRelinkDocument(tx)}
                              title="انتقال به سند دیگر"
                              aria-label="انتقال به سند دیگر"
                              className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-lg transition cursor-pointer"
                            >
                              <Link2 size={14} />
                            </button>
                          ) : null}
                          <button
                            onClick={() => onVoidTransaction(tx)}
                            title="ابطال تراکنش و ثبت سند معکوس"
                            className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition cursor-pointer"
                          >
                            <AlertTriangle size={14} />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-500 font-mono">—</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {totalPages > 1 && (
        <div className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs text-slate-500">
          <div>
            صفحه <span className="font-bold text-slate-800 dark:text-slate-200">{formatPersianNumber(txPage)}</span> از{' '}
            <span className="font-bold text-slate-800 dark:text-slate-200">{formatPersianNumber(totalPages)}</span>
          </div>

          <div className="flex items-center gap-1">
            <button aria-label="صفحه قبل"
              onClick={() => setTxPage(p => Math.max(1, p - 1))}
              disabled={txPage === 1}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight size={15} />
            </button>
            <button aria-label="صفحه بعد"
              onClick={() => setTxPage(p => Math.min(totalPages, p + 1))}
              disabled={txPage === totalPages}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft size={15} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

TreasuryTransactionsTable.displayName = 'TreasuryTransactionsTable';
