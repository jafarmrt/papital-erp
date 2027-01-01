import React, { useState, useMemo } from 'react';
import { Scale, ArrowRightLeft, Trash2 } from 'lucide-react';
import { formatPersianPrice, formatCurrencyLabel, formatPersianNumber } from '../../utils';
import { AccountSearchSelect } from './AccountSearchSelect';
import { CostCenterSelect } from './CostCenterSelect';
import { VoucherRowCurrencyCell } from './VoucherCurrencyInputs';
import { voucherFormBalance, voucherRowCurrencyRate, type VoucherHeaderCurrency } from '../../lib/accounting/voucherFormCurrency';
import { FinancialAmountInput } from '../common/FinancialAmountInput';
import { VoucherDetailedPicker } from './VoucherDetailedPicker';
import type { VoucherDetailedType } from '../../lib/accounting/voucherDetailedTypes';
import type { Account } from '../../types';
import { rowKeyOf, type KeyedRow } from '../../lib/rowKey';
import { amountDecimalsOf } from '../../lib/currencyScale';

export interface VoucherItemDraft extends KeyedRow {
  id?: number;
  accountId: number | '';
  /** v9.0.193 (TD-569): همان نوع‌های سرور؛ `custom` قدیمی «متفرقه» (`other`) است */
  detailedType: VoucherDetailedType;
  detailedId: number | null;
  detailedName: string;
  debit: number;
  credit: number;
  description: string;
  /** v12: the part of the business an expense row was for */
  costCenterId?: number | null;
  /** v9.0.191 (TD-564): خالی = ارز سند */
  currency?: string;
  /** v9.0.191 (TD-564): خالی = نرخ ارز سند */
  exchangeRate?: number | string | '';
}

interface VoucherItemsTableProps {
  items: VoucherItemDraft[];
  selectableAccounts: Account[];
  customers: Array<{ id: number; name: string; partyType?: string; city?: string; supplierCategory?: string }>;
  personnelList: Array<{ id: number; firstName?: string; lastName?: string; fullName?: string; username?: string }>;
  /** v9.0.191 (TD-564): ارز و نرخ سند؛ ردیف بی ارز و نرخ از آن پیروی می‌کند */
  header: VoucherHeaderCurrency;
  updateItem: (index: number, patch: Partial<VoucherItemDraft>) => void;
  addRow: () => void;
  removeRow: (index: number) => void;
  handleAutoBalanceRow: (index: number) => void;
  handleSwapDebitCredit: (index: number) => void;
  rowRefs: React.MutableRefObject<Array<{
    accountRef?: React.RefObject<any>;
    detailedTypeRef?: React.RefObject<any>;
    detailedSelectRef?: React.RefObject<any>;
    descRef?: React.RefObject<any>;
    debitRef?: React.RefObject<any>;
    creditRef?: React.RefObject<any>;
  } | null>>;
}

/**
 * V9 Phase 5.2: جدول ردیف‌های سند حسابداری با ناوبری کیبورد Enter و کلیدهای میان‌بر
 * تراز سطر / جابجایی بدهکار-بستانکار — استخراج‌شده از NewVoucherModal.
 */
