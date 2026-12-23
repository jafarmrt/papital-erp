import { unitChangeMeaning, type ItemUnitChange } from '../../../lib/items/itemUnitChange';
import { toPersianDigits } from '../../../utils';

interface ItemUnitChangeConfirmProps {
  change: ItemUnitChange;
  confirmed: boolean;
  onConfirm: (confirmed: boolean) => void;
}

/** Under the unit of an item in use: what its numbers will mean under the new unit, and the tick the server waits for */
export function ItemUnitChangeConfirm({ change, confirmed, onConfirm }: ItemUnitChangeConfirmProps) {
  const meaning = unitChangeMeaning(change);
  return (
    <div role="alert" className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 leading-relaxed space-y-1.5">
      <p>
        {meaning ? <>با این تغییر، موجودی <b>{meaning}</b>. </> : 'این کالا گردش، سفارش یا پروژهٔ باز دارد. '}
        مقدار، بها و سندهای گذشته تبدیل نمی‌شوند.
      </p>
      {change.openDocuments.length > 0 && <p>سندهای باز: {toPersianDigits(change.openDocuments.join('، '))}</p>}
      {change.openRequisitions.length > 0 && (
        <p>درخواست‌های خرید باز: {toPersianDigits(change.openRequisitions.join('، '))}؛ پس از این تغییر باید با واحد تازه از نو ثبت شوند.</p>
      )}
      {change.openProjects.length > 0 && <p>این کالا محصول این پروژه‌های باز است: {toPersianDigits(change.openProjects.join('، '))}</p>}
      <label className="flex items-start gap-2 font-bold cursor-pointer">
        <input type="checkbox" checked={confirmed} onChange={e => onConfirm(e.target.checked)} className="mt-0.5 w-3.5 h-3.5 cursor-pointer" />
        فقط نام واحد اشتباه ثبت شده بود و همین مقدارها به «{change.to}» درست‌اند.
      </label>
      <p>اگر «{change.to}» اندازهٔ دیگری دارد، برای آن کالای تازه‌ای بسازید. اگر این کالا مادهٔ پروژه‌ای است، «تبدیل واحد» آن را در پروژه هم بازبینی کنید.</p>
    </div>
  );
}
