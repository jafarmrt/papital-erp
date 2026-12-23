import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { CheckCircle2, FileSpreadsheet, RefreshCw, UploadCloud } from 'lucide-react';

interface StatementFilePickerProps {
  fileName: string | null;
  /** the text beside the name of the read file */
  summary: string;
  busy: boolean;
  onFile: (file: File) => void;
}

/** the box the bank's file is dropped on or picked from */
export function StatementFilePicker({ fileName, summary, busy, onFile }: StatementFilePickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDrag = (dragging: boolean) => (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(dragging);
  };
  const handleDrop = (e: DragEvent) => {
    handleDrag(false)(e);
    const file = e.dataTransfer.files?.[0];
    if (file && !busy) onFile(file);
  };
  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onFile(file);
    e.target.value = '';
  };

  const look = isDragging ? 'border-teal-500 bg-teal-50/50 dark:bg-teal-950/20'
    : fileName ? 'border-teal-300 dark:border-teal-700 bg-teal-50/20 dark:bg-teal-900/10 hover:border-teal-400'
      : 'border-slate-300 dark:border-slate-700 hover:border-teal-400 dark:hover:border-teal-600 bg-slate-50/50 dark:bg-slate-800/50';

  return (
    <>
      <input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" aria-label="فایل صورت‌حساب بانک" onChange={handleChange} className="hidden" />
      <button
        type="button"
        disabled={busy}
        onDragOver={handleDrag(true)}
        onDragLeave={handleDrag(false)}
        onDrop={handleDrop}
        onClick={() => inputRef.current?.click()}
        className={`w-full rounded-2xl border-2 border-dashed p-5 transition flex flex-col items-center justify-center gap-2 text-center cursor-pointer disabled:cursor-wait ${look}`}
      >
        {busy ? (
          <>
            <RefreshCw size={26} className="text-teal-600 animate-spin" />
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200">در حال خواندن فایل و پیدا کردن تراکنش‌ها...</span>
          </>
        ) : fileName ? (
          <>
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <FileSpreadsheet size={18} className="text-teal-600" />
              <bdi>{fileName}</bdi>
              <CheckCircle2 size={14} className="text-teal-600" />
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">{summary} برای فایل دیگر، اینجا کلیک کنید.</span>
          </>
        ) : (
          <>
            <UploadCloud size={26} className="text-teal-600 dark:text-teal-400" />
            <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">فایل اکسل یا CSV صورت‌حساب بانک را اینجا بکشید یا برای انتخاب کلیک کنید</span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xl leading-5">
              جدول فایل باید ستون تاریخ و ستون واریز و برداشت (یا مبلغ) داشته باشد. ستون‌هایی که برنامه پیدا می‌کند پس از خواندن فایل نشان داده می‌شود و می‌توانید آن‌ها را عوض کنید.
            </span>
          </>
        )}
      </button>
    </>
  );
}
