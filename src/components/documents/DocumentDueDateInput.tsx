import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { DUE_DATE_LABEL, isDueDay, UNREADABLE_DUE_DAY } from '../../lib/transactions/documentDueDate';
import { isoToJalaliDate, toPersianDigits } from '../../utils';
import { JalaliDateInput } from '../common/JalaliDateInput';

interface DocumentDueDateInputProps {
  id: string;
  /** ISO day, '' for none, or the typed text while it is no day (`dueDateError` refuses it) */
  value: string;
  onChange: (day: string) => void;
  className: string;
  disabled?: boolean;
  /** another optional day of a document («معتبر تا») names itself; without these it is the payment due day */
  label?: string;
  unreadableText?: string;
  placeholder?: string;
}

/**
 * v12 (full review fixes, package 11): the payment due day of a sales or purchase document. It is optional, so opening it picks
 * no day and it can be emptied; a text that is no day is neither saved nor taken as an empty field, and is shown in the message.
 */
export function DocumentDueDateInput({
  id, value, onChange, className, disabled, label = DUE_DATE_LABEL, unreadableText = UNREADABLE_DUE_DAY, placeholder = 'بی مهلت',
}: DocumentDueDateInputProps) {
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
  /**
   * The message waits until the text is finished: Tab leaves the field, or a click elsewhere closes its calendar. Not on the
   * loss of the focus, which comes when the mouse goes down: the message would move the button that is being pressed.
   */
  const [typing, setTyping] = useState(false);
  const unreadable = value !== '' && !isDueDay(value);
  const day = unreadable ? '' : value;
  const say = (next: string) => {
    setSaid(next);
    setTyping(true);
    onChange(next);
  };
  const renew = () => {
    // the field that had the focus leaves; the next Tab goes into the new one
    if (fieldRef.current?.contains(document.activeElement)) fieldRef.current.focus();
    setFields(fields + 1);
  };
  const clear = () => {
    say('');
    renew();
  };
  const closed = () => {
    setTyping(false);
    // from here on the field shows its day, not another writing of it («١٤٠٥/١١/٠٥») or a text that is none
    if (fieldRef.current?.querySelector('input')?.value !== toPersianDigits(isoToJalaliDate(day))) renew();
  };
  return (
    <div ref={fieldRef} tabIndex={-1} className="outline-none" onKeyDown={event => { if (event.key === 'Tab') setTyping(false); }}>
      <div className="flex items-center gap-1.5">
        <JalaliDateInput key={fields} id={id} value={day} onChange={say} onUnreadable={say} onClose={closed} optional className={className} placeholder={placeholder} disabled={disabled} />
        {value && !disabled && (
          <button type="button" onClick={clear} aria-label={`پاک کردن ${label}`} title={`پاک کردن ${label}`}
            className="shrink-0 p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer transition-colors">
            <X size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      {unreadable && !typing && <p role="alert" className="mt-1 text-[11px] text-rose-700 font-medium">«<bdi>{toPersianDigits(value)}</bdi>» خوانده نشد. {unreadableText}</p>}
    </div>
  );
}
