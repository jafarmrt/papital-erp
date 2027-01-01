import React, { useState } from 'react';
import { FolderKanban, RefreshCw } from 'lucide-react';
import { formatPersianNumber, formatPersianDate, codeInText, formatPersianCode } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { useProjectDetailQuery, useProjectSummaryQuery } from '../../../hooks/accounting/usePartyProjectReportQueries';
import { ListStateRow, ReadNotice, REFRESH_FAILED_TITLE } from '../../common/ListState';
import { readStateOf } from '../../../lib/readState';
import { ReportPrintHeader } from '../../reports/ReportPrintHeader';
import { isDraftPreview } from '../../../lib/accounting/uncountedDrafts';
import { draftPreviewMeta } from './FinancialPrintHeader';
import { DraftRowMark } from './IncludeDraftsToggle';
import { UncountedDraftsNotice } from './UncountedDraftsNotice';

// V10-6.1: گزارش حسابداری per-project — خلاصه گردش + ریز با تراز جاری (فیلتر پروژه)
// v12: its drafts are named, and `includeDrafts` («با پیش‌نویس‌ها») counts them as a preview
export const ProjectReportView: React.FC<{ includeDrafts?: boolean }> = ({ includeDrafts = false }) => {
  const rial = useRialDisplay();
  const curLbl = rial.label;

  const [chosenProjectId, setSelectedProjectId] = useState<number | ''>('');
  // React Query: پروژه انتخاب‌شده بخشی از کلید است؛ پاسخ دیررس پروژه قبلی جای ریز پروژه تازه را نمی‌گیرد
  const summaryQuery = useProjectSummaryQuery(includeDrafts);
  // a project of drafts only leaves the list, and its rows with it, once the drafts are not counted
  const selectedProjectId = summaryQuery.data?.rows.some(s => s.projectId === chosenProjectId) ? chosenProjectId : '';
  const detailQuery = useProjectDetailQuery(selectedProjectId === '' ? null : Number(selectedProjectId), includeDrafts);
  const summaryRead = readStateOf(summaryQuery);
  const detailRead = readStateOf(detailQuery);
  const summary = summaryQuery.data?.rows ?? [];
  const drafts = summaryQuery.data?.drafts;
  const loading = summaryQuery.isFetching;
  const detail = selectedProjectId === '' ? [] : (detailQuery.data ?? []);
  const detailLoading = detailQuery.isFetching;

  const loadSummary = () => { void summaryQuery.refetch(); };

  const handleSelectProject = (projectId: number | '') => {
    setSelectedProjectId(projectId);
  };

  const selectedSummary = summary.find(s => s.projectId === selectedProjectId);

  return (
    <div className="space-y-4">
      <ReportPrintHeader title="گزارش حسابداری پروژه‌ها" meta={draftPreviewMeta(isDraftPreview(drafts))} />
      <UncountedDraftsNotice drafts={drafts} missingFrom="در این گزارش" />
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-3 bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm no-print">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-indigo-50 dark:bg-indigo-950/50 rounded-xl text-indigo-600 dark:text-indigo-400">
            <FolderKanban className="w-5 h-5" />
          </div>
          <div>
            <h4 className="font-bold text-slate-900 dark:text-white text-sm">گزارش حسابداری پروژه‌ها</h4>
            <p className="text-xs text-slate-500 dark:text-slate-400">گردش بدهکار/بستانکار اسناد حسابداری مرتبط با هر پروژه و ریز تراکنش‌ها با تراز جاری</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select aria-label="پروژه"
            value={selectedProjectId === '' ? '' : String(selectedProjectId)}
            onChange={(e) => handleSelectProject(e.target.value === '' ? '' : Number(e.target.value))}
            className="px-3 py-2 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-indigo-500 min-w-[220px]"
          >
            <option value="">-- انتخاب پروژه برای مشاهده ریز --</option>
            {summary.map(s => (
              <option key={s.projectId} value={s.projectId}>
                {s.projectCode ? `${codeInText(s.projectCode)} - ` : ''}{s.projectTitle}
              </option>
            ))}
          </select>
          <button
            onClick={() => loadSummary()}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold rounded-xl transition"
          >
            <RefreshCw className={loading ? 'w-4 h-4 animate-spin' : 'w-4 h-4'} />
            به‌روزرسانی
          </button>
        </div>
      </div>

      {/* Summary Table */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden">
        {summary.length > 0 && <ReadNotice read={summaryRead} title={REFRESH_FAILED_TITLE} className="m-3" />}
        <table className="w-full text-right border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-black">
              <th className="p-3">کد پروژه</th>
              <th className="p-3">عنوان پروژه</th>
              <th className="p-3 text-center">تعداد ردیف</th>
              <th className="p-3 text-center">{`گردش بدهکار (${curLbl})`}</th>
              <th className="p-3 text-center">{`گردش بستانکار (${curLbl})`}</th>
              <th className="p-3 text-center">تراز</th>
              <th className="p-3 text-center no-print">ریز گردش</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-bold">
            {loading ? (
              <tr><td colSpan={7} className="p-8 text-center text-slate-500 animate-pulse">در حال محاسبه...</td></tr>
            ) : summary.length === 0 ? (
              <ListStateRow colSpan={7} read={summaryRead} failedTitle="این گزارش از سرور خوانده نشد" empty={drafts && drafts.count > 0
                ? 'هنوز سند تأییدشده‌ای با ردیف پروژه نیست؛ برای دیدن سندهای پیش‌نویس، «با پیش‌نویس‌ها» را بزنید.'
                : 'هنوز ردیفی با تفصیلی پروژه در اسناد حسابداری ثبت نشده است.'} />
            ) : (
              summary.map(s => (
                <tr
                  key={s.projectId}
                  onClick={() => handleSelectProject(s.projectId)}
                  className={`hover:bg-slate-50/60 dark:hover:bg-slate-900/40 cursor-pointer ${selectedProjectId === s.projectId ? 'bg-indigo-50/60 dark:bg-indigo-950/30' : ''}`}
                >
                  <td className="p-3 font-mono text-slate-600 dark:text-slate-300"><CodeText value={s.projectCode} fallback="-" /></td>
                  <td className="p-3 text-slate-800 dark:text-slate-200">{s.projectTitle}</td>
                  <td className="p-3 text-center font-mono text-slate-600 dark:text-slate-300">{formatPersianNumber(s.entriesCount)}</td>
                  <td className="p-3 text-center font-mono text-slate-700 dark:text-slate-300">{rial.number(s.totalDebit)}</td>
                  <td className="p-3 text-center font-mono text-slate-700 dark:text-slate-300">{rial.number(s.totalCredit)}</td>
                  <td className={`p-3 text-center font-mono font-black ${s.balance >= 0 ? 'text-blue-700 dark:text-blue-400' : 'text-rose-700'}`}>
                    {rial.amount(s.balance)}
                  </td>
                  <td className="p-3 text-center no-print">
                    <span className="text-indigo-600 dark:text-indigo-400 text-[10px]">مشاهده ←</span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Detail Table */}
      {selectedProjectId !== '' && (
        <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-700">
            <h5 className="text-xs font-black text-slate-700 dark:text-slate-200">
              ریز گردش پروژه: {selectedSummary?.projectTitle || '-'} {selectedSummary?.projectCode ? `(${codeInText(selectedSummary.projectCode)})` : ''}
            </h5>
          </div>
          {detail.length > 0 && <ReadNotice read={detailRead} title={REFRESH_FAILED_TITLE} className="m-3" />}
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-black">
                <th className="p-2.5">شماره سند</th>
                <th className="p-2.5">تاریخ</th>
                <th className="p-2.5">کد حساب</th>
                <th className="p-2.5">عنوان حساب</th>
                <th className="p-2.5">شرح</th>
                <th className="p-2.5 text-center">{`بدهکار (${curLbl})`}</th>
                <th className="p-2.5 text-center">{`بستانکار (${curLbl})`}</th>
                <th className="p-2.5 text-center">تراز جاری</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-bold">
              {detailLoading ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500 animate-pulse">در حال دریافت ریز گردش...</td></tr>
              ) : detail.length === 0 ? (
                <ListStateRow colSpan={8} read={detailRead} failedTitle="گردش این پروژه از سرور خوانده نشد" empty="گردشی برای این پروژه یافت نشد." />
              ) : (
                detail.map((d, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40">
                    <td className="p-2.5 font-mono text-slate-700 dark:text-slate-300">{formatPersianCode(d.voucherNumber)}{d.isDraft && <DraftRowMark />}</td>
                    <td className="p-2.5 font-mono text-slate-600 dark:text-slate-400">{formatPersianDate(d.voucherDate)}</td>
                    <td className="p-2.5 font-mono text-slate-600 dark:text-slate-400" dir="ltr"><CodeText value={d.accountCode} fallback="-" /></td>
                    <td className="p-2.5 text-slate-700 dark:text-slate-300">{d.accountName || '-'}</td>
                    <td className="p-2.5 text-slate-600 dark:text-slate-400 max-w-[200px] truncate" title={d.lineDescription || d.voucherDescription}>
                      {d.lineDescription || d.voucherDescription || '-'}
                    </td>
                    <td className="p-2.5 text-center font-mono text-slate-700 dark:text-slate-300">{d.debit > 0 ? rial.number(d.debit) : '-'}</td>
                    <td className="p-2.5 text-center font-mono text-slate-700 dark:text-slate-300">{d.credit > 0 ? rial.number(d.credit) : '-'}</td>
                    <td className={`p-2.5 text-center font-mono font-black ${d.runningBalance >= 0 ? 'text-blue-700 dark:text-blue-400' : 'text-rose-600'}`}>
                      {rial.amount(d.runningBalance)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
