import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { ChequeStatus } from '../../types';

const held = new Set<string>();
vi.mock('../../contexts/AuthContext', () => ({ useHasAnyPermission: (keys: readonly string[]) => keys.some(k => held.has(k)) }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useRialDisplay: () => rialDisplayOf('IRR') };
});
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));

import { ChequeFundsLegend, ChequeFundsNote } from '../../components/accounting/treasury/ChequeFundsNote';
import { messengerLinkPath, messengerNotificationText } from '../../lib/notifications/notificationCategories';
import { chequeReminderDaysError, isDefaultSettingValue, readChequeReminderDays, resolveChequeReminderDays } from '../../lib/settings/settingValues';
import { chequeFiltersFromAddress } from '../../lib/treasury/chequeList';
import { businessMomentOf, chequeReminderLink, chequeReminderNotice, chequeReminderType, chequeReminderWindow } from '../../lib/treasury/chequeReminder';

afterEach(cleanup);

describe('the reminder of a cheque', () => {
  const today = '2026-12-23';
  const text = (type: 'paid' | 'received', dueDate: string) => chequeReminderNotice({ type, chequeNumber: '120045', dueDate }, today);

  it('names the kind, the number and the day of the cheque', () => {
    expect(text('received', '2026-12-26')).toEqual({ title: 'سررسید چک نزدیک است', message: 'چک دریافتی شمارهٔ ۱۲۰۰۴۵، ۳ روز دیگر (۱۴۰۵/۱۰/۰۵) سررسید می‌شود.' });
    expect(text('received', '2026-12-24').message).toContain('، فردا (۱۴۰۵/۱۰/۰۳) سررسید می‌شود.');
    expect(text('paid', today)).toEqual({ title: 'سررسید چک امروز است', message: 'چک پرداختی شمارهٔ ۱۲۰۰۴۵، امروز (۱۴۰۵/۱۰/۰۲) سررسید می‌شود. حساب آن باید ماندهٔ کافی داشته باشد.' });
    expect(text('paid', '2026-12-21')).toEqual({ title: 'سررسید چک گذشته است', message: 'چک پرداختی شمارهٔ ۱۲۰۰۴۵، در ۱۴۰۵/۰۹/۳۰ سررسید شد و هنوز باز است.' });
  });

  it('is of the coming kind until the day before, over a month and a year end too', () => {
    expect(chequeReminderWindow('2026-12-30', 3)).toEqual({ from: '2026-12-27', to: '2027-01-02' });
    expect(chequeReminderType('2026-12-24', today)).toBe('cheque_due_soon');
    expect(chequeReminderType(today, today)).toBe('cheque_due');
    expect(chequeReminderType('2026-12-22', today)).toBe('cheque_due');
  });

  it('reads the hour of the business clock, midnight too', () => {
    expect(['2026-12-23 08:05:59', '2026-12-24 00:10:00', '2026-12-24 24:00:01'].map(businessMomentOf))
      .toEqual([{ day: '2026-12-23', hour: 8 }, { day: '2026-12-24', hour: 0 }, { day: '2026-12-24', hour: 0 }]);
  });

  it('opens the cheque book on its due day, whatever its status is by then', () => {
    const link = chequeReminderLink(7, '2026-12-26');
    expect(chequeReminderLink(8, '2026-12-26')).not.toBe(link);
    expect(link.startsWith('/accounting/cheques?')).toBe(true);
    expect(chequeFiltersFromAddress(new URLSearchParams(link.split('?')[1]))).toEqual({ status: 'all', dueFrom: '2026-12-26', dueTo: '2026-12-26' });
  });

  it('sends the messenger a fixed sentence and the page of the cheque book', () => {
    expect(messengerNotificationText({ recipientName: 'x', category: 'cheque_due', ...text('paid', today) }))
      .toBe('x،\nسررسید یک یا چند چک نزدیک است یا رسیده است؛ دفتر چک را ببینید.');
    expect(messengerLinkPath('cheque_due', chequeReminderLink(7, today))).toBe('/accounting/cheques');
  });

  it('reads its number of days: whole, 0 to 30, else three', () => {
    expect(['0', '۵', '30', ' 7 '].map(readChequeReminderDays)).toEqual([0, 5, 30, 7]);
    expect(['', '31', '-1', '1.5', 'x', null].map(readChequeReminderDays)).toEqual([null, null, null, null, null, null]);
    expect([undefined, 'bad', '10'].map(resolveChequeReminderDays)).toEqual([3, 3, 10]);
    expect(chequeReminderDaysError('5')).toBeNull();
    expect(chequeReminderDaysError('')).toContain('از ۰ تا ۳۰ روز');
    expect(isDefaultSettingValue('cheque_reminder_days', '3')).toBe(true);
    expect(isDefaultSettingValue('cheque_reminder_days', '4')).toBe(false);
    expect(isDefaultSettingValue('treasury_high_value_threshold', '500000000')).toBe(true);
    expect(isDefaultSettingValue('company_name', '3')).toBe(false);
  });
});

describe('the funds of an open paid cheque', () => {
  const rows = [
    { chequeId: 1, bankAccountTitle: 'بانک ملت', shortage: 0 },
    { chequeId: 2, bankAccountTitle: 'بانک ملت', shortage: 2_500_000 },
    { chequeId: 3, bankAccountTitle: null, shortage: 0 },
  ];
  const paid = (id: number, status: ChequeStatus = 'in_treasury') => ({ id, type: 'paid' as const, status });
  const show = (node: ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

  beforeEach(() => {
    held.clear();
    held.add('accounting.view');
    fetchJson.mockReset().mockResolvedValue({ success: true, data: rows });
  });

  it('says that the balance is enough, what it lacks, or that the account is not known, and nothing of a cheque newer than the answer, in one request', async () => {
    show(<>{[1, 2, 3, 4].map(id => <div key={id} data-testid={`c${id}`}><ChequeFundsNote cheque={paid(id)} /></div>)}</>);
    await waitFor(() => expect(screen.getByTestId('c1').textContent).toBe('ماندهٔ «بانک ملت» کافی است'));
    expect(screen.getByTestId('c2').textContent).toBe('«بانک ملت» تا این روز ۲٬۵۰۰٬۰۰۰ ریال کم دارد');
    expect(screen.getByTestId('c3').textContent).toBe('حساب بانکی این چک معلوم نیست');
    expect(screen.getByTestId('c4').textContent).toBe('');
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(fetchJson.mock.calls[0][0]).toBe('/accounting/cheques/funds');
  });

  it('is not asked for a received or settled cheque, nor for a user who may not read balances', () => {
    const { container } = show(<><ChequeFundsNote cheque={{ id: 1, type: 'received', status: 'in_treasury' }} /><ChequeFundsNote cheque={paid(1, 'passed')} /><ChequeFundsNote cheque={{ ...paid(1), currency: 'EUR' }} /></>);
    held.clear();
    held.add('accounting.cheques');
    const other = show(<><ChequeFundsNote cheque={paid(1)} /><ChequeFundsLegend cheques={[paid(1)]} /></>);
    expect(container.textContent + String(other.container.textContent)).toBe('');
    expect(fetchJson).not.toHaveBeenCalled();
  });

  it('explains the comparison only over a list with an open paid cheque', () => {
    expect(show(<ChequeFundsLegend cheques={[paid(1)]} />).container.textContent).toContain('تا همان روز سررسید می‌شوند');
    expect(show(<ChequeFundsLegend cheques={[{ type: 'received', status: 'received' }]} />).container.textContent).toBe('');
  });
});
