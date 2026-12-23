import { useId } from 'react';
import { MessageSquare, X, Send } from 'lucide-react';
import { DailyWorkLog } from '../../types';
import { DAILY_LOG_MANAGER_NOTES_MAX } from '../../lib/dailyLogs/dailyLogLimits';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';

interface DailyLogReviewModalProps {
  reviewModalLog: DailyWorkLog | null;
  onClose: () => void;
  reviewNotes: string;
  setReviewNotes: (notes: string) => void;
  isSubmittingReview: boolean;
  onSaveReview: () => void;
}

/**
 * v9.0.261 (TD-637, finding B13-12): the review notes reach only the log's author, so the form offers no «@» and says
 * so; it never promises a notification to anyone else.
 */
export function DailyLogReviewModal({
  reviewModalLog,
  onClose,
  reviewNotes,
  setReviewNotes,
  isSubmittingReview,
  onSaveReview,
}: DailyLogReviewModalProps) {
  const fieldId = useId();
  const close = useAskBeforeClose(onClose, reviewNotes, { open: reviewModalLog !== null });
  if (!reviewModalLog) return null;
  // v11 phase 6.1a (review 5 of #403): the stored review stays in sight while the notes differ from it, so a manager
  // whose draft was kept after another manager's review reads that review before replacing it
  const storedNotes = reviewModalLog.manager_notes || reviewModalLog.managerNotes || '';

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 font-farsi text-right">
      <DialogLayer onClose={close} />
      <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden text-right max-h-[85vh] flex flex-col">
        <div className="p-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-emerald-400" />
            <h3 className="font-bold text-sm">ثبت بازخورد مدیریتی</h3>
          </div>
          <button aria-label="بستن"
            onClick={close}
            className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto">
          <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100 text-xs">
            <p className="font-bold text-slate-800">{reviewModalLog.title}</p>
            <p className="text-slate-500 text-[11px]">نویسنده: {reviewModalLog.user_full_name || reviewModalLog.username}</p>
          </div>

          {storedNotes.trim() && storedNotes !== reviewNotes && (
            <div className="p-2.5 bg-amber-50 rounded-xl border border-amber-100 text-xs max-h-32 overflow-y-auto">
              <p className="font-bold text-amber-900 mb-1">بازخورد ثبت‌شده:</p>
              <p className="text-slate-700 whitespace-pre-wrap break-words">{storedNotes}</p>
            </div>
          )}

          <div>
            <label htmlFor={`${fieldId}-review-notes`} className="block text-xs font-bold text-slate-700 mb-1">
              یادداشت و دستور مدیریتی:
            </label>
            <textarea
              id={`${fieldId}-review-notes`}
              rows={3}
              placeholder="بازخورد، راهنمایی یا دستورات لازم را اینجا بنویسید..."
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              maxLength={DAILY_LOG_MANAGER_NOTES_MAX}
              className="w-full p-2.5 border border-slate-200 rounded-xl text-xs focus:bg-white focus:outline-hidden"
            />
            <p className="text-[10px] text-slate-400 mt-1">اعلان بازخورد فقط برای نویسنده گزارش فرستاده می‌شود.</p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={close}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-bold cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="button"
              disabled={isSubmittingReview}
              onClick={onSaveReview}
              className="px-4 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-xs flex items-center gap-1 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {isSubmittingReview ? 'در حال ثبت...' : 'ثبت و ارسال اعلان به نویسنده'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
