import { useId } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { WarehouseItem } from '../../../hooks/queries/useSettingsQueries';
import { CONVERSION_MAX_LINES, CONVERSION_SIDE_TITLES, type ConversionSide } from '../../../lib/documents/itemConversion';
import {
  emptyConversionLine, linesOf, nextLineKey, shortOf, shownShare, withLines, type ConversionDraft, type ConversionGoods, type ConversionLineDraft,
} from '../../../lib/documents/itemConversionForm';
import { PICK_LIST_URLS } from '../../../lib/permissions/pickLists';
import { codeInText, formatPersianNumber } from '../../../utils';
import { DecimalInput } from '../../common/DecimalInput';
import { SearchableSelect } from '../../SearchableSelect';

interface ConversionLinesProps {
  side: ConversionSide;
  draft: ConversionDraft;
  warehouses: WarehouseItem[];
  disabled: boolean;
  onChange: (next: ConversionDraft) => void;
}

const FIELD = 'w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white focus:outline-none focus:border-cyan-500 disabled:opacity-60';
const LABEL = 'block mb-1 text-[11px] font-bold text-slate-600';

const optionOf = (item: ConversionGoods) => ({ value: item.id, label: `${item.name} (کد: ${codeInText(item.code)})` });

/** One part of a conversion: the goods it consumed, or the goods it made */
export function ConversionLines({ side, draft, warehouses, disabled, onChange }: ConversionLinesProps) {
  const lines = linesOf(draft, side);
  const title = CONVERSION_SIDE_TITLES[side];
  const change = (key: number, part: Partial<ConversionLineDraft>) => onChange(withLines(draft, side, lines.map(line => (line.key === key ? { ...line, ...part } : line))));
  return (
    <section aria-label={title} className={`rounded-2xl border p-3 space-y-3 ${side === 'out' ? 'border-amber-200 bg-amber-50/40' : 'border-emerald-200 bg-emerald-50/40'}`}>
      <h4 className="text-xs font-black text-slate-800">{title}</h4>
      <ul className="space-y-3">
        {lines.map((line, place) => (
          <ConversionLine key={line.key} side={side} draft={draft} line={line} place={place} warehouses={warehouses} disabled={disabled}
            onChange={part => change(line.key, part)}
            onRemove={lines.length > 1 ? () => onChange(withLines(draft, side, lines.filter(l => l.key !== line.key))) : undefined} />
        ))}
      </ul>
      {lines.length < CONVERSION_MAX_LINES && (
        <button type="button" disabled={disabled} onClick={() => onChange(withLines(draft, side, [...lines, emptyConversionLine(nextLineKey(draft), lines[lines.length - 1]?.location ?? '')]))}
          className="flex items-center gap-1 text-xs font-bold text-cyan-800 hover:underline cursor-pointer disabled:opacity-50">
          <Plus size={14} /> افزودن کالا
        </button>
      )}
    </section>
  );
}

interface ConversionLineProps extends Omit<ConversionLinesProps, 'onChange'> {
  line: ConversionLineDraft;
  place: number;
  onChange: (part: Partial<ConversionLineDraft>) => void;
  /** none on the only row of its part */
  onRemove?: () => void;
}

function ConversionLine({ side, draft, line, place, warehouses, disabled, onChange, onRemove }: ConversionLineProps) {
  const id = useId();
  const { goods } = line;
  const row = <span className="sr-only"> ردیف {formatPersianNumber(place + 1, 0)} {CONVERSION_SIDE_TITLES[side]}</span>;
  const short = side === 'out' ? shortOf(draft, line) : 0;
  const share = side === 'in' && draft.made.length > 1 && !draft.ownShares ? shownShare(draft, line) : '';
  return (
    <li className={`grid gap-3 items-start ${side === 'in' && draft.ownShares ? 'sm:grid-cols-[2fr_1fr_1fr_0.8fr_auto]' : 'sm:grid-cols-[2fr_1fr_1fr_auto]'}`}>
      <div className="min-w-0">
        <label htmlFor={`${id}-item`} className={LABEL}>کالا{row}</label>
        <SearchableSelect id={`${id}-item`} fetchUrl={PICK_LIST_URLS.items} mapResultToOption={optionOf} maxResults={20} disabled={disabled}
          value={goods?.id ?? ''} valueLabel={goods ? optionOf(goods).label : undefined} placeholder="جست‌وجو و انتخاب کالا..."
          onChange={(value, raw) => onChange({ goods: Number(value) && raw ? raw as ConversionGoods : null })} />
      </div>
      <div>
        <label htmlFor={`${id}-quantity`} className={LABEL}>تعداد{goods?.unit ? ` (${goods.unit})` : ''}{row}</label>
        <DecimalInput id={`${id}-quantity`} value={line.quantity} min={0} disabled={disabled} className={`${FIELD} text-left`} onValueChange={quantity => onChange({ quantity })} />
        {share && <p className="mt-1 text-[11px] text-slate-500">{share}٪ از بها</p>}
      </div>
      <div>
        <label htmlFor={`${id}-place`} className={LABEL}>انبار{row}</label>
        <select id={`${id}-place`} value={line.location} disabled={disabled} className={FIELD} onChange={e => onChange({ location: e.target.value })}>
          {warehouses.map(wh => <option key={wh.code} value={wh.code}>{wh.name}</option>)}
        </select>
        {side === 'out' && goods?.stocks && (
          <p className={`mt-1 text-[11px] ${short > 0 ? 'font-bold text-rose-600' : 'text-slate-500'}`}>موجودی: {formatPersianNumber(goods.stocks[line.location] ?? 0, 4)} {goods.unit}</p>
        )}
      </div>
      {side === 'in' && draft.ownShares && (
        <div>
          <label htmlFor={`${id}-share`} className={LABEL}>سهم بها (٪){row}</label>
          <DecimalInput id={`${id}-share`} value={line.share} min={0} disabled={disabled} className={`${FIELD} text-left`} onValueChange={value => onChange({ share: value })} />
        </div>
      )}
      <button type="button" aria-label={`برداشتن ردیف ${formatPersianNumber(place + 1, 0)} ${CONVERSION_SIDE_TITLES[side]}`} disabled={disabled || !onRemove} onClick={onRemove}
        className="sm:mt-6 p-2 justify-self-end rounded-xl text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed">
        <Trash2 size={15} />
      </button>
    </li>
  );
}
