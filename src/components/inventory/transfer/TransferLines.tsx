import { useEffect, useId, useRef } from 'react';
import { PackageCheck, Trash2 } from 'lucide-react';
import {
  isShort, stockAt, withGoods, withLine, withoutLine, type TransferDraft, type TransferGoods, type TransferLineDraft,
} from '../../../lib/inventory/warehouseTransferForm';
import { PICK_LIST_URLS } from '../../../lib/permissions/pickLists';
import { secondUnitOf } from '../../../lib/units/secondUnit';
import { codeInText, formatPersianNumber, parseCleanNumber } from '../../../utils';
import { DecimalInput } from '../../common/DecimalInput';
import { MainQuantityNote, UnitChoice } from '../../common/UnitChoice';
import { SearchableSelect } from '../../SearchableSelect';

/** v10.0.183 (OBS-R1-86): برچسب کالا در انتخابگر انتقال */
export function transferItemOption(it: TransferGoods) {
  return {
    value: it.id,
    label: `${it.name} (کد: ${codeInText(it.code)}) - موجودی کل: ${formatPersianNumber(it.current_stock || it.currentStock || 0)} ${it.unit}`,
  };
}

interface TransferLinesProps {
  draft: TransferDraft;
  disabled: boolean;
  /** the goods of the source are being read */
  readingAll: boolean;
  onChange: (next: TransferDraft) => void;
  onAddAll: () => void;
}

/** v12 (request 10): the goods of one transfer: a picker that adds them one by one, all that is left in the source, and their quantities */
export function TransferLines({ draft, disabled, readingAll, onChange, onAddAll }: TransferLinesProps) {
  const id = useId();
  const picker = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const picked = useRef<number | null>(null);
  // a picked item, listed before or not, is ready for its quantity
  useEffect(() => {
    if (picked.current === null) return;
    list.current?.querySelector<HTMLInputElement>(`[data-item="${picked.current}"] input`)?.focus();
    picked.current = null;
  });
  const add = (goods: TransferGoods) => {
    picked.current = goods.id;
    onChange({ ...withGoods(draft, goods) });
  };
  return (
    <section aria-label="کالاهای حواله" className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="flex-1 min-w-0">
          <label htmlFor={`${id}-item`} className="block text-xs font-semibold text-slate-700 mb-1.5">
            افزودن کالا به حواله <span className="text-rose-500">*</span>
          </label>
          <SearchableSelect id={`${id}-item`} buttonRef={picker} fetchUrl={PICK_LIST_URLS.items} mapResultToOption={transferItemOption} maxResults={20}
            value="" disabled={disabled} placeholder="جست‌وجو و انتخاب کالا..." onChange={(value, raw) => { if (Number(value) && raw) add(raw as TransferGoods); }} />
        </div>
        <button type="button" onClick={onAddAll} disabled={disabled || readingAll || !draft.fromLocation}
          className="px-3.5 py-2 border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
          <PackageCheck size={15} />
          {readingAll ? 'در حال خواندن کالاهای انبار...' : 'افزودن همهٔ ماندهٔ انبار مبدا'}
        </button>
      </div>
      {draft.lines.length > 0 && (
        <>
          <p className="text-xs font-bold text-slate-700">{formatPersianNumber(draft.lines.length, 0)} کالا در این حواله</p>
          <ul ref={list} className="border border-slate-200 rounded-xl divide-y divide-slate-100"
            // Enter in a quantity goes on to the next item; recording a half written list by a key press would be a surprise
            onKeyDown={e => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); picker.current?.focus(); } }}>
            {draft.lines.map((line, place) => (
              <TransferLine key={line.goods.id} line={line} place={place} warehouse={draft.fromLocation} disabled={disabled}
                onChange={part => onChange(withLine(draft, line.goods.id, part))} onRemove={() => onChange(withoutLine(draft, line.goods.id))} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

interface TransferLineProps {
  line: TransferLineDraft;
  place: number;
  warehouse: string;
  disabled: boolean;
  onChange: (part: Partial<TransferLineDraft>) => void;
  onRemove: () => void;
}

function TransferLine({ line, place, warehouse, disabled, onChange, onRemove }: TransferLineProps) {
  const id = useId();
  const { goods } = line;
  const held = stockAt(goods, warehouse);
  const short = isShort(line, warehouse);
  return (
    <li data-item={goods.id} className="p-2.5 grid gap-x-3 gap-y-2 items-center grid-cols-[1fr_auto] sm:grid-cols-[2fr_1.4fr_auto]">
      <div className="min-w-0 text-xs">
        <p className="font-bold text-slate-800 break-words">{formatPersianNumber(place + 1, 0)}. {goods.name} <span className="font-medium text-slate-500">({codeInText(goods.code)})</span></p>
        <p className={`mt-0.5 text-[11px] ${short ? 'font-bold text-rose-600' : 'text-slate-500'}`}>موجودی قابل انتقال در مبدا: {formatPersianNumber(held, 4)} {goods.unit}</p>
      </div>
      <div className="col-span-2 sm:col-span-1 row-start-2 sm:row-start-auto">
        <div className="flex items-center gap-2 text-xs">
          <label htmlFor={`${id}-quantity`} className="sr-only">مقدار انتقال {goods.name}</label>
          <DecimalInput id={`${id}-quantity`} min={0} placeholder="۰" value={line.quantity} disabled={disabled} onValueChange={quantity => onChange({ quantity })}
            className={`w-full min-w-0 bg-white border rounded-xl px-3 py-2 text-xs font-mono font-bold outline-none focus:ring-2 focus:ring-blue-500 ${short ? 'border-rose-400' : 'border-slate-300'}`} />
          <UnitChoice item={goods} value={line.enteredUnit} onChange={enteredUnit => onChange({ enteredUnit })} label={`واحد مقدار ${goods.name}`} className={secondUnitOf(goods) ? 'py-2' : ''} />
        </div>
        <MainQuantityNote item={goods} quantity={parseCleanNumber(line.quantity, 0)} enteredUnit={line.enteredUnit} held={held} className="mt-1" />
      </div>
      <button type="button" aria-label={`برداشتن ${goods.name} از حواله`} disabled={disabled} onClick={onRemove}
        className="p-2 justify-self-end rounded-xl text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-40">
        <Trash2 size={15} />
      </button>
    </li>
  );
}
