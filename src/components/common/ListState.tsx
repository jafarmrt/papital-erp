import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { errorMessageOf } from '../../utils';
import type { ReadState } from '../../lib/readState';

/** a list the server did not answer for is said so, with a button that reads again; it is never «empty» */
export const READ_FAILED_TITLE = 'اطلاعات این بخش از سرور خوانده نشد';
export const REFRESH_FAILED_TITLE = 'آخرین به‌روزرسانی از سرور خوانده نشد';
export const READ_FAILED_NOTE = 'پس خالی بودن این بخش به معنی ثبت نشدن اطلاعات نیست.';
export const READ_AGAIN = 'تلاش دوباره';

interface ReadAgainButtonProps {
  retry: () => unknown;
  className?: string;
}

/** «تلاش دوباره»: waits for the read it starts, and one press starts one read */
export function ReadAgainButton({ retry, className = '' }: ReadAgainButtonProps) {
  const [busy, setBusy] = useState(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => { shown.current = false; };
  }, []);
  const readAgain = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await retry();
    } catch {
      // the read keeps its own error, which this notice shows
    } finally {
      if (shown.current) setBusy(false);
    }
  };
  return (
    <button
      type="button"
      onClick={() => void readAgain()}
      disabled={busy}
      className={`inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold cursor-pointer disabled:cursor-wait print:hidden ${className}`}
    >
      <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
      {READ_AGAIN}
    </button>
  );
}

export interface ListStateProps {
  /** the read behind the list; 'local' for rows that never come from the server (the lines of a form) */
  read: ReadState | 'local';
  /** shown when the answer holds no row: a sentence, or the screen's own block */
  empty: ReactNode;
  /** what was not read, e.g. «فهرست کالاها خوانده نشد» */
  failedTitle?: string;
  /** shown in place of the spinner while the first answer is on its way */
  loading?: ReactNode;
  className?: string;
}

function EmptyText({ empty, className }: { empty: ReactNode; className: string }) {
  if (typeof empty !== 'string') return <>{empty}</>;
  return <div className={`p-8 text-center text-xs text-slate-500 dark:text-slate-300 ${className}`}>{empty}</div>;
}

/**
 * What stands in place of the rows of a list that has none (full review, package 9): loading, a failed read with «تلاش
 * دوباره», or the empty text (after a refresh that failed the earlier answer's empty text stays, with the failure above
 * it); the one place that decides between them. Shown under the list's own test for no rows:
 * `rows.length === 0 && <ListState read={readStateOf(query)} empty="…" />`. In a table use `ListStateRow`.
 * Guard: `scripts/empty-list-states.ts`, Vitest `listStateGuard.test.ts`.
 */
export function ListState({ read, empty, failedTitle = READ_FAILED_TITLE, loading, className = '' }: ListStateProps) {
  if (read !== 'local' && read.error && read.known) {
    // an earlier answer is on hand (an empty day, a search with no match): it stays, with the failure said above it
    return (
      <>
        <ReadNotice read={read} title={REFRESH_FAILED_TITLE} className={`m-2 text-start ${className}`} />
        <EmptyText empty={empty} className={className} />
      </>
    );
  }
  if (read !== 'local' && read.error) {
    return (
      <div role="alert" className={`flex flex-col items-center gap-2 p-8 text-center text-xs ${className}`}>
        <AlertTriangle className="w-7 h-7 text-rose-600" aria-hidden="true" />
        <p className="text-sm font-bold text-rose-700 dark:text-rose-300">{failedTitle}</p>
        <p className="max-w-md leading-6 text-slate-600 dark:text-slate-300">
          {errorMessageOf(read.error)} {READ_FAILED_NOTE}
        </p>
        <ReadAgainButton retry={read.retry} />
      </div>
    );
  }
  if (read !== 'local' && read.loading) {
    return loading !== undefined ? <>{loading}</> : (
      <div role="status" className={`flex items-center justify-center gap-2 p-8 text-xs text-slate-500 dark:text-slate-300 ${className}`}>
        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
        در حال خواندن…
      </div>
    );
  }
  return <EmptyText empty={empty} className={className} />;
}

/** `ListState` as the only row of a table */
export function ListStateRow({ colSpan, ...state }: ListStateProps & { colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan} className="p-0">
        <ListState {...state} />
      </td>
    </tr>
  );
}

interface ReadNoticeProps {
  read: ReadState;
  /** what was not read, e.g. «عددهای این صفحه خوانده نشد» */
  title?: string;
  className?: string;
}

/** a strip above numbers or fields that stay on screen while their read failed; nothing while the read is well */
export function ReadNotice({ read, title = READ_FAILED_TITLE, className = '' }: ReadNoticeProps) {
  if (!read.error) return null;
  return (
    <div role="alert" className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200 ${className}`}>
      <p className="flex min-w-0 items-center gap-2 leading-6">
        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span><b>{title}.</b> {errorMessageOf(read.error)}</span>
      </p>
      <ReadAgainButton retry={read.retry} />
    </div>
  );
}

interface ReadGateProps {
  read: ReadState;
  /** what was not read, e.g. «این گزارش از سرور خوانده نشد» */
  failedTitle?: string;
  loading?: ReactNode;
  className?: string;
  children: ReactNode;
}

/**
 * Numbers that would stand as zeros without an answer (a report, the cards of a dashboard): shown once there is an answer,
 * or while the read is switched off; until then its loading or its failure stands in their place.
 */
export function ReadGate({ read, failedTitle, loading, className, children }: ReadGateProps) {
  if (read.known) return <>{children}</>;
  return <ListState read={read} empty={children} failedTitle={failedTitle} loading={loading} className={className} />;
}
