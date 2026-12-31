import type { LostLeadProformaDecision } from '../../lib/crm/lostLeadProforma';

interface LostLeadProformaChoiceProps {
  /** null: nothing is chosen yet */
  value: LostLeadProformaDecision | null;
  /** null while it is read, or when it could not be read: both answers are offered and the server decides */
  mayCancel: boolean | null;
  /** false when its day has passed or it was rejected: nothing is reserved; null when not known */
  holdsGoods: boolean | null;
  onChange: (next: LostLeadProformaDecision) => void;
}

const ASK_TEXT = 'از همکاری که آن را ثبت کرده یا از مدیر بخواهید پیش‌فاکتور را لغو کند.';
const KEPT_TEXT = {
  yes: `پیش‌فاکتور این پرونده باز می‌ماند و کالای آن رزرو است. برای آزاد شدن کالا، ${ASK_TEXT}`,
  no: 'پیش‌فاکتور این پرونده باز می‌ماند؛ کالایی برای آن رزرو نیست.',
  unknown: `پیش‌فاکتور این پرونده باز می‌ماند. اگر دیگر لازم نیست، ${ASK_TEXT}`,
} as const;
const CANCELLED_TEXT = {
  yes: 'کالای آن برای مشتری‌های دیگر آزاد می‌شود.', no: 'تأیید آن هم از کارتابل بیرون می‌رود.', unknown: 'اگر کالایی برای آن رزرو است، آزاد می‌شود.',
} as const;
const STAYS_TEXT = { yes: 'کالای آن همچنان رزرو می‌ماند.', no: 'کالایی برای آن رزرو نیست.', unknown: 'پیش‌فاکتور همان‌طور که هست می‌ماند.' } as const;

/** v12 evaluation: what becomes of the open proforma of a sales file that is lost; its goods stay reserved unless it is cancelled */
export function LostLeadProformaChoice({ value, mayCancel, holdsGoods, onChange }: LostLeadProformaChoiceProps) {
  const held = holdsGoods === null ? 'unknown' : holdsGoods ? 'yes' : 'no';
  if (mayCancel === false) {
    return (
      <p className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs leading-6 text-amber-900" data-testid="lost-lead-proforma">
        {KEPT_TEXT[held]}
      </p>
    );
  }
  const options: { key: LostLeadProformaDecision; title: string; text: string }[] = [
    { key: 'cancel', title: 'پیش‌فاکتور هم لغو شود', text: CANCELLED_TEXT[held] },
    { key: 'keep', title: 'پیش‌فاکتور بماند', text: STAYS_TEXT[held] },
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
