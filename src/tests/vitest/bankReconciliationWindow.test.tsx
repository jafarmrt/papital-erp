import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import type { BankAccount, TreasuryTransaction } from '../../types';

const answers: Record<string, unknown> = {};
const fetchJson = vi.fn(async (url: string, _init?: RequestInit) => {
  const key = Object.keys(answers).find(k => url.startsWith(k));
  if (!key) throw new Error(`no answer for ${url}`);
  const answer = answers[key];
  if (answer instanceof Error) throw answer;
  return answer;
});
vi.mock('../../api', async () => ({ ...(await vi.importActual<typeof import('../../api')>('../../api')), fetchJson: (url: string, init?: RequestInit) => fetchJson(url, init) }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await vi.importActual<typeof import('../../lib/rialDisplay')>('../../lib/rialDisplay');
  return { useAppCurrency: () => 'IRR', useRialDisplay: () => rialDisplayOf('IRR') };
});
const confirmAction = vi.fn(async (_options: { title: string; message: string }) => true);
const toastError = vi.fn();
vi.mock('react-hot-toast', () => {
  const toast = { error: (text: string) => toastError(text), success: () => undefined };
  return { default: toast, toast };
});
vi.mock('../../components/ConfirmDialogHost', () => ({ confirmAction: (options: { title: string; message: string }) => confirmAction(options) }));

import { ApiError } from '../../api';
import { BankReconciliationModal } from '../../components/accounting/reconciliation/BankReconciliationModal';
import { ReleaseBankMatchModal } from '../../components/accounting/treasury/ReleaseBankMatchModal';
import { TreasuryVoidModal } from '../../components/accounting/treasury/TreasuryVoidModal';

const show = (node: ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
const row = (id: number, amount: number, more: Partial<TreasuryTransaction> = {}) => ({
  id, amount, transactionNumber: `TR-${id}`, date: '2026-09-06', type: 'receipt', method: 'bank_transfer', bankAccountId: 4, partyName: `طرف ${id}`, status: 'completed', reconciled: 0, ...more,
}) as unknown as TreasuryTransaction;
const account = { id: 4, title: 'بانک ملت', currency: 'IRR', currentBalance: 9_000_000, type: 'bank' } as unknown as BankAccount;
const onReconcile = vi.fn(async () => undefined);

const FILE = [
  'بانک ملت,,,,,',
  'تاریخ,شرح,واریز,برداشت,شماره پیگیری,مانده',
  '1405/06/15,حواله,1000000,,55551,3000000',
  '1405/06/15,حواله,1000000,,99991,4000000',
  '1405/06/15,تسویه کارتخوان,500000,,,4500000',
  '1405/06/16,کارمزد,,7000,,4493000',
  ',جمع,2500000,7000,,',
].join('\n');

async function readFile(text = FILE): Promise<void> {
  show(<BankReconciliationModal isOpen onClose={() => undefined} bankAccounts={[account]} initialBankAccountId={4} onReconcileTransactions={onReconcile} />);
  fireEvent.change(screen.getByLabelText('فایل صورت‌حساب بانک'), { target: { files: [new File([text], 'mellat.csv', { type: 'text/csv' })] } });
  await screen.findByRole('table');
}
const lineOf = (index: number) => within(within(screen.getByRole('table')).getAllByRole('row')[index]);

beforeEach(() => {
  Object.assign(answers, {
    '/accounting/treasury?': [row(1, 1_000_000, { trackingNumber: '99991' }), row(2, 300_000), row(3, 200_000), row(4, 640_000)],
    '/accounting/treasury/reconcile-cheques': [],
    '/accounting/treasury/reconcile-balance': { bankAccountId: 4, asOf: '2026-09-07', balance: '4140000' },
    '/accounting/treasury/reconcile': { ok: true },
  });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); for (const key of Object.keys(answers)) delete answers[key]; });

