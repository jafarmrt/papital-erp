import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { fetchJson } = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  isAbortError: (err: unknown) => (err as { name?: string } | null)?.name === 'AbortError',
}));

import { VoucherReversalModal } from '../../components/accounting/VoucherReversalModal';
import { voucherConfirmTexts, voucherLockNote, voucherRowActions } from '../../lib/accounting/voucherRowActions';
import { VoucherRowMenu } from '../../components/accounting/vouchers/VoucherRowMenu';
import { AutomationStatusView } from '../../components/accounting/reports/AutomationStatusView';
import { automationRow, summarizeAutomation } from '../../lib/accounting/automationStatus';
import { batchFinalizeMessage } from '../../lib/accounting/voucherBatch';
import type { JournalVoucher } from '../../types';

// Package 3 PR «و»: the journal voucher page offers only what the server accepts.

const voucher = (extra: Partial<JournalVoucher>): JournalVoucher => ({
  id: 5, voucherNumber: 12, date: '2026-10-01', voucherType: 'general', status: 'approved', totalDebit: 1000, totalCredit: 1000,
  description: 'test', items: [], ...extra,
} as JournalVoucher);

function renderWithClient(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => { fetchJson.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('voucher row menu follows the server rules (TD-568, B03-26)', () => {
  it('offers per status only the actions the server accepts', () => {
    expect(voucherRowActions({ status: 'draft' })).toEqual(['edit', 'delete', 'workflow']);
    // approved: no direct edit (the server edits drafts only)
    expect(voucherRowActions({ status: 'approved' })).toEqual(['revert_to_draft', 'reverse', 'correct', 'workflow']);
    // permanent: no correction (the server refuses to correct a permanent voucher)
    expect(voucherRowActions({ status: 'permanent' })).toEqual(['reverse', 'workflow']);
    // a reversal is neither reversed, corrected nor put back to draft (TD-1239)
    expect(voucherRowActions({ status: 'approved', referenceNumber: 'REV-V31' })).toEqual(['workflow']);
    expect(voucherRowActions({ status: 'permanent', referenceNumber: 'VOID-REPOST-V31' })).toEqual(['workflow']);
  });

  it('a reversed voucher offers no second reversal, correction or revert, and says why (TD-1239)', () => {
    for (const status of ['approved', 'permanent']) {
      expect(voucherRowActions({ status, reversedByVoucherNumber: '57' })).toEqual(['workflow']);
    }
    expect(voucherLockNote({ status: 'approved', reversedByVoucherNumber: '57' })).toContain('سند شماره ۵۷ برگشت خورده است');
    expect(voucherLockNote({ status: 'approved', referenceNumber: 'REV-V31' })).toContain('سند برگشت است');
    expect(voucherLockNote({ status: 'approved' })).toBeNull();
  });

  it('a draft reversal is only deleted, and the voucher it reverses says that it waits (v12)', () => {
    expect(voucherRowActions({ status: 'draft', referenceNumber: 'REV-V31' })).toEqual(['delete', 'workflow']);
    expect(voucherLockNote({ status: 'draft', referenceNumber: 'REV-V31' })).toContain('حذفش کنید');
    const waiting = { status: 'approved', reversedByVoucherNumber: '57', reversalPending: true };
    expect(voucherRowActions(waiting)).toEqual(['workflow']);
    expect(voucherLockNote(waiting)).toContain('۵۷ پیش‌نویس است و پس از تأیید اثر می‌کند');
    // the draft that replaces a corrected voucher is deleted by an approver
    expect(voucherRowActions({ status: 'draft', referenceNumber: 'CORR-V31' }, { canApprove: false })).toEqual(['edit', 'workflow']);
    expect(voucherRowActions({ status: 'draft', referenceNumber: 'CORR-V31' }, { canApprove: true })).toEqual(['edit', 'delete', 'workflow']);
  });

  it('the reversal window tells a user without the approve key that the reversal waits (v12)', () => {
    const view = (canApprove?: boolean) => renderWithClient(<VoucherReversalModal isOpen onClose={vi.fn()} voucher={voucher({})} onConfirm={vi.fn()} canApprove={canApprove} />);
    view(false);
    expect(screen.getByRole('note').textContent).toContain('تا تأیید کاربر دیگر سر جایش می‌ماند');
    expect(screen.getByText('ثبت پیش‌نویس سند برگشتی')).toBeTruthy();
    cleanup();
    view();
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('locks the vouchers of a source or of a fiscal-year closing and says why', () => {
    for (const status of ['draft', 'approved', 'permanent']) {
      expect(voucherRowActions({ status, sourceKind: 'document' })).toEqual(['workflow']);
      expect(voucherRowActions({ status, sourceFiscalYear: 1404 })).toEqual(['workflow']);
    }
    expect(voucherLockNote({ status: 'approved', sourceKind: 'treasury' })).toContain('تراکنش خزانه را ابطال کنید');
    expect(voucherLockNote({ status: 'approved', sourceFiscalYear: 1404 })).toContain('بازگشایی سال ۱۴۰۴');
    expect(voucherLockNote({ status: 'approved' })).toBeNull();
  });

  it('renders the menu of an approved manual voucher without a direct edit item and runs the chosen action', () => {
    const onAction = vi.fn();
    render(<VoucherRowMenu voucher={voucher({ status: 'approved' })} onAction={onAction} />);
    const labels = screen.getAllByRole('menuitem').map(b => b.textContent);
    expect(labels).toEqual(['بازگشت به پیش‌نویس', 'صدور سند برگشتی (ابطال سند)', 'صدور سند اصلاحی جایگزین', 'گردش کار تأیید سند']);
    fireEvent.click(screen.getByText('صدور سند برگشتی (ابطال سند)'));
    expect(onAction).toHaveBeenCalledWith('reverse', expect.objectContaining({ id: 5 }));
  });

  it('offers back to draft only to a holder of the approve key (TD-965)', () => {
    expect(voucherRowActions({ status: 'approved' }, { canApprove: false })).toEqual(['reverse', 'correct', 'workflow']);
    expect(voucherRowActions({ status: 'approved' }, { canApprove: true })).toEqual(['revert_to_draft', 'reverse', 'correct', 'workflow']);
    render(<VoucherRowMenu voucher={voucher({ status: 'approved' })} onAction={vi.fn()} canApprove={false} />);
    expect(screen.getAllByRole('menuitem').map(b => b.textContent)).not.toContain('بازگشت به پیش‌نویس');
  });

  it('shows only the lock note and the workflow for an invoice voucher', () => {
    render(<VoucherRowMenu voucher={voucher({ status: 'draft', sourceKind: 'document' })} onAction={vi.fn()} />);
    expect(screen.getAllByRole('menuitem').map(b => b.textContent)).toEqual(['گردش کار تأیید سند']);
    expect(screen.getByText(/این سند را سند انبار یا فاکتور صادر کرده است/)).toBeTruthy();
  });

  it('confirm texts promise no path the server lacks and use Persian digits', () => {
    const finalize = voucherConfirmTexts('finalize', { status: 'approved', voucherNumber: 12 });
    expect(finalize.message).not.toContain('سند اصلاحی');
    expect(finalize.message).toContain('سند شماره ۱۲');
    expect(voucherConfirmTexts('finalize', { status: 'approved', voucherNumber: 12, sourceKind: 'payroll' }).message).toContain('ابطال فیش حقوق');
    // v12: sources that are changed on their own page are never said to be voided
    const ways = { purchase_correction: 'یک اصلاح بهای دیگر', purchase_cost: 'آن هزینه را لغو کنید', purchase_cost_cancel: 'هزینه را دوباره ثبت کنید', opening_correction: 'در کاردکس همان کالا', stock_value: 'فقط تأیید می‌شود' };
    for (const [sourceKind, way] of Object.entries(ways)) {
      const { message } = voucherConfirmTexts('finalize', { status: 'approved', voucherNumber: 12, sourceKind });
      expect(message).toContain(way);
      expect(message).not.toContain('ابطال');
    }
    const approve = voucherConfirmTexts('approve', { status: 'draft', voucherNumber: 7 });
    expect(approve.confirmText).toBe('بله، تأیید شود');
    expect(approve.confirmText).not.toContain('ثبت قطعی');
  });
});

describe('batch finalize message (TD-556, B03-14)', () => {
  it('counts what was finalized and names each refusal', () => {
    expect(batchFinalizeMessage({ finalizedCount: 2, refused: [] })).toBe('۲ سند قطعی و دائم شد.');
    expect(batchFinalizeMessage({ finalizedCount: 1, refused: [
      { id: 40, voucherNumber: 12, reason: 'سند پیش‌تر قطعی شده است' },
      { id: 99, voucherNumber: null, reason: 'سند یافت نشد' },
    ] })).toBe('۱ سند قطعی و دائم شد؛ ۲ سند قطعی نشد: سند ۱۲ (سند پیش‌تر قطعی شده است)، سند ۹۹ (سند یافت نشد).');
  });
});

describe('automation status panel (TD-560, B03-18)', () => {
  it('summary: coverage reaches 100 only when every needed voucher exists', () => {
    const rows = [automationRow('invoice', { totalDocs: 1000, needVoucher: 1000, withVoucher: 999 }), automationRow('transfer', { totalDocs: 4, needVoucher: 0, withVoucher: 0 })];
    const summary = summarizeAutomation(rows);
    expect(summary.coveragePercent).toBe(99);
    expect(summary.missingTypes).toEqual([{ docType: 'invoice', label: 'فاکتور فروش', missingVoucher: 1 }]);
  });

  it('shows stock counts as automatic, transfers as without financial effect, and warns only for types missing a voucher', async () => {
    const report = [
      automationRow('invoice', { totalDocs: 3, needVoucher: 3, withVoucher: 2 }),
      automationRow('audit', { totalDocs: 3, needVoucher: 3, withVoucher: 3 }),
      automationRow('transfer', { totalDocs: 2, needVoucher: 0, withVoucher: 0 }),
    ];
    fetchJson.mockResolvedValue({ report, summary: summarizeAutomation(report) });
    renderWithClient(<AutomationStatusView />);
    await screen.findByText('سند انبارگردانی');
    expect(screen.getByText('بی اثر مالی')).toBeTruthy();
    expect(screen.getByText('خودکار، برای اختلاف ارزش‌دار')).toBeTruthy();
    const banner = screen.getByText(/اسناد نهایی بی سند حسابداری:/).parentElement?.textContent ?? '';
    expect(banner).toContain('«فاکتور فروش» ۱ سند');
    expect(banner).not.toContain('انبارگردانی');
    expect(document.body.textContent).not.toContain('نیازمند صدور دستی');
    expect(document.body.textContent).not.toContain('پیش‌فاکتور');
  });
});
