import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { DUE_DATE_LABEL, isDueDay, UNREADABLE_DUE_DAY } from '../../lib/transactions/documentDueDate';
import { JalaliDateInput } from '../common/JalaliDateInput';

interface DocumentDueDateInputProps {
  id: string;
  /** ISO day, '' for none, or the typed text while it is no day (`dueDateError` refuses it) */
  value: string;
  onChange: (day: string) => void;
  className: string;
  disabled?: boolean;
}

/**
 * v12 (full review fixes, package 11): the payment due day of a sales or purchase document. It is optional, so it can be
 * emptied; a text that is no day is neither saved nor taken as an empty field.
 */
export function DocumentDueDateInput({ id, value, onChange, className, disabled }: DocumentDueDateInputProps) {
  const fieldRef = useRef<HTMLDivElement>(null);
  /** a new field after each clearing: the picker keeps a typed text that never became its value */
  const [cleared, setCleared] = useState(0);
  const unreadable = value !== '' && !isDueDay(value);
  const clear = () => {
    setCleared(cleared + 1);
    onChange('');
    // the button leaves with the day; the next Tab goes into the field
    fieldRef.current?.focus();
  };
  return (
    <div ref={fieldRef} tabIndex={-1} className="outline-none">
      <div className="flex items-center gap-1.5">
        <JalaliDateInput key={cleared} id={id} value={unreadable ? '' : value} onChange={onChange} onUnreadable={onChange} className={className} placeholder="بی مهلت" disabled={disabled} />
        {value && !disabled && (
          <button type="button" onClick={clear} aria-label={`پاک کردن ${DUE_DATE_LABEL}`} title={`پاک کردن ${DUE_DATE_LABEL}`}
            className="shrink-0 p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer transition-colors">
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      {unreadable && <p role="status" className="mt-1 text-[11px] text-rose-700 font-medium">{UNREADABLE_DUE_DAY}</p>}
    </div>
  );
}