describe('the bank reconciliation window', () => {
  it('shows how the file was read, both sides of what is left and why the balances differ', async () => {
    await readFile();
    expect(screen.getByText(/۱ ردیف فایل کنار گذاشته شد/)).toBeTruthy();
    expect(lineOf(1).getByText('در برنامه نیست')).toBeTruthy();
    expect(lineOf(2).getByText('TR-1')).toBeTruthy();
    const balance = await screen.findByRole('region', { name: 'مقایسهٔ مانده' });
    await waitFor(() => expect(balance.textContent).toContain('اختلاف'));
    // the bank 4,493,000 and the program 4,140,000: +1,493,000 only in the bank, 1,140,000 only in the program
    for (const amount of ['۴٬۴۹۳٬۰۰۰', '۴٬۱۴۰٬۰۰۰', '۳۵۳٬۰۰۰', '۱٬۴۹۳٬۰۰۰', '۱٬۱۴۰٬۰۰۰']) expect(balance.textContent).toContain(amount);
    expect(balance.textContent).not.toContain('بقیه، از پیش از این صورت‌حساب');
    fireEvent.click(screen.getByRole('button', { name: /^در صورت‌حساب نیست/ }));
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4);
    expect(screen.getByText('TR-4')).toBeTruthy();
  });

  it('matches one line with several rows by hand only when their sum is its amount, and records them', async () => {
    await readFile();
    fireEvent.click(lineOf(3).getByRole('button', { name: /^انتخاب دستی/ }));
    const panel = within(screen.getByRole('region', { name: 'انتخاب دستی تراکنش' }));
    const accept = panel.getByRole<HTMLButtonElement>('button', { name: 'همین است' });
    fireEvent.click(panel.getByRole('checkbox', { name: /TR-2/ }));
    expect(accept.disabled).toBe(true);
    fireEvent.click(panel.getByRole('checkbox', { name: /TR-3/ }));
    expect(accept.disabled).toBe(false);
    fireEvent.click(accept);
    expect(lineOf(3).getByText('TR-2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /ثبت تطبیق ۳ تراکنش/ }));
    await waitFor(() => expect(onReconcile).toHaveBeenCalledWith(4, [1, 2, 3], expect.stringMatching(/^reconcile-/), true, [], [
      { kind: 'treasury', id: 1, line: expect.stringMatching(/^2026-09-06 \+1000000 99991\/4000000\/\w+$/) },
      { kind: 'treasury', id: 2, line: expect.stringMatching(/^2026-09-06 \+500000 \/4500000\/\w+$/) }, { kind: 'treasury', id: 3, line: expect.stringMatching(/^2026-09-06 \+500000 \/4500000\/\w+$/) },
    ]));
    await waitFor(() => expect(screen.queryByRole('button', { name: /ثبت تطبیق/ })).toBeNull());
    expect(lineOf(3).getByText(/پیش‌تر ثبت شده/)).toBeTruthy();
  });

  it('takes a recorded match off on the server and a new one only in the window', async () => {
    answers['/accounting/treasury?'] = [row(1, 1_000_000, { trackingNumber: '99991', reconciled: 1 }), row(5, 500_000)];
    await readFile();
    fireEvent.click(lineOf(3).getByRole('button', { name: /^برداشتن تطبیق/ }));
    expect(lineOf(3).getByText('در برنامه نیست')).toBeTruthy();
    expect(onReconcile).not.toHaveBeenCalled();
    fireEvent.click(lineOf(2).getByRole('button', { name: /^برداشتن تطبیق/ }));
    await waitFor(() => expect(onReconcile).toHaveBeenCalledWith(4, [1], '', false, []));
    await waitFor(() => expect(lineOf(2).getByText('در برنامه نیست')).toBeTruthy());
    expect(confirmAction).toHaveBeenCalledTimes(1);
  });

  it('reads the rows again when a column is changed', async () => {
    await readFile();
    fireEvent.click(screen.getByRole('button', { name: /ستون‌هایی که خوانده شد/ }));
    fireEvent.change(screen.getByLabelText('مبلغ برداشت'), { target: { value: '' } });
    await waitFor(() => expect(screen.getByText(/۲ ردیف فایل کنار گذاشته شد/)).toBeTruthy());
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4);
  });

  it('says so when the balances of the file go against the columns of deposits and withdrawals', async () => {
    await readFile(['تاریخ,بدهکار,بستانکار,مانده', '1405/06/15,500,,1500', '1405/06/16,,200,1300', '1405/06/17,,2300,-1000', '1405/06/18,50,,-950'].join('\n'));
    expect(screen.getByText(/فایل خلاف واریز و برداشت ردیف‌ها تغییر می‌کند/)).toBeTruthy();
    cleanup();
    await readFile();
    expect(screen.queryByText(/خلاف واریز و برداشت ردیف‌ها/)).toBeNull();
  });

  it('asks whose side an open side column is and reads the file by the answer', async () => {
    const debts = ['تاریخ,مبلغ,مانده,تشخیص', '1405/06/15,120,8880,بد', '1405/06/16,45,8835,بد', '1405/06/17,88,8747,بد'].join('\n');
    const answered = async (answer: string) => {
      show(<BankReconciliationModal isOpen onClose={() => undefined} bankAccounts={[account]} initialBankAccountId={4} onReconcileTransactions={onReconcile} />);
      fireEvent.change(screen.getByLabelText('فایل صورت‌حساب بانک'), { target: { files: [new File([debts], 'debt.csv', { type: 'text/csv' })] } });
      fireEvent.click(await screen.findByRole('button', { name: answer }));
      await screen.findByRole('table');
      expect(screen.queryByRole('button', { name: answer })).toBeNull();
      const kinds = within(screen.getByRole('table')).getAllByRole('row').slice(1).map(line => (within(line).queryByText(/واریز/) ? 'deposit' : 'withdrawal'));
      cleanup();
      return kinds;
    };
    expect(await answered('بدهکار یا بستانکار بودن مانده')).toEqual(['deposit', 'deposit']);
    expect(await answered('واریز یا برداشت بودن ردیف')).toEqual(['withdrawal', 'withdrawal', 'withdrawal']);
  });

  it('says why a file cannot be read', async () => {
    answers['/accounting/treasury?'] = new ApiError('the server did not answer');
    show(<BankReconciliationModal isOpen onClose={() => undefined} bankAccounts={[account]} initialBankAccountId={4} />);
    fireEvent.change(screen.getByLabelText('فایل صورت‌حساب بانک'), { target: { files: [new File([FILE], 'mellat.csv')] } });
    await waitFor(() => expect(fetchJson).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: /فایل اکسل یا CSV/ }).disabled).toBe(false));
    expect(toastError).toHaveBeenCalledWith('the server did not answer');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('offers no other row over a recorded match before that match is taken off', async () => {
    answers['/accounting/treasury?'] = [row(1, 1_000_000, { trackingNumber: '99991', reconciled: 1 }), row(5, 500_000)];
    await readFile();
    expect(lineOf(2).queryByRole('button', { name: /^انتخاب دستی/ })).toBeNull();
    fireEvent.click(lineOf(1).getByRole('button', { name: 'انتخاب دستی، ردیف ۱' }));
    expect(screen.getByRole('region', { name: 'انتخاب دستی تراکنش' })).toBeTruthy();
  });

  it('finds a line by its amount as it is written on the screen', async () => {
    await readFile();
    for (const text of ['۵۰۰٬۰۰۰', '500,000', '500000']) {
      fireEvent.change(screen.getByLabelText('جست‌وجو در ردیف‌ها'), { target: { value: text } });
      expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);
      expect(lineOf(1).getByText('تسویه کارتخوان')).toBeTruthy();
    }
  });

  it('lets the user pick the header row and the columns when it finds none', async () => {
    show(<BankReconciliationModal isOpen onClose={() => undefined} bankAccounts={[account]} initialBankAccountId={4} />);
    const file = ['گزارش,بانک,,', 'روز ثبت,متن,آمد,رفت', '1405/06/15,حواله,1000000,', '1405/06/15,حواله,,7000'].join('\n');
    fireEvent.change(screen.getByLabelText('فایل صورت‌حساب بانک'), { target: { files: [new File([file], 'other.csv')] } });
    await screen.findByText(/سطر عنوان ستون‌ها در این برگه پیدا نشد/);
    const pick = async (label: string, value: string) => {
      fireEvent.change(await screen.findByLabelText(label), { target: { value } });
      await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>(label).disabled).toBe(false));
    };
    await pick('سطر عنوان ستون‌ها', '1');
    await pick('تاریخ', '0');
    await pick('مبلغ واریز', '2');
    await pick('مبلغ برداشت', '3');
    expect(within(await screen.findByRole('table')).getAllByRole('row')).toHaveLength(3);
  });
});

