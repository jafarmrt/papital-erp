import { PROFORMA_CANCEL_PERMISSIONS } from '../../lib/permissions/documentPermissions';
import type { LostLeadProformaDecision } from '../../lib/crm/lostLeadProforma';
import { useHasAnyPermission } from '../../contexts/AuthContext';

interface LostLeadProformaChoiceProps {
  value: LostLeadProformaDecision;
  onChange: (next: LostLeadProformaDecision) => void;
}

/** v12 evaluation: what becomes of the open proforma of a sales file that is lost; its goods stay reserved unless it is cancelled */
export function LostLeadProformaChoice({ value, onChange }: LostLeadProformaChoiceProps) {
  const mayCancel = useHasAnyPermission(PROFORMA_CANCEL_PERMISSIONS);
  if (!mayCancel) {
    return (
      <p className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs leading-6 text-amber-900" data-testid="lost-lead-proforma">
        پیش‌فاکتور این پرونده باز می‌ماند و کالای آن رزرو است. برای آزاد شدن کالا، از فروشنده یا مدیر بخواهید پیش‌فاکتور را لغو کند.
      </p>
    );
  }
  const options: { key: LostLeadProformaDecision; title: string; text: string }[] = [
    { key: 'cancel', title: 'پیش‌فاکتور هم لغو شود', text: 'کالای آن برای مشتری‌های دیگر آزاد می‌شود.' },
    { key: 'keep', title: 'پیش‌فاکتور بماند', text: 'کالای آن همچنان رزرو می‌ماند.' },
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
