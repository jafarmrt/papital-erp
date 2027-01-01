import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { formatPersianNumber } from '../../../utils';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { useVoucherListApproval, type ApprovalRun } from '../../../hooks/accounting/useVoucherListApproval';
import { APPROVAL_REFUSAL_LABELS, VOUCHER_APPROVAL_MAX, voucherNumbersText, type VoucherApprovalPreview } from '../../../lib/accounting/voucherApproval';
import { voucherFiltersText } from '../../../lib/accounting/voucherApprovalFilters';
import { batchApproveMessage } from '../../../lib/accounting/voucherBatch';
import type { VoucherListFilters } from '../../../lib/accounting/voucherList';
import { readStateOf, type ReadState } from '../../../lib/readState';
import { ListState } from '../../common/ListState';
import { Modal, ModalFooterActions } from '../../common/Modal';

interface ApproveListDraftsProps {
  /** the filters the list on screen was read with */
  filters: VoucherListFilters;
  /** the drafts of the list with those filters, whatever its status filter */
  drafts: number;
  /** after some of them were approved */
  onApproved: () => void;
}

/** v12: «تأیید همه پیش‌نویس‌های این فهرست»: every draft of the filter, not only the ones ticked on this page */
export function ApproveListDrafts({ filters, drafts, onApproved }: ApproveListDraftsProps) {
  const [open, setOpen] = useState(false);
  const shown = drafts > 0 && (filters.status === 'all' || filters.status === 'draft');
  if (!shown && !open) return null;
  return (
    <>
      {shown && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center gap-1.5 px-3 py-2 bg-white dark:bg-slate-800 border border-blue-300 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-xs font-bold rounded-xl transition cursor-pointer"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{voucherFiltersText(filters) ? 'تأیید همه پیش‌نویس‌های این فهرست' : 'تأیید همه پیش‌نویس‌ها'} ({formatPersianNumber(drafts)})</span>
        </button>
      )}
      {open && <ApproveListDraftsWindow filters={filters} onClose={ran => { setOpen(false); if (ran) onApproved(); }} />}
    </>
  );
}

function ApproveListDraftsWindow({ filters: listFilters, onClose: closeWindow }: { filters: VoucherListFilters; onClose: (ran: boolean) => void }) {
  // the list may be read again behind the window; the question stays about the filters it was opened with
  const [filters] = useState(listFilters);
  const { preview, run, approve, stop, readAgain } = useVoucherListApproval(filters);
  const [stopping, setStopping] = useState(false);
  const [ran, setRan] = useState(false);
  const onClose = () => closeWindow(ran);
  const read = readStateOf(preview);
  const answer = preview.isFetching || preview.isError ? null : preview.data ?? null;
  const running = run?.state === 'running';
  const more = run?.state === 'finished' && (run.stopped || run.error || (answer?.left ?? 0) > 0);

  const footer = running ? (
    <ModalFooterActions onCancel={() => { setStopping(true); stop(); }} cancelText={stopping ? 'پس از این بخش می‌ایستد...' : 'توقف'} />
  ) : run ? (
    <ModalFooterActions onCancel={onClose} cancelText="بستن" onConfirm={more ? () => { setStopping(false); readAgain(); } : undefined} confirmText="دیدن بقیه" />
  ) : (
    <ModalFooterActions
      onCancel={onClose}
      onConfirm={answer && answer.vouchers.length > 0 ? () => { setRan(true); void approve(answer); } : undefined}
      confirmText={`تأیید ${formatPersianNumber(answer?.vouchers.length ?? 0)} سند`}
    />
  );

  return (
    <Modal isOpen onClose={onClose} title="تأیید همه پیش‌نویس‌ها" icon={<CheckCircle2 className="w-5 h-5 text-blue-600" />} size="md"
      closeOnEscape={!running} closeOnBackdropClick={!running} closeDisabled={running} footer={footer}>
      <div className="space-y-3 text-sm text-slate-700 dark:text-slate-200 leading-7">
        {run ? <RunReport run={run} /> : answer ? <PreviewReport answer={answer} filters={filters} read={read} /> : (
          <ListState read={{ ...read, loading: preview.isFetching, error: preview.isFetching ? null : read.error }} failedTitle="پیش‌نویس‌های این فهرست از سرور خوانده نشد" empty="" />
        )}
      </div>
    </Modal>
  );
}

