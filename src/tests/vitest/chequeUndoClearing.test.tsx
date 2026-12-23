import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Cheque, ChequeStatusHistory } from '../../types';
import { toPersianDigits } from '../../utils';

const undo = vi.fn<(vars: { id: number; reason: string; version: number }) => Promise<unknown>>(async () => ({}));
vi.mock('../../hooks/accounting/useChequeQueries', () => ({
  useChequeReconciliationReport: () => ({ data: [], loading: false }),
  useChequeMutations: () => ({ undoChequeClearing: { mutateAsync: undo, isPending: false } }),
}));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
const granted = new Set<string>();
vi.mock('../../contexts/AuthContext', () => ({
  useHasAnyPermission: (keys: readonly string[]) => keys.some(k => granted.has(k)),
  useHasPermission: (key: string) => granted.has(key),
}));

import { ChequesTab } from '../../components/accounting/ChequesTab';
import { CHEQUE_UNDO_CLEARING_PERMISSION, chequeStepLabel, clearingToUndo, standingChequeSteps } from '../../lib/treasury/chequeClearingUndo';
import { lastChequeStepDay } from '../../services/accounting/treasury/chequeDateOrder';
import { READ_OK } from './helpers/readStates';

const step = (status: ChequeStatusHistory['status'], date: string, more: Partial<ChequeStatusHistory> = {}): ChequeStatusHistory => ({ date, status, user: 'مدیر', notes: 'یادداشت', ...more });
const RECEIVED = step('received', '2026-11-01');
const COLLECTING = step('in_collection', '2026-11-05');
const CLEARED = step('passed', '2026-11-20');
const UNDONE = step('in_collection', '2026-12-01', { undone: { date: '2026-11-20', bankAccountId: 4, bankAccountTitle: 'بانک ملت' } });

describe('the steps of a cheque after a clearing was taken back', () => {
  it('drops the clearing and the step that took it back, and nothing else', () => {
    expect(standingChequeSteps([RECEIVED, COLLECTING, CLEARED, UNDONE])).toEqual([RECEIVED, COLLECTING]);
    const second = step('passed', '2026-11-10');
    expect(standingChequeSteps([RECEIVED, COLLECTING, CLEARED, UNDONE, second])).toEqual([RECEIVED, COLLECTING, second]);
    expect(standingChequeSteps([RECEIVED, CLEARED])).toEqual([RECEIVED, CLEARED]);
    expect(standingChequeSteps(null)).toEqual([]);
  });

  it('says which clearing an undo takes back, and nothing when the history does not', () => {
    expect(clearingToUndo([RECEIVED, COLLECTING, CLEARED])).toEqual({ clearing: CLEARED, previous: 'in_collection' });
    expect(clearingToUndo([RECEIVED, COLLECTING, CLEARED, UNDONE])).toBeNull();
    expect(clearingToUndo([CLEARED])).toBeNull();
    expect(clearingToUndo([step('returned', '2026-11-01'), CLEARED])).toBeNull();
    expect(clearingToUndo([])).toBeNull();
  });

  it('lets the next step be dated before the clearing that was taken back, never before a standing step', () => {
    expect(lastChequeStepDay('2026-11-01', [RECEIVED, COLLECTING, CLEARED], '2026-12-02')).toBe('2026-11-20');
    expect(lastChequeStepDay('2026-11-01', [RECEIVED, COLLECTING, CLEARED, UNDONE], '2026-12-02')).toBe('2026-11-05');
  });

  it('names the step of the undo in the history window', () => {
    expect(chequeStepLabel(CLEARED)).toBe('وصول شده (پاس شده)');
    expect(chequeStepLabel(UNDONE)).toBe('لغو وصول و بازگشت به «در جریان وصول (خوابانده به حساب)»');
  });
});

const cheque = (id: number, chequeNumber: string, more: Partial<Cheque>): Cheque => ({
  id, type: 'received', chequeNumber, bankName: 'ملت', issueDate: '2026-11-01', dueDate: '2026-11-15', amount: 6_000_000, currency: 'IRR',
  partyName: 'مشتری نمونه', status: 'passed', bankAccountId: 4, bankAccountTitle: 'بانک ملت', version: 3, statusHistory: [RECEIVED, COLLECTING, CLEARED], ...more,
} as Cheque);

