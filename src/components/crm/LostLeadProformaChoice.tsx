import type { LostLeadProformaDecision } from '../../lib/crm/lostLeadProforma';

interface LostLeadProformaChoiceProps {
  /** null: nothing is chosen yet */
  value: LostLeadProformaDecision | null;
  /** null while it is read, or when it could not be read: both answers are offered and the server decides */
  mayCancel: boolean | null;
  /** false when its day has passed or it was rejected: nothing is reserved */
  holdsGoods: boolean;
  onChange: (next: LostLeadProformaDecision) => void;
}

/** v12 evaluation: what becomes of the open proforma of a sales file that is lost; its goods stay reserved unless it is cancelled */
export function LostLeadProformaChoice({ value, mayCancel, holdsGoods, onChange }: LostLeadProformaChoiceProps) {
  if (mayCancel === false) {
    return (
      <p className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs leading-6 text-amber-900" data-testid="lost-lead-proforma">
        {holdsGoods
          ? 'پیش‌فاکتور این پرونده باز می‌ماند و کالای آن رزرو است. برای آزاد شدن کالا، از همکاری که آن را ثبت کرده یا از مدیر بخواهید پیش‌فاکتور را لغو کند.'
          : 'پیش‌فاکتور این پرونده باز می‌ماند؛ کالایی برای آن رزرو نیست.'}
      </p>
    );
  }
  const options: { key: LostLeadProformaDecision; title: string; text: string }[] = [
    { key: 'cancel', title: 'پیش‌فاکتور هم لغو شود', text: holdsGoods ? 'کالای آن برای مشتری‌های دیگر آزاد می‌شود.' : 'تأیید آن هم از کارتابل بیرون می‌رود.' },
    { key: 'keep', title: 'پیش‌فاکتور بماند', text: holdsGoods ? 'کالای آن همچنان رزرو می‌ماند.' : 'کالایی برای آن رزرو نیست.' },
  ];
  return (
    <fieldset className="space-y-2 p-3 rounded-xl border border-amber-200 bg-amber-50/50" data-testid="lost-lead-proforma">
      <legend className="px-1 text-xs font-bold text-amber-900">این پرونده پیش‌فاکتور باز دارد</legend>
      {options.map(option => (
        <label key={option.key} className={`flex items-start gap-2 p-2.5 min-h-[44px] rounded-lg border bg-white cursor-pointer ${value === option.key ? 'border-amber-500' : 'border-slate-200'}`}>
          <input type="radio" name="lost-lead-proforma" value={option.key} checked={value === option.key} onChange={() => onChange(option.key)} className="mt-1" />
          <span className="text-xs leading-5">
            <span className="font-bold text-slate-800 block">{option.title}</span>
            <span className="text-slate-600">{option.text}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