function PreviewReport({ answer, filters, read }: { answer: VoucherApprovalPreview; filters: VoucherListFilters; read: ReadState }) {
  const rial = useRialDisplay();
  const which = voucherFiltersText(filters);
  const forTheRest = answer.vouchers.length > 0 ? 'پس از این بار دوباره همین دکمه را بزنید، یا بازه تاریخ را کوتاه‌تر کنید.' : 'برای دیدن آن‌ها بازه تاریخ را کوتاه‌تر کنید.';
  return (
    <>
      <p className="text-xs text-slate-500 dark:text-slate-400">{which ? `سندهای پیش‌نویس با صافی ${which}` : 'همه سندهای پیش‌نویس، بی هیچ صافی'}</p>
      {answer.vouchers.length > 0 ? (
        <dl className="grid grid-cols-2 gap-3 text-center">
          <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40">
            <dt className="text-xs text-slate-600 dark:text-slate-400">تأیید می‌شود</dt>
            <dd className="font-black text-slate-900 dark:text-white">{formatPersianNumber(answer.vouchers.length)} سند</dd>
          </div>
          <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40">
            <dt className="text-xs text-slate-600 dark:text-slate-400">جمع مبلغ آن‌ها</dt>
            <dd className="font-black text-slate-900 dark:text-white break-words">{rial.money(answer.amount, answer.currency)}</dd>
          </div>
        </dl>
      ) : <ListState read={read} empty={<p className="font-bold">هیچ‌کدام از سندهای پیش‌نویس این فهرست را نمی‌توان اینجا تأیید کرد.</p>} />}
      {answer.left > 0 && <p>این خلاصه {formatPersianNumber(VOUCHER_APPROVAL_MAX)} پیش‌نویس قدیمی‌تر را دیده است؛ {formatPersianNumber(answer.left)} سند دیگر می‌ماند. {forTheRest}</p>}
      {answer.refused.length > 0 && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs leading-6">
          <p className="font-bold">این سندها پیش‌نویس می‌مانند:</p>
          <ul className="list-disc pr-4">
            {answer.refused.map(({ kind, voucherNumbers }) => (
              <li key={kind}>{formatPersianNumber(voucherNumbers.length)} سند ({voucherNumbersText(voucherNumbers)}): {APPROVAL_REFUSAL_LABELS[kind]}.</li>
            ))}
          </ul>
        </div>
      )}
      {answer.vouchers.length > 0 && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          سند تأییدشده در گزارش‌ها شمرده می‌شود. سندی که خود برنامه از فاکتور، خزانه، چک یا فیش حقوق صادر کرده پس از تأیید به پیش‌نویس برنمی‌گردد و فقط از همان جا باطل می‌شود.
        </p>
      )}
    </>
  );
}

function RunReport({ run }: { run: ApprovalRun }) {
  if (run.state === 'running') {
    return <p role="status" className="font-bold">{formatPersianNumber(run.asked)} از {formatPersianNumber(run.total)} سند بررسی شد؛ پنجره را نبندید...</p>;
  }
  return (
    <div role="status" className="space-y-2">
      <p className="font-bold">{batchApproveMessage(run)}</p>
      {run.stopped && <p>کار را پیش از پایان متوقف کردید؛ بقیه پیش‌نویس مانده است.</p>}
      {run.error && <p className="text-rose-700 dark:text-rose-300">کار نیمه‌تمام ماند: {run.error} با «دیدن بقیه» ببینید چه مانده است.</p>}
    </div>
  );
}
