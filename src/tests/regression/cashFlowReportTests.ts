import { TestCaseResult, makeTestCase } from '../types.js';
import { createHarness, type Harness, type ShouldRun } from '../security/workflowTestHarness.js';
import { brief } from './documentEntryTests.js';
import { miscContraAccountId } from '../fixtures/treasuryParty.js';
import type { CashFlowAmounts, CashFlowReport } from '../../lib/treasury/cashFlowReport.js';

/**
 * v12: «گزارش جریان نقدینگی» (`GET /accounting/reports/cash-flow`) and the balance on the card of a treasury account are the
 * same money. Accounts, receipts, payments, transfers, voids and cheques go through the real services.
 */
export async function runCashFlowReportTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const id = 'reg_cash_flow_matches_bank_balance_v12';
  if (!shouldRun(id, 'v12', 'reports', 'treasury', 'cash-flow', 'cheque', 'currency', 'transfer')) return [];
  const name = 'v12: the cash flow report ends at the balance of every treasury account: a void takes the amount off its own side, a cleared cheque counts on its day, a transfer between own accounts is neither received nor paid, each currency has its own totals and an account starts on its own day';
  const tStart = Date.now();
  let h: Harness | undefined;
  try {
    h = await createHarness();
    const wrong: string[] = [];
    const details = await cashFlowCase(h, wrong);
    if (wrong.length > 0) throw new Error(wrong.join('; '));
    return [makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart, details })];
  } catch (err) {
    return [makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? err.message : String(err),
    })];
  } finally {
    await h?.cleanup();
  }
}

type Expected = Partial<Record<keyof CashFlowAmounts, number>>;