describe('the void of a matched row', () => {
  const press = () => screen.getByRole<HTMLButtonElement>('button', { name: 'ابطال با سند معکوس' });

  it('asks the user to confirm it when the list says that the row is matched', async () => {
    const onConfirm = vi.fn(async () => undefined);
    render(<TreasuryVoidModal target={row(7, 1000, { reconciled: 1 })} onClose={() => undefined} onConfirm={onConfirm} />);
    fireEvent.change(screen.getByLabelText(/دلیل ابطال/), { target: { value: 'مبلغ اشتباه' } });
    expect(press().disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(press());
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(7, 'مبلغ اشتباه', true));
  });

  it('asks as well when only the server knows it', async () => {
    const onConfirm = vi.fn(async (_id: number, _reason: string, confirmMatched?: boolean) => {
      if (!confirmMatched) throw new ApiError('matched', 'TREASURY_ROW_MATCHED', 409);
    });
    render(<TreasuryVoidModal target={row(7, 1000)} onClose={() => undefined} onConfirm={onConfirm} />);
    fireEvent.change(screen.getByLabelText(/دلیل ابطال/), { target: { value: 'مبلغ اشتباه' } });
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(press());
    fireEvent.click(await screen.findByRole('checkbox'));
    fireEvent.click(press());
    await waitFor(() => expect(onConfirm).toHaveBeenLastCalledWith(7, 'مبلغ اشتباه', true));
  });
});

describe('taking the match of one row off', () => {
  it('sends a cheque as a cheque and closes', async () => {
    const onClose = vi.fn();
    show(<ReleaseBankMatchModal row={{ kind: 'cheque', id: 12, bankAccountId: 4, label: 'چک ۱۲۳' }} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'برداشتن تطبیق' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [url, init] = fetchJson.mock.calls[0];
    expect([url, JSON.parse(String(init?.body))]).toEqual(['/accounting/treasury/reconcile', { bankAccountId: 4, txIds: [], chequeIds: [12], batch: '', reconciled: false }]);
  });
});
