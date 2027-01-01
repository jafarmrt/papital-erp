import React, { useState } from 'react';
import { toast } from 'react-hot-toast';
import { errorMessageOf } from '../../../utils';

/** «ابطال» of a row of a list: the button, then the reason in its place */
export const VoidWithReason: React.FC<{ name: string; isPending: boolean; onVoid: (reason: string) => Promise<void>; onTyping?: (reason: string) => void }> = ({ name, isPending, onVoid, onTyping }) => {
  const [reason, setReason] = useState<string | null>(null);
  const change = (value: string | null) => { setReason(value); onTyping?.(value ?? ''); };
  if (reason === null) {
    return (
      <button type="button" aria-label={`ابطال ${name}`} onClick={() => change('')}
        className="px-2 py-1 text-[11px] font-bold text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-900/20">
        ابطال
      </button>
    );
  }
  const submit = async () => {
    if (!reason.trim()) { toast.error('دلیل ابطال را بنویسید.'); return; }
    try {
      await onVoid(reason.trim());
      change(null);
    } catch (err) {
      toast.error(errorMessageOf(err));
    }
  };
  return (
    <span className="flex flex-wrap items-center gap-1">
      <input type="text" aria-label={`دلیل ابطال ${name}`} value={reason} placeholder="دلیل ابطال" onChange={e => change(e.target.value)}
        className="px-2 py-1 text-[11px] border border-slate-300 dark:border-slate-600 dark:bg-slate-700 rounded-lg" />
      <button type="button" onClick={() => void submit()} disabled={isPending} className="px-2 py-1 text-[11px] font-bold text-white bg-rose-600 rounded-lg disabled:opacity-50">تأیید</button>
      <button type="button" onClick={() => change(null)} className="px-2 py-1 text-[11px]">انصراف</button>
    </span>
  );
};