function renderTab(cheques: Cheque[]) {
  render(
    <ChequesTab cheques={cheques} bankAccounts={[]} customers={[]} personnelList={[]} loading={false} read={READ_OK} onRefresh={() => undefined}
      onCreateCheque={async () => undefined} onUpdateStatus={async () => undefined} onDeleteCheque={async () => undefined} />,
  );
}

function menuItem(chequeNumber: string, label: string): HTMLButtonElement | undefined {
  const row = screen.getAllByText(toPersianDigits(chequeNumber))[0].closest('tr');
  if (!row) throw new Error('no cheque row');
  fireEvent.click(row.querySelector('button[title="عملیات بیشتر"]') as HTMLButtonElement);
  return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menu"] button')).find(b => (b.textContent ?? '').trim() === label);
}

describe('undoing a clearing in the cheque book', () => {
  beforeEach(() => { granted.clear(); granted.add(CHEQUE_UNDO_CLEARING_PERMISSION); undo.mockReset(); undo.mockResolvedValue({}); });
  afterEach(cleanup);

  it('is offered on a cleared cheque to a holder of its permission only', () => {
    renderTab([cheque(1, '200001', {}), cheque(2, '200002', { status: 'in_collection', statusHistory: [RECEIVED, COLLECTING] })]);
    expect(menuItem('200001', 'لغو وصول')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(menuItem('200002', 'لغو وصول')).toBeUndefined();
    cleanup();
    granted.clear();
    granted.add('accounting.cheques');
    renderTab([cheque(1, '200001', {})]);
    expect(menuItem('200001', 'لغو وصول')).toBeUndefined();
  });

  it('says what changes, asks for the reason and sends it with the version on the screen', async () => {
    renderTab([cheque(1, '200001', {})]);
    fireEvent.click(menuItem('200001', 'لغو وصول') as HTMLButtonElement);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('مبلغ از مانده «بانک ملت» کم می‌شود');
    expect(dialog.textContent).toContain('چک به «در جریان وصول (خوابانده به حساب)» برمی‌گردد');
    const send = within(dialog).getByRole('button', { name: 'لغو وصول' });
    fireEvent.click(send);
    expect(within(dialog).getByRole('alert').textContent).toContain('دلیل لغو وصول');
    expect(undo).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: ' چک دیگری بود ' } });
    fireEvent.click(send);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(undo).toHaveBeenCalledExactlyOnceWith({ id: 1, reason: 'چک دیگری بود', version: 3 });
  });

  it('keeps the window and shows the reason of the server when it refuses, and a paid cheque gives the money back', async () => {
    undo.mockRejectedValue(new Error('matched with the bank statement'));
    renderTab([cheque(3, '200003', { type: 'paid', statusHistory: [step('in_treasury', '2026-11-01'), CLEARED] })]);
    fireEvent.click(menuItem('200003', 'لغو وصول') as HTMLButtonElement);
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('مبلغ به مانده «بانک ملت» برمی‌گردد');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'اشتباه' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'لغو وصول' }));
    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toContain('matched with the bank statement'));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('the history window names the clearing that was taken back', () => {
    renderTab([cheque(1, '200001', { status: 'in_collection', statusHistory: [RECEIVED, COLLECTING, CLEARED, UNDONE] })]);
    fireEvent.click(menuItem('200001', 'تاریخچه گردش وضعیت') as HTMLButtonElement);
    expect(screen.getByText('لغو وصول و بازگشت به «در جریان وصول (خوابانده به حساب)»')).toBeTruthy();
  });
});

describe('the due day badge of a cheque', () => {
  it('counts the days in Persian digits', () => {
    const today = Date.now();
    const day = (shift: number) => new Date(today + shift * 86_400_000).toISOString().slice(0, 10);
    renderTab([cheque(31, 'A-31', { status: 'received', dueDate: day(12) }), cheque(32, 'A-32', { status: 'received', dueDate: day(-12) })]);
    const badges = screen.getAllByText(/روز (مانده|گذشته)/).map(e => e.textContent ?? '');
    expect(badges.length).toBeGreaterThanOrEqual(2);
    expect(badges.filter(text => /[0-9]/.test(text))).toEqual([]);
  });
});