async function cashFlowCase(h: Harness, wrong: string[]): Promise<string> {
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const { businessTodayIsoDate } = await import('../../lib/businessClock.js');
  const { fin } = await import('../../lib/financialDecimal.js');
  const { isoToJalaliDate } = await import('../../utils/calendarDate.js');
  const { BankAccountService } = await import('../../services/accounting/treasury/bankAccount.service.js');
  const { TreasuryTransactionService } = await import('../../services/accounting/treasury/treasuryTransaction.service.js');
  const { ChequeLifecycleService } = await import('../../services/accounting/treasury/chequeLifecycle.service.js');
  const today = await businessTodayIsoDate();
  const d = (days: number): string => {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - days);
    return day.toISOString().slice(0, 10);
  };
  const report = async (query = ''): Promise<CashFlowReport> => {
    const res = await h.get(`/api/accounting/reports/cash-flow${query}`);
    if (res.status !== 200) throw new Error(`GET cash-flow${query} answered ${brief(res)}`);
    return res.body as CashFlowReport;
  };
  const accountOf = (r: CashFlowReport, id: number) => r.currencies.flatMap(c => c.accounts).find(a => a.accountId === id);
  const expectAccount = (label: string, r: CashFlowReport, id: number, expected: Expected) => {
    const row = accountOf(r, id);
    if (!row) { wrong.push(`${label}: no row`); return; }
    for (const [key, value] of Object.entries(expected)) {
      const got = row[key as keyof CashFlowAmounts];
      if (!fin(got).equals(fin(value))) wrong.push(`${label} ${key}: got ${got}, expected ${value}`);
    }
  };
  const [cash] = await h.q(`SELECT id FROM accounts WHERE code = '10' AND is_deleted = 0 LIMIT 1`);
  let serial = 0;
  const account = async (label: string, type: 'bank' | 'cash', initialBalance: number, openingDate: string, currency = 'IRR'): Promise<number> => {
    serial += 1;
    const [ledger] = await h.q(
      `INSERT INTO accounts (code, name, level, parent_id, account_type, nature, is_system, is_active, is_deleted)
       VALUES ($1, $2, 'subsidiary', $3, 'asset', 'debit', 0, 1, 0) RETURNING id`,
      [`10${h.tag}7${serial}`, `ERP-TEST-MARKER cash flow ${label} ${h.tag}`, cash?.id ?? null],
    );
    const bank = await BankAccountService.createBankAccount({ title: `ERP-TEST-MARKER cash flow ${label} ${h.tag}`, type, accountId: Number(ledger.id), initialBalance, openingDate, currency });
    return Number(bank.id);
  };
  const customer = await createTestCustomer({ name: `V12 cash flow ${h.tag}` });
  const party = { partyType: 'customer' as const, partyId: Number(customer.id), partyName: String(customer.name), username: 'v12' };
  const move = async (bankAccountId: number, type: 'receipt' | 'payment', amount: number, date: string, more: { currency?: string; exchangeRate?: number } = {}): Promise<number> => (
    Number((await TreasuryTransactionService.createTreasuryTransaction({ type, method: 'bank_transfer', amount, bankAccountId, date, ...party, ...more })).id));

  const a = await account('A', 'bank', 2_000_000, d(60));
  const b = await account('B', 'cash', 500_000, d(10));
  const usd = await account('USD', 'bank', 0, d(60), 'USD');
  const off = await account('off', 'bank', 0, d(60));

  await move(a, 'receipt', 1_000_000, d(20));
  const voidedReceipt = await move(a, 'receipt', 400_000, d(15));
  await move(a, 'payment', 300_000, d(5));
  await TreasuryTransactionService.createTreasuryTransfer({ amount: 250_000, fromBankAccountId: a, toBankAccountId: b, date: d(4), username: 'v12' });
  const voidedTransfer = await TreasuryTransactionService.createTreasuryTransfer({ amount: 50_000, fromBankAccountId: a, toBankAccountId: b, date: d(3), username: 'v12' });
  await move(usd, 'receipt', 7, d(5), { currency: 'USD', exchangeRate: 600_000 });
  await move(off, 'receipt', 90_000, d(5));
  const quiet = await account('quiet', 'bank', 0, d(60));
  const givenBack = await move(quiet, 'receipt', 30_000, d(5));
  await TreasuryTransactionService.voidTreasuryTransaction(givenBack, { reason: 'v12 test', username: 'v12' });
  await h.q('UPDATE bank_accounts SET is_active = 0 WHERE id = ANY($1::int[])', [[off, quiet]]);
  const cheque = async (type: 'received' | 'paid', amount: number, clearedOn: string) => {
    const row = await ChequeLifecycleService.createCheque({
      type, chequeNumber: `CF${type}-${h.tag}`, bankName: 'ملی', issueDate: d(12), dueDate: d(6), amount, bankAccountId: a, ...party,
    });
    await ChequeLifecycleService.updateChequeStatus(row.id, { status: 'passed', bankAccountId: a, actionDate: clearedOn, username: 'v12' });
  };
  await cheque('received', 600_000, d(2));
  await cheque('paid', 150_000, d(1));
  await TreasuryTransactionService.voidTreasuryTransaction(voidedReceipt, { reason: 'v12 test', username: 'v12' });
  await TreasuryTransactionService.voidTreasuryTransaction(Number(voidedTransfer.payment.id), { reason: 'v12 test', username: 'v12' });
  // an old row of method «cheque» never moved the account's money, and an old row without an account belongs to none
  await h.q(
    `INSERT INTO treasury_transactions (transaction_number, type, date, method, amount, currency, bank_account_id, party_name)
     VALUES ($1, 'receipt', $2, 'cheque', 999, 'IRR', $3, 'ERP-TEST-MARKER cash flow'), ($4, 'receipt', $2, 'cash', 777, 'IRR', NULL, 'ERP-TEST-MARKER cash flow')`,
    [`CF-CHQ-${h.tag}`, d(5), a, `CF-LOOSE-${h.tag}`],
  );

  // 1) without an end date every account ends at the balance of its card, the accounts of other tests included
  const cards = await BankAccountService.getBankAccounts();
  const whole = await report();
  for (const card of cards) {
    const row = accountOf(whole, card.id);
    const got = row ? row.closing : '0';
    if (!fin(got).equals(fin(card.currentBalance))) wrong.push(`account ${card.id}: the report ends at ${got}, the card says ${card.currentBalance}`);
  }
  if (!cards.some(c => c.id === a) || !cards.some(c => c.id === off)) wrong.push('setup: the accounts are not among the cards');
  expectAccount('A from the start', whole, a, { opening: 2_000_000, started: 0, receipts: 1_600_000, payments: 450_000, transfers: -250_000, closing: 2_900_000 });

  // 2) a period: what came before it is its opening balance, and an account that starts inside it brings its first balance then
  const month = await report(`?startDate=${d(18)}&endDate=${today}`);
  expectAccount('A in the period', month, a, { opening: 3_000_000, started: 0, receipts: 600_000, payments: 450_000, transfers: -250_000, closing: 2_900_000 });
  expectAccount('B in the period', month, b, { opening: 0, started: 500_000, receipts: 0, payments: 0, transfers: 250_000, closing: 750_000 });
  expectAccount('the inactive account', month, off, { opening: 0, receipts: 90_000, closing: 90_000 });
  expectAccount('the inactive account whose money was given back', month, quiet, { opening: 0, receipts: 0, payments: 0, closing: 0 });
  if (accountOf(await report(`?startDate=${d(9)}&endDate=${d(8)}`), quiet)) wrong.push('an inactive account with no money and no move is listed');
  if (accountOf(month, off)?.active !== false) wrong.push('the inactive account is not marked');

  // 3) an earlier period keeps the receipt that was voided later; a day before the account started has none of its money
  const earlier = await report(`?startDate=${d(18)}&endDate=${d(11)}`);
  expectAccount('A before the void', earlier, a, { opening: 3_000_000, receipts: 400_000, payments: 0, closing: 3_400_000 });
  if (accountOf(earlier, b)) wrong.push('B is in a period that ends before it started');

  // 4) the day of the void: less received, nothing paid; the voided transfer is no money in or out either
  const voidDay = await report(`?startDate=${today}&endDate=${today}`);
  expectAccount('A on the day of the void', voidDay, a, { opening: 3_250_000, receipts: -400_000, payments: 0, transfers: 50_000, closing: 2_900_000 });
  expectAccount('B on the day of the void', voidDay, b, { opening: 800_000, transfers: -50_000, closing: 750_000 });

  // a cheque counts on the day it cleared, not on its due date
  const cleared = await report(`?startDate=${d(2)}&endDate=${d(2)}`);
  expectAccount('A on the day the received cheque cleared', cleared, a, { receipts: 600_000, payments: 0 });
  expectAccount('A on the due day of the cheques', await report(`?startDate=${d(6)}&endDate=${d(6)}`), a, { receipts: 0, payments: 0 });

  // 5) currencies apart, and in each the totals are the sum of its accounts and of its months
  if (month.currencies[0]?.currency !== 'IRR') wrong.push(`first currency: ${month.currencies[0]?.currency}`);
  const dollars = month.currencies.find(c => c.currency === 'USD');
  if (!dollars?.accounts.some(x => x.accountId === usd) || dollars.accounts.some(x => x.accountId === a)) wrong.push('the dollar account is not in the dollar part alone');
  expectAccount('USD', month, usd, { opening: 0, receipts: 7, closing: 7 });
  for (const c of month.currencies) {
    for (const key of ['opening', 'started', 'receipts', 'payments', 'transfers', 'closing'] as const) {
      const sum = c.accounts.reduce((acc, x) => acc.add(fin(x[key])), fin(0));
      if (!sum.equals(fin(c.totals[key]))) wrong.push(`${c.currency} ${key}: accounts ${sum.toString()}, total ${c.totals[key]}`);
    }
    for (const [key, of] of [['receipts', 'receipts'], ['payments', 'payments'], ['net', 'net']] as const) {
      const sum = c.months.reduce((acc, m) => acc.add(fin(m[of])), fin(0));
      if (!sum.equals(fin(c.totals[key]))) wrong.push(`${c.currency} ${key}: months ${sum.toString()}, total ${c.totals[key]}`);
    }
    if (c.months.some(m => !/^1[34]\d{2}\/\d{2}$/.test(m.month))) wrong.push(`months are not Jalali: ${JSON.stringify(c.months.map(m => m.month))}`);
  }

  // 6) a Jalali range is the same range, and the row without an account is told, not lost
  const jalali = await report(`?startDate=${encodeURIComponent(isoToJalaliDate(d(18)))}&endDate=${encodeURIComponent(isoToJalaliDate(today))}`);
  if (JSON.stringify(jalali) !== JSON.stringify(month)) wrong.push('a Jalali range answers another report');
  if (month.withoutAccount < 1) wrong.push(`rows without an account: ${month.withoutAccount}`);
  // 7) an old reversal that was itself voided gives the money back to the side it was taken from
  const revive = async (of: number, type: 'receipt' | 'payment', amount: number, bankAccountId: number) => h.q(
    `INSERT INTO treasury_transactions (transaction_number, type, date, method, amount, currency, bank_account_id, party_name, reversal_of_id)
     SELECT $1, $2, $3, 'bank_transfer', $4, 'IRR', $5, 'ERP-TEST-MARKER cash flow', r.id FROM treasury_transactions r WHERE r.reversal_of_id = $6`,
    [`CF-REV-${of}-${h.tag}`, type, today, amount, bankAccountId, of]);
  await revive(voidedReceipt, 'receipt', 400_000, a);
  await revive(Number(voidedTransfer.payment.id), 'payment', 50_000, a);
  await revive(Number(voidedTransfer.receipt.id), 'receipt', 50_000, b);
  const revived = await report(`?startDate=${today}&endDate=${today}`);
  expectAccount('A after the revived rows', revived, a, { opening: 3_250_000, receipts: 0, payments: 0, transfers: 0, closing: 3_250_000 });
  expectAccount('B after the revived rows', revived, b, { opening: 800_000, transfers: 0, closing: 800_000 });

  // an old account whose currency is the word «ریال» is a rial account, here and in the cash of the dashboards
  await h.q("UPDATE bank_accounts SET currency = 'ریال' WHERE id = $1", [quiet]);
  const old = await report(`?startDate=${d(18)}&endDate=${today}`);
  if (old.currencies.some(c => c.currency === 'ریال') || !old.currencies.find(c => c.currency === 'IRR')?.accounts.some(x => x.accountId === quiet)) wrong.push('an account of the currency «ریال» is not among the rials');
  const { cashAndBankTotalsByCurrency } = await import('../../services/accounting/accountingReport.service.js');
  const rials = cashAndBankTotalsByCurrency([{ currency: 'ریال', currentBalance: 5 }, { currency: 'IRR', currentBalance: 2 }, { currency: '', currentBalance: 1 }]);
  if (JSON.stringify(rials) !== JSON.stringify([{ currency: 'IRR', amount: 8 }])) wrong.push(`rials under three names came to ${JSON.stringify(rials)}`);

  // 8) what came from customers: receipts of others stay out, a void and a returned cheque take off on their own day
  const fromCustomers = async (from: string, to: string, currency = 'IRR') => fin((await report(`?startDate=${from}&endDate=${to}`)).currencies.find(c => c.currency === currency)?.fromCustomers ?? 0);
  const collected = async (label: string, day: string, expected: number, act: () => Promise<unknown>, currency = 'IRR') => {
    const before = await fromCustomers(day, day, currency);
    await act();
    const got = (await fromCustomers(day, day, currency)).subtract(before);
    if (!got.equals(fin(expected))) wrong.push(`from customers, ${label}: moved by ${got.toString()}, expected ${expected}`);
  };
  const receive = (amount: number, date: string, other: Record<string, unknown> = {}) => TreasuryTransactionService.createTreasuryTransaction({ type: 'receipt', method: 'bank_transfer', amount, bankAccountId: a, date, ...party, ...other });
  const contraAccountId = await miscContraAccountId();
  let paidOver = 0;
  await collected('a receipt of a customer', d(7), 40_000, async () => { paidOver = Number((await receive(40_000, d(7))).id); });
  await collected('a receipt of no customer', d(7), 0, () => receive(50_000, d(7), { partyType: 'other', partyId: undefined, contraAccountId }));
  await collected('a payment to a customer', d(7), 0, () => move(a, 'payment', 5_000, d(7)));
  await collected('a void on its own day', today, -40_000, () => TreasuryTransactionService.voidTreasuryTransaction(paidOver, { reason: 'v12 test', username: 'v12' }));
  await collected('the day of the voided receipt', d(7), 0, async () => undefined);
  await collected('a transfer between own accounts', d(7), 0, () => TreasuryTransactionService.createTreasuryTransfer({ amount: 1_000, fromBankAccountId: a, toBankAccountId: b, date: d(7), username: 'v12' }));
  await collected('dollars of a customer, in the dollars', d(7), 3, () => move(usd, 'receipt', 3, d(7), { currency: 'USD', exchangeRate: 600_000 }), 'USD');

  await h.q('UPDATE treasury_transactions SET is_deleted = 1 WHERE transaction_number = ANY($1::text[])', [[`CF-CHQ-${h.tag}`, `CF-LOOSE-${h.tag}`]]);
  const without = await report(`?startDate=${d(18)}&endDate=${today}`);
  if (without.withoutAccount !== month.withoutAccount - 1) wrong.push(`rows without an account after deleting one: ${without.withoutAccount}`);
  return `A ends at ${accountOf(whole, a)?.closing}, ${cards.length} cards agree`;
}
