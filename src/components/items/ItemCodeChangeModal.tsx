import { useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import { Item } from '../../types';
import { fetchJson } from '../../api';
import { codeInText, errorMessageOf, formatPersianDateTime } from '../../utils';
import { CodeText } from '../common/CodeText';
import { ITEM_CODE_CHANGE_REASON_MAX, itemCodeChangeError } from '../../lib/items/itemCodeChange';
import { PHONE_SHEET_OVERLAY, PHONE_TAP_TARGET } from '../../lib/pwa/phoneLayout';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { useItemCodeHistoryQuery, type ItemCodeHistoryRow } from '../../hooks/queries/useStockWindowQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';
import { ReadNotice } from '../common/ListState';
import { readStateOf } from '../../lib/readState';

const NO_HISTORY: ItemCodeHistoryRow[] = [];

interface ItemCodeChangeModalProps {
  item: Item;
  onClose: () => void;
  onChanged: () => void;
}

const SITE_CODE_NOTE = 'اگر «تغییر خودکار کد در سایت» در تنظیمات ووکامرس روشن است، کد همین کالا در ووکامرس (سایت قدیم) در دقیقه بعد خودکار تغییر می‌کند؛ وگرنه آن را در ووکامرس دستی تغییر دهید.';

/**
 * v10.1.9 (D-15, TD-1264): «تغییر کد» of the item list, shown with `products.change_code`. The code is the online shop's
 * SKU: the window says the site's code follows only while «تغییر خودکار کد در سایت» is on (D-04 part C), else by hand, and
 * lists the item's earlier codes.
 */
export function ItemCodeChangeModal({ item, onClose, onChanged }: ItemCodeChangeModalProps) {
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 10.3 (ARCH review finding 3): the earlier codes come from the shared cache under the item's key
  const historyQuery = useItemCodeHistoryQuery(item.id);
  const opened = useOpeningRead(historyQuery, true);
  const history = opened.data ?? NO_HISTORY;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = itemCodeChangeError(item.code, code, reason);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setIsSaving(true);
    try {
      await fetchJson(`/items/${item.id}/change-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim(), reason: reason.trim(), version: item.version }),
      });
      toast.success(`کد کالا به ${codeInText(code)} تغییر کرد. ${SITE_CODE_NOTE}`, { duration: 8000 });
      onChanged();
      onClose();
    } catch (err) {
      setError(errorMessageOf(err) || 'تغییر کد کالا انجام نشد.');
    } finally {
      setIsSaving(false);
    }
  };

  const close = useAskBeforeClose(onClose, { code, reason });
  return (
    <div aria-modal="true" className={PHONE_SHEET_OVERLAY} role="dialog" aria-label="تغییر کد کالا">
      <DialogLayer onClose={close} disabled={isSaving} />
      <form onSubmit={submit} className="bg-white w-full sm:max-w-md sm:rounded-2xl shadow-2xl flex flex-col max-h-full sm:max-h-[90vh]">
        <div className="p-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <h2 className="text-sm font-bold text-slate-800">تغییر کد کالا</h2>
          <p className="text-xs text-slate-500 mt-1">{item.name}</p>
        </div>
        <div className="p-4 space-y-3 overflow-y-auto flex-1 text-xs">
          <div>
            <span className="block text-slate-500 mb-1">کد فعلی</span>
            <span className="font-mono font-bold text-slate-700" dir="ltr"><CodeText value={item.code} /></span>
          </div>
          <label className="block">
            <span className="block text-slate-600 font-bold mb-1">کد تازه</span>
            <input
              type="text"
              value={code}
              onChange={e => setCode(e.target.value)}
              dir="ltr"
              className={`w-full border border-slate-300 rounded-xl px-3 py-2 text-sm font-mono text-left ${PHONE_TAP_TARGET}`}
            />
          </label>
          <label className="block">
            <span className="block text-slate-600 font-bold mb-1">دلیل تغییر</span>
            <textarea
              value={reason}
              onChange={e => setReason(e.target.value)}
              maxLength={ITEM_CODE_CHANGE_REASON_MAX}
              rows={3}
              className="w-full border border-slate-300 rounded-xl px-3 py-2 text-sm"
            />
          </label>
          <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 leading-6">
            کد کالا همان کد کالا در ووکامرس (سایت قدیم) است. {SITE_CODE_NOTE} سفارشی که با کد قدیم برسد، کالا را پیدا می‌کند.
          </p>
          {error && <p className="text-rose-700 font-bold" role="alert">{error}</p>}
          <ReadNotice read={{ ...readStateOf(historyQuery), error: opened.error }} title="کدهای قبلی این کالا خوانده نشد" />
          {history.length > 0 && (
            <div>
              <span className="block text-slate-600 font-bold mb-1">کدهای قبلی</span>
              <ul className="space-y-1.5">
                {history.map(h => (
                  <li key={`${h.createdAt}-${h.oldCode}`} className="border border-slate-200 rounded-lg p-2">
                    <span className="font-mono" dir="ltr"><CodeText value={h.oldCode} /> → <CodeText value={h.newCode} /></span>
                    <span className="block text-slate-500 mt-0.5">{formatPersianDateTime(h.createdAt)}{h.username ? ` · ${h.username}` : ''}</span>
                    <span className="block text-slate-600 mt-0.5">{h.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="p-4 border-t border-slate-200 flex justify-end gap-2 bg-slate-50 shrink-0">
          <button type="button" onClick={close} className={`px-4 py-2 border border-slate-300 rounded-xl bg-white text-slate-700 text-xs font-bold ${PHONE_TAP_TARGET}`}>
            انصراف
          </button>
          <button type="submit" disabled={isSaving} className={`px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold disabled:opacity-50 text-xs ${PHONE_TAP_TARGET}`}>
            {isSaving ? 'در حال ثبت...' : 'تغییر کد'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default ItemCodeChangeModal;
