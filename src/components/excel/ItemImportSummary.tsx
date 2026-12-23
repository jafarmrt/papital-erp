import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { formatPersianNumber } from '../../utils';
import type { ItemImportPreview, ItemImportPreviewCounts } from '../../lib/items/itemImportPreview';

function CountTile({ label, count, tone = 'slate' }: { label: string; count: number | null; tone?: 'slate' | 'emerald' | 'blue' | 'red' }) {
  const colors = {
    slate: 'bg-slate-50 border-slate-200 text-slate-700',
    emerald: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    blue: 'bg-blue-50 border-blue-200 text-blue-800',
    red: 'bg-red-50 border-red-200 text-red-800',
  }[count ? tone : 'slate'];
  return (
    <div className={`border p-3 rounded-xl text-center ${colors}`}>
      <span className="text-xs block font-bold mb-0.5">{label}</span>
      <span className="text-lg font-extrabold">{count === null ? '…' : formatPersianNumber(count)}</span>
    </div>
  );
}

interface ItemImportSummaryProps {
  totalRows: number;
  problemCount: number;
  preview: ItemImportPreview | null;
  previewError: string | null;
  onRetry: () => void;
  counts: ItemImportPreviewCounts;
  applyStock: boolean;
  onApplyStockChange: (apply: boolean) => void;
  /** holder of «اعمال و تسویه مغایرت», the permission of a stock count */
  canCountStock: boolean;
}

/** v12 full review, package 5: what the whole file does, and the user's choice about the stock of existing items */
export const ItemImportSummary: React.FC<ItemImportSummaryProps> = ({
  totalRows, problemCount, preview, previewError, onRetry, counts, applyStock, onApplyStockChange, canCountStock,
}) => {
  const of = (n: number) => (preview ? n : null);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <CountTile label="کل ردیف‌ها" count={totalRows} />
        <CountTile label="کالای تازه" count={of(counts.created)} tone="emerald" />
        <CountTile label="کالای تغییرکرده" count={of(counts.updated)} tone="blue" />
        <CountTile label="بی‌تغییر" count={of(counts.unchanged)} />
        <CountTile label="ردیف با خطا" count={of(problemCount)} tone="red" />
      </div>

      {previewError && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-800 flex items-center justify-between gap-3">
          <span>پیش‌نمایش تغییرها گرفته نشد: {previewError}</span>
          <button type="button" onClick={onRetry} className="font-bold underline shrink-0 cursor-pointer">دوباره بیازمایید</button>
        </div>
      )}

      <label className={`flex items-start gap-2 border rounded-xl p-3 text-xs leading-relaxed ${applyStock ? 'bg-amber-50 border-amber-300 text-amber-950' : 'bg-white border-slate-200 text-slate-700'} ${canCountStock ? 'cursor-pointer' : 'opacity-70'}`}>
        <input type="checkbox" className="mt-0.5" checked={applyStock} disabled={!canCountStock} onChange={e => onApplyStockChange(e.target.checked)} />
        <span>
          <span className="font-bold block">موجودی کالاهای موجود هم با فایل عوض شود</span>
          {canCountStock
            ? 'بی این تیک، ستون‌های موجودی فقط برای کالای تازه خوانده می‌شود. با آن، موجودی مانند انبارگردانی عوض می‌شود: گردش انبار و یک سند پیش‌نویس «کسری و اضافات انبار» ساخته می‌شود.'
            : 'ستون‌های موجودی فقط برای کالای تازه خوانده می‌شود؛ تغییر موجودی کالای موجود مجوز «اعمال و تسویه مغایرت» می‌خواهد.'}
        </span>
      </label>

      {preview && (counts.stockIgnored > 0 || preview.unstampedRows > 0) && (
        <ul className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 leading-relaxed space-y-1">
          {counts.stockIgnored > 0 && (
            <li className="flex items-start gap-1.5">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              موجودی {formatPersianNumber(counts.stockIgnored)} کالا در فایل با سامانه فرق دارد و بی تیک بالا عوض نمی‌شود.
            </li>
          )}
          {preview.unstampedRows > 0 && (
            <li className="flex items-start gap-1.5">
              <AlertTriangle size={14} className="shrink-0 mt-0.5" />
              {formatPersianNumber(preview.unstampedRows)} ردیفِ کالای موجود «نشان خروجی» ندارد، پس سامانه نمی‌داند فایل کی گرفته شده است. اگر فایل کهنه باشد
              مقدارهای تازه را به عقب برمی‌گرداند؛ ستون «چه عوض می‌شود» را ببینید یا خروجی تازه بگیرید.
            </li>
          )}
        </ul>
      )}
    </div>
  );
};
