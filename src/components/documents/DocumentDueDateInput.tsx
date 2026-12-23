import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { DUE_DATE_LABEL, isDueDay, UNREADABLE_DUE_DAY } from '../../lib/transactions/documentDueDate';
import { toPersianDigits } from '../../utils/persianNumber';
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
 * v12 (full review fixes, package 11): the payment due day of a sales or purchase document. It is optional, so opening it picks
 * no day and it can be emptied; a text that is no day is neither saved nor taken as an empty field, and is shown in the message.
 */
export function DocumentDueDateInput({ id, value, onChange, className, disabled }: DocumentDueDateInputProps) {
  const fieldRef = useRef<HTMLDivElement>(null);
  /** a new field each time it is to forget what was typed: the picker keeps a text that never became its value, or rolls it on to another day */
  const [fields, setFields] = useState(0);
  /** what the field itself said last */
  const [said, setSaid] = useState(value);
  if (value !== said) {
    // changed from outside, as by a form that starts again
    setSaid(value);
    setFields(fields + 1);
  }
  const unreadable = value !== '' && !isDueDay(value);
  const say = (day: string) => {
    setSaid(day);
    onChange(day);
  };
  const empty = () => {
    // the field that had the focus leaves; the next Tab goes into the new one
    if (fieldRef.current?.contains(document.activeElement)) fieldRef.current.focus();
    setFields(fields + 1);
  };
  const clear = () => {
    say('');
    empty();
  };
  return (
    <div ref={fieldRef} tabIndex={-1} className="outline-none">
      <div className="flex items-center gap-1.5">
        <JalaliDateInput key={fields} id={id} value={unreadable ? '' : value} onChange={say} onUnreadable={say} onClose={unreadable ? empty : undefined} optional className={className} placeholder="بی مهلت" disabled={disabled} />
        {value && !disabled && (
          <button type="button" onClick={clear} aria-label={`پاک کردن ${DUE_DATE_LABEL}`} title={`پاک کردن ${DUE_DATE_LABEL}`}
            className="shrink-0 p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer transition-colors">
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      {unreadable && <p role="status" className="mt-1 text-[11px] text-rose-700 font-medium">«<bdi>{toPersianDigits(value)}</bdi>» خوانده نشد. {UNREADABLE_DUE_DAY}</p>}
    </div>
  );
}
