/**
 * v12: «با پیش‌نویس‌ها» of the financial reports, the project report and the accounting overview. Without it they count approved
 * and permanent vouchers only. With it the drafts are counted as if they were approved, so the page calls itself a preview
 * (`UncountedDraftsNotice`); the closing of a year and the official journal book never count a draft.
 */
export function IncludeDraftsToggle({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label
      className="no-print flex items-center gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
      title="پیش‌نمایش: سندهای پیش‌نویس هم شمرده می‌شوند، انگار تأیید شده‌اند؛ بی این گزینه فقط سندهای تأییدشده و دائم شمرده می‌شوند"
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={e => onChange(e.target.checked)}
        className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
      />
      با پیش‌نویس‌ها
    </label>
  );
}

/** the mark of a row that came from a draft voucher */
export function DraftRowMark() {
  return <span className="mx-1 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 text-[10px] font-bold whitespace-nowrap">پیش‌نویس</span>;
}
