import { useId, useState } from 'react';
import type { SalesCorrectionSheet } from '../../../lib/documents/salesCorrection';
import { factorBlock, percentBlock, withDiscountPercent, withFactor, type SalesCorrectionDraft } from '../../../lib/documents/salesCorrectionForm';
import { DecimalInput } from '../../common/DecimalInput';

interface SalesCorrectionToolsProps {
  sheet: SalesCorrectionSheet;
  draft: SalesCorrectionDraft;
  disabled: boolean;
  onApply: (draft: SalesCorrectionDraft) => void;
}

type Tool = 'percent' | 'factor';

/** v12 request 9: one discount percent or one factor for every line; the fields of the lines show the outcome and stay editable */
export function SalesCorrectionTools({ sheet, draft, disabled, onApply }: SalesCorrectionToolsProps) {
  const fieldId = useId();
  const [text, setText] = useState<Record<Tool, string>>({ percent: '', factor: '' });
  const [error, setError] = useState('');
  const apply = (tool: Tool) => {
    const value = text[tool];
    const block = tool === 'percent' ? percentBlock(value) : factorBlock(value);
    setError(block ?? '');
    if (!block) onApply(tool === 'percent' ? withDiscountPercent(sheet, draft, value) : withFactor(sheet, draft, value));
  };
  const field = (tool: Tool, label: string, hint: string) => (
    <div>
      <label htmlFor={`${fieldId}-${tool}`} className="block mb-1 text-[11px] font-bold text-slate-600">{label}</label>
      <div className="flex gap-2">
        <DecimalInput id={`${fieldId}-${tool}`} value={text[tool]} disabled={disabled} onValueChange={value => { setText({ ...text, [tool]: value }); setError(''); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); apply(tool); } }}
          className="w-full min-w-0 px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white" />
        <button type="button" disabled={disabled} onClick={() => apply(tool)}
          className="shrink-0 px-3 py-2 text-xs font-bold border border-slate-300 bg-white text-slate-700 rounded-xl hover:bg-slate-100 cursor-pointer disabled:opacity-50">
          اعمال<span className="sr-only"> {label}</span>
        </button>
      </div>
      <p className="mt-1 text-[11px] text-slate-500">{hint}</p>
    </div>
  );
  return (
    <fieldset className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
      <legend className="px-1 text-[11px] font-black text-slate-700">برای همهٔ ردیف‌ها یک‌جا</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {field('percent', 'درصد تخفیف', 'جای تخفیف قبلی هر ردیف را می‌گیرد.')}
        {field('factor', 'ضریب قیمت', 'برای وقتی که نرخ ارز عوض شده است؛ روی قیمت کنونی فاکتور حساب می‌شود.')}
      </div>
      {error && <p role="alert" className="mt-2 text-[11px] font-bold text-rose-600">{error}</p>}
    </fieldset>
  );
}
