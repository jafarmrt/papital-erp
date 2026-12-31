import React, { useCallback, useMemo } from 'react';
import { DecimalInput } from '../../common/DecimalInput';
import { RialEquivalent } from '../../common/RialEquivalent';
import { fin } from '../../../lib/financialDecimal';
import { normalizeDecimalString } from '../../../lib/numericInput';
import { rialDisplayOf } from '../../../lib/rialDisplay';
import { allocationTotal, type SettlementAllocationInput } from '../../../lib/treasury/settlementAllocation';
import type { Customer } from '../../../types';
import { SettlementAllocationField, type SettlementFieldState } from './SettlementAllocationField';
import { SupplierPickField, type PickedSupplier } from './SupplierPickField';

export interface ColleaguePurchaseDraft {
  supplier: PickedSupplier | null;
  amount: string;
  parts: SettlementAllocationInput[];
  partsProblem: string | null;
}

export const emptyColleaguePurchase = (): ColleaguePurchaseDraft => ({ supplier: null, amount: '', parts: [], partsProblem: null });

const amountOf = (text: string): number => Number(normalizeDecimalString(text)) || 0;

/** Why the purchase can't be sent yet, or an empty text; the server checks the same under its locks */
export function colleaguePurchaseProblem(draft: ColleaguePurchaseDraft): string {
  if (!draft.supplier) return 'تأمین‌کننده را از فهرست انتخاب کنید.';
  const amount = amountOf(draft.amount);
  if (!(amount > 0)) return 'مبلغ خرید باید عددی بزرگ‌تر از صفر باشد.';
  if (draft.partsProblem) return draft.partsProblem;
  if (!fin(allocationTotal(draft.parts)).equals(fin(amount))) return 'همهٔ مبلغ باید روی رسید خرید یا خرید نسیهٔ باز همین تأمین‌کننده بنشیند. اگر رسید این خرید ثبت نشده است، اول آن را ثبت کنید.';
  return '';
}

/**
 * v12 request 20: goods of a supplier a colleague paid from their own pocket. The warehouse receipt already made the debt, so
 * the form asks the supplier and the amount and which receipts it pays; nothing is left on account.
 */
export const ColleaguePurchaseFields: React.FC<{
  draft: ColleaguePurchaseDraft;
  parties: Customer[];
  appCurrency: string;
  onChange: (change: (draft: ColleaguePurchaseDraft) => ColleaguePurchaseDraft) => void;
}> = ({ draft, parties, appCurrency, onChange }) => {
  const rial = useMemo(() => rialDisplayOf(appCurrency), [appCurrency]);
  const amount = amountOf(draft.amount);
  const { supplier } = draft;
  const query = useMemo(() => (supplier ? { direction: 'payment' as const, partyType: 'supplier', partyId: supplier.id, partyName: supplier.name, currency: 'IRR' } : null), [supplier]);
  const onParts = useCallback((state: SettlementFieldState) => onChange(d => ({ ...d, parts: state.parts, partsProblem: state.problem })), [onChange]);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="colleague-purchase-supplier" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">تأمین‌کننده *</label>
          <SupplierPickField id="colleague-purchase-supplier" parties={parties} value={supplier} onChange={picked => onChange(d => ({ ...d, supplier: picked, parts: [], partsProblem: null }))} />
        </div>
        <div>
          <label htmlFor="colleague-purchase-amount" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">مبلغی که همکار داده (ریال) *</label>
          <DecimalInput id="colleague-purchase-amount" value={draft.amount} min={0} onValueChange={text => onChange(d => ({ ...d, amount: text }))}
            className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl" placeholder="مثلاً ۲٬۵۰۰٬۰۰۰" />
          <RialEquivalent value={draft.amount} />
        </div>
      </div>
      {query && <SettlementAllocationField key={query.partyId} query={query} amount={amount} currency="IRR" appCurrency={appCurrency} partyLabel="تأمین‌کننده" whole onChange={onParts} />}
      {query && amount > 0 && <p className="text-[11px] text-slate-500 dark:text-slate-400">{rial.amount(amount)} از بدهی به {supplier?.name} کم و به طلب همکار اضافه می‌شود.</p>}
    </div>
  );
};