export function VoucherItemsTable({
  items,
  selectableAccounts,
  customers,
  personnelList,
  header,
  updateItem,
  addRow,
  removeRow,
  handleAutoBalanceRow,
  handleSwapDebitCredit,
  rowRefs
}: VoucherItemsTableProps) {
  const [activeRowIndex, setActiveRowIndex] = useState<number>(0);

  // v9.0.191 (TD-564): جمع ستون‌ها با قاعده تراز سرور؛ سند چندارزی یا چندنرخی به ریال
  const balance = useMemo(() => voucherFormBalance(items, header), [items, header]);

  const itemRefs = rowRefs;

  return (
    <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden shadow-xs">
      <div className="overflow-x-auto">
        {/* v12: fixed columns, so a long party name or amount never squeezes the description, which takes the rest; on a narrow screen the table scrolls sideways */}
        <table className="w-full text-right border-collapse table-fixed min-w-[1180px]">
          <thead>
            <tr className="bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold">
              <th className="py-2.5 px-3 w-10 text-center">#</th>
              <th className="py-2.5 px-3 w-56">کد و عنوان حساب معین * (جست‌وجوی سریع)</th>
              <th className="py-2.5 px-3 w-48">تفصیلی / شخص</th>
              <th className="py-2.5 px-3">شرح ردیف</th>
              <th className="py-2.5 px-3 w-32">ارز و نرخ</th>
              <th className="py-2.5 px-3 w-[9.5rem] text-left">بدهکار</th>
              <th className="py-2.5 px-3 w-[9.5rem] text-left">بستانکار</th>
              <th className="py-2.5 px-2 w-24 text-center">عملیات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {items.map((it, idx) => {
              const isActiveRow = activeRowIndex === idx;
              const rowCurrency = voucherRowCurrencyRate(it, header).currency;

              return (
                <tr 
                  key={rowKeyOf(it, idx)} 
                  onClick={() => setActiveRowIndex(idx)}
                  className={`transition ${
                    isActiveRow 
                      ? 'bg-indigo-50/40 dark:bg-indigo-950/20 ring-1 ring-inset ring-indigo-500/20' 
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  {/* Row Index */}
                  <td className="py-2 px-3 text-center font-bold text-slate-500">
                    {formatPersianNumber(idx + 1)}
                  </td>

                  {/* Quick Account Selector */}
                  <td className="py-2 px-2">
                    <AccountSearchSelect ariaLabel={`حساب ردیف ${formatPersianNumber(idx + 1)}`}
                      accounts={selectableAccounts}
                      value={it.accountId}
                      inputRef={itemRefs.current[idx]?.accountRef}
                      onChange={(accId) => updateItem(idx, { accountId: accId })}
                      onAdvance={() => {
                        // Jump to detailed or description
                        if (it.detailedType !== 'none') {
                          itemRefs.current[idx]?.detailedSelectRef?.current?.focus();
                        } else {
                          itemRefs.current[idx]?.descRef?.current?.focus();
                        }
                      }}
                      placeholder="کد یا عنوان حساب..."
                    />
                    <CostCenterSelect
                      accountType={selectableAccounts.find(a => a.id === it.accountId)?.accountType}
                      ariaLabel={`مرکز هزینه ردیف ${formatPersianNumber(idx + 1)}`}
                      value={it.costCenterId}
                      onChange={costCenterId => updateItem(idx, { costCenterId })}
                      className="mt-1 w-full px-2 py-1 text-[11px] bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-700 dark:text-slate-200"
                    />
                  </td>

                  {/* Detailed Selector — v9.0.193 (TD-569): نوع‌های سرور، پروژه و حساب بانکی؛ «متفرقه» = other */}
                  <td className="py-2 px-2">
                    <VoucherDetailedPicker
                      value={it}
                      onChange={next => updateItem(idx, next)}
                      customers={customers}
                      personnelList={personnelList}
                      typeRef={itemRefs.current[idx]?.detailedTypeRef}
                      pickerRef={itemRefs.current[idx]?.detailedSelectRef}
                      onTypeEnter={() => {
                        if (it.detailedType !== 'none') itemRefs.current[idx]?.detailedSelectRef?.current?.focus();
                        else itemRefs.current[idx]?.descRef?.current?.focus();
                      }}
                      onAdvance={() => itemRefs.current[idx]?.descRef?.current?.focus()}
                    />
                  </td>

                  {/* Description */}
                  <td className="py-2 px-2">
                    <input
                      ref={itemRefs.current[idx]?.descRef}
                      type="text"
                      value={it.description}
                      onFocus={() => setActiveRowIndex(idx)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          itemRefs.current[idx]?.debitRef?.current?.focus();
                        }
                      }}
                      onChange={e => updateItem(idx, { description: e.target.value })}
                      placeholder="شرح ردیف..."
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white"
                    />
                  </td>

                  {/* v9.0.191 (TD-564): ارز و نرخ ردیف */}
                  <td className="py-2 px-2">
                    <VoucherRowCurrencyCell row={it} header={header} onChange={patch => updateItem(idx, patch)} />
                  </td>

                  {/* Debit Input */}
                  <td className="py-2 px-2">
                    <div className="relative">
                      <FinancialAmountInput
                        ref={itemRefs.current[idx]?.debitRef}
                        value={it.debit}
                        currency={rowCurrency}
                        variant="table"
                        showTomanEquivalent={rowCurrency === 'IRR'}
                        onFocus={() => setActiveRowIndex(idx)}
                        onKeyDown={(e) => {
                          // Space key in empty debit: auto-balance
                          if (e.key === ' ' && (!it.debit || it.debit === 0)) {
                            e.preventDefault();
                            handleAutoBalanceRow(idx);
                            return;
                          }
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (Number(it.debit) > 0) {
                              // Skip credit and jump to next row
                              if (idx + 1 < items.length) {
                                itemRefs.current[idx + 1]?.accountRef?.current?.focus();
                              } else {
                                addRow();
                              }
                            } else {
                              itemRefs.current[idx]?.creditRef?.current?.focus();
                            }
                          }
                        }}
                        onChange={val => updateItem(idx, { debit: val })}
                        placeholder="۰"
                        className="w-full"
                        containerClassName="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 focus-within:ring-2 focus-within:ring-emerald-500"
                        inputClassName="w-full px-2.5 py-1.5 text-xs text-left font-mono text-slate-900 dark:text-white font-bold"
                      />
                    </div>
                    {it.debit > 0 && (
                      <span className="block text-[9px] text-emerald-700 dark:text-emerald-400 font-mono text-left px-1 mt-0.5 truncate">
                        {formatPersianPrice(it.debit, rowCurrency)}
                      </span>
                    )}
                  </td>

                  {/* Credit Input */}
                  <td className="py-2 px-2">
                    <div className="relative">
                      <FinancialAmountInput
                        ref={itemRefs.current[idx]?.creditRef}
                        value={it.credit}
                        currency={rowCurrency}
                        variant="table"
                        showTomanEquivalent={rowCurrency === 'IRR'}
                        onFocus={() => setActiveRowIndex(idx)}
                        onKeyDown={(e) => {
                          // Space key in empty credit: auto-balance
                          if (e.key === ' ' && (!it.credit || it.credit === 0)) {
                            e.preventDefault();
                            handleAutoBalanceRow(idx);
                            return;
                          }
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            // Jump to next row or create new row
                            if (idx + 1 < items.length) {
                              itemRefs.current[idx + 1]?.accountRef?.current?.focus();
                            } else {
                              addRow();
                            }
                          }
                        }}
                        onChange={val => updateItem(idx, { credit: val })}
                        placeholder="۰"
                        className="w-full"
                        containerClassName="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 focus-within:ring-2 focus-within:ring-rose-500"
                        inputClassName="w-full px-2.5 py-1.5 text-xs text-left font-mono text-slate-900 dark:text-white font-bold"
                      />
                    </div>
                    {it.credit > 0 && (
                      <span className="block text-[9px] text-rose-600 dark:text-rose-400 font-mono text-left px-1 mt-0.5 truncate">
                        {formatPersianPrice(it.credit, rowCurrency)}
                      </span>
                    )}
                  </td>

                  {/* Row Actions */}
                  <td className="py-2 px-2 text-center">
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleAutoBalanceRow(idx)}
                        title="تراز کردن این سطر با مانده سند (Alt+B)"
                        className="p-1 text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30 rounded"
                      >
                        <Scale className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSwapDebitCredit(idx)}
                        title="جابجایی بدهکار / بستانکار (Alt+R)"
                        className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 rounded"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeRow(idx)}
                        title="حذف سطر (Alt+D)"
                        className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="bg-slate-100 dark:bg-slate-800/80 font-bold border-t-2 border-slate-300 dark:border-slate-600 text-xs">
              <td colSpan={5} className="py-3 px-4 text-left font-bold text-slate-700 dark:text-slate-300">
                مجموع ستون‌ها ({formatCurrencyLabel(balance.currency)}{balance.inRial ? '، هر ردیف ارزی با نرخ خودش' : ''}):
              </td>
              <td className="py-3 px-3 text-left font-mono text-emerald-700 dark:text-emerald-300 font-black text-sm">
                {formatPersianPrice(balance.totalDebit, undefined, amountDecimalsOf(balance.currency))}
              </td>
              <td className="py-3 px-3 text-left font-mono text-rose-700 dark:text-rose-300 font-black text-sm">
                {formatPersianPrice(balance.totalCredit, undefined, amountDecimalsOf(balance.currency))}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

export default VoucherItemsTable;
