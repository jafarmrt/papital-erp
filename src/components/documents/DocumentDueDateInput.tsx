import { X } from 'lucide-react';
import { DUE_DATE_LABEL } from '../../lib/transactions/documentDueDate';
import { JalaliDateInput } from '../common/JalaliDateInput';

interface DocumentDueDateInputProps {
  id: string;
  /** ISO day, '' for none */
  value: string;
  onChange: (iso: string) => void;
  className: string;
  disabled?: boolean;
}

/** v12 (full review fixes, package 11): the payment due day of a sales or purchase document; it is optional, so it can be emptied */
export function DocumentDueDateInput({ id, value, onChange, className, disabled }: DocumentDueDateInputProps) {
  return (
    <div className="flex items-center gap-1.5">
      <JalaliDateInput id={id} value={value} onChange={onChange} className={className} placeholder="بی مهلت" disabled={disabled} />
      {value && !disabled && (
        <button type="button" onClick={() => onChange('')} aria-label={`پاک کردن ${DUE_DATE_LABEL}`} title={`پاک کردن ${DUE_DATE_LABEL}`}
          className="shrink-0 p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer transition-colors">
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
