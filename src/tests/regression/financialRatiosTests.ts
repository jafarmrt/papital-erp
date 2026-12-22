import type { TestCaseResult } from '../types.js';
import type { CurrencyBalances, FinancialRatiosReport } from '../../lib/accounting/financialRatios.js';
import { sql } from 'drizzle-orm';
import { AccountMappingService } from '../../services/accounting/accountMapping.service.js';
import { ChartOfAccountsService } from '../../services/accounting/chartOfAccounts.service.js';
import { orm } from '../../db/drizzle.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { FiscalYearService } from '../../services/accounting/fiscalYear.service.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
import { accountIdsByCode, assertNoProblems, inFiscalSandbox, postApproved, runCase, sandboxAdminClient, yearBounds, type ShouldRun } from './fiscalClosingTests.js';

/**
 * v12: «نسبت‌ها و سلامت مالی» from the vouchers to the answer of the server, with amounts small enough to check by hand.
 */
export async function runFinancialRatiosTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const read = async (query: string): Promise<FinancialRatiosReport> => {
    const admin = await sandboxAdminClient();
    const res = await admin.get(`/api/accounting/reports/financial-ratios?${query}`);
    if (res.status !== 200) throw new Error(`financial-ratios?${query} answered ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
    return res.body.report as FinancialRatiosReport;
  };
  const differences = (label: string, got: object, expected: object): string[] => Object.entries(expected)
    .filter(([key, value]) => JSON.stringify((got as Record<string, unknown>)[key]) !== JSON.stringify(value))
    .map(([key, value]) => `${label} ${key}: got ${JSON.stringify((got as Record<string, unknown>)[key])}, expected ${JSON.stringify(value)}`);

  const groupsId = 'reg_financial_ratios_whole_groups_v12';
  if (shouldRun(groupsId, 'v12', 'reports', 'ratio', 'financial', 'accounting')) {
    await runCase(results, groupsId, 'v12: the ratios count every stock and customer account, keep received cheques out of cash, and give the days of stock from the days of the period', async () => inFiscalSandbox(async () => {
      const acc = await accountIdsByCode('1001', '1101', '1103', '1201', '1202', '1401', '1402', '1403', '3001', '4001', '5001', '6001');
      const [year, day] = [1395, (n: number) => new Date(Date.parse('2016-03-20T00:00:00Z') + (n - 1) * 86_400_000).toISOString().slice(0, 10)];
      const post = (n: number, debit: string, credit: string, amount: number) => postApproved(day(n), acc[debit], acc[credit], amount, `V12 ratios ${debit} ${credit}`);
      await post(1, '1001', '4001', 1_050);
      await post(1, '1401', '3001', 100);
      await post(1, '1402', '3001', 200);
      await post(1, '1403', '4001', 500);
      await post(30, '1201', '5001', 100);
      await post(40, '1202', '5001', 400);
      await post(50, '1101', '5001', 120);
      await post(50, '1103', '5001', 30);
      await post(60, '6001', '1403', 200);

      const got = await read(`asOfDate=${day(90)}`);
      const problems = differences('90 days', got, {
        cashAndBankBalance: 1_050, chequesReceivableBalance: 150, receivablesBalance: 500, inventoryBalance: 600,
        totalCurrentAssets: 2_300, totalCurrentLiabilities: 300,
        currentRatio: 7.67, quickRatio: 5.67, cashRatio: 3.5,
        // 650 of sales over 650 of customers and cheques; 200 of cost over 600 of stock: 600 / 200 × 90 days
        receivablesTurnover: 1, inventoryTurnover: 0.33, inventoryTurnoverDays: 270,
        periodStart: day(1), periodDays: 90,
      });
      // the equity holds the profit of the period: 1,550 on its accounts and 450 of profit
      problems.push(...differences('equity', got, { totalEquity: 2_000, returnOnEquity: 22.5 }));
      const longer = await read(`asOfDate=${day(120)}`);
      problems.push(...differences('120 days', longer, { periodDays: 120, inventoryTurnoverDays: 360 }));

      // before the first voucher nothing is known, and nothing is made up
      const empty = await read(`asOfDate=${yearBounds(year - 1).firstDay}`);
      problems.push(...differences('no voucher yet', empty, {
        currentRatio: null, quickRatio: null, cashRatio: null, debtRatio: null, debtToEquityRatio: null, equityRatio: null, grossMargin: null, netProfitMargin: null,
        returnOnAssets: null, assetTurnover: null, receivablesTurnover: null, inventoryTurnover: null, inventoryTurnoverDays: null, totalAssets: 0,
        periodStart: null, periodDays: 0, currencyBalances: [],
        status: { liquidity: null, solvency: null, profitability: null, efficiency: null, overallScore: null },
      }));
      assertNoProblems(problems);
      return 'cash 1050, cheques 150, customers 500, stock 600; 270 days of stock in 90 days and 360 in 120';
    }));
  }

  const closedId = 'reg_financial_ratios_period_after_closed_year_v12';
  if (shouldRun(closedId, 'v12', 'reports', 'ratio', 'financial', 'fiscal', 'closing')) {
    await runCase(results, closedId, 'v12: the income figures of the ratios are of the days since the last closed year', async () => inFiscalSandbox(async () => {
      const acc = await accountIdsByCode('1001', '1403', '4001', '5001', '6001');
      const { firstDay, lastDay, nextFirstDay } = yearBounds(1395);
      await postApproved(firstDay, acc['1001'], acc['4001'], 1_000, 'V12 ratios capital');
      await postApproved(firstDay, acc['1403'], acc['4001'], 800, 'V12 ratios stock');
      await postApproved(lastDay, acc['1001'], acc['5001'], 500, 'V12 ratios sale');
      await postApproved(lastDay, acc['6001'], acc['1403'], 400, 'V12 ratios cost');
      await FiscalYearService.executeFiscalYearClosing({ year: 1395, createOpeningVoucher: true, username: 'reg' });
      const later = new Date(Date.parse(`${nextFirstDay}T00:00:00Z`) + 9 * 86_400_000).toISOString().slice(0, 10);
      await postApproved(later, acc['6001'], acc['1403'], 100, 'V12 ratios cost of the next year');
      const days = Math.round((Date.parse(lastDay) - Date.parse(firstDay)) / 86_400_000) + 1;
      assertNoProblems([
        // the closed year itself: its own days and its own cost
        ...differences('closed year', await read(`asOfDate=${lastDay}`), { periodStart: firstDay, periodDays: days, totalCostOfSales: 400, inventoryTurnoverDays: days }),
        // ten days into the next year: 300 of stock, 100 of cost in ten days
        ...differences('next year', await read(`asOfDate=${later}`), { periodStart: nextFirstDay, periodDays: 10, totalCostOfSales: 100, inventoryTurnoverDays: 30 }),
      ]);
      return `${days} days for the closed year, 10 for the next one`;
    }));
  }

  const foreignId = 'reg_financial_ratios_one_currency_after_closed_year_v12';
  if (shouldRun(foreignId, 'v12', 'reports', 'ratio', 'financial', 'fiscal', 'closing', 'currency')) {
    await runCase(results, foreignId, 'v12: after a closed year the ratios of one currency hold the income of the new year only, and the balances of the closed day keep their rials', async () => inFiscalSandbox(async () => {
      const acc = await accountIdsByCode('1001', '1002', '5001');
      const { firstDay, lastDay, nextFirstDay } = yearBounds(1395);
      const euros = (date: string, amount: number) => VoucherService.createJournalVoucher({
        date, voucherType: 'general', status: 'approved', description: 'V12 ratios euro sale', referenceModule: 'manual',
        items: [
          { accountId: acc['1002'], debit: amount, credit: 0, currency: 'EUR', exchangeRate: 40_000, description: 'V12' },
          { accountId: acc['5001'], debit: 0, credit: amount, currency: 'EUR', exchangeRate: 40_000, description: 'V12' },
        ],
      });
      await postApproved(firstDay, acc['1001'], acc['5001'], 1_000_000, 'V12 ratios sale');
      await euros(firstDay, 100);
      await FiscalYearService.executeFiscalYearClosing({ year: 1395, createOpeningVoucher: true, username: 'reg' });
      await postApproved(nextFirstDay, acc['1001'], acc['5001'], 200_000, 'V12 ratios sale of the next year');
      await euros(nextFirstDay, 5);
      const next = `asOfDate=${new Date(Date.parse(`${nextFirstDay}T00:00:00Z`) + 9 * 86_400_000).toISOString().slice(0, 10)}`;
      const rials = { currency: 'IRR', cash: '1000000', receivables: '0', payables: '0', net: '1000000' };
      const euro = { currency: 'EUR', cash: '100', receivables: '0', payables: '0', net: '100' };
      assertNoProblems([
        ...differences('all currencies', await read(next), { periodStart: nextFirstDay, periodDays: 10, totalRevenue: 400_000, cashAndBankBalance: 5_400_000 }),
        ...differences('rials', await read(`${next}&currency=IRR`), { periodDays: 10, totalRevenue: 200_000, netProfitMargin: 100 }),
        ...differences('euros', await read(`${next}&currency=EUR`), { periodDays: 10, totalRevenue: 5, cashAndBankBalance: 105 }),
        // the last day of the closed year: with its closing vouchers no income is left, and no currency is emptied
        ...differences('closed day', await read(`asOfDate=${lastDay}`), { totalRevenue: 5_000_000, currencyBalances: [rials, euro] }),
        ...differences('closed day with closing', await read(`asOfDate=${lastDay}&includeClosing=true`), { totalRevenue: 0, periodStart: null, periodDays: 0, cashAndBankBalance: 0, currencyBalances: [rials, euro] }),
        ...differences('euros of the closed day with closing', await read(`asOfDate=${lastDay}&includeClosing=true&currency=EUR`), { totalRevenue: 0, periodStart: null }),
      ]);
      // after a second closed year the period starts after the later one
      const second = yearBounds(1396);
      await FiscalYearService.executeFiscalYearClosing({ year: 1396, createOpeningVoucher: true, username: 'reg' });
      await euros(second.nextFirstDay, 2);
      assertNoProblems([
        ...differences('third year', await read(`asOfDate=${second.nextFirstDay}&currency=EUR`), { periodStart: second.nextFirstDay, periodEnd: second.nextFirstDay, periodDays: 1, totalRevenue: 2 }),
      ]);
      return 'the euro sales of the closed years stay out of the new year';
    }));
  }

  const mappedId = 'reg_financial_ratios_mapped_accounts_v12';
  if (shouldRun(mappedId, 'v12', 'reports', 'ratio', 'financial', 'mapping', 'accounting')) {
    await runCase(results, mappedId, 'v12: a mapped account outside its standard group counts by itself, its neighbours stay what they are, and accounts without a parent count by their code', async () => inFiscalSandbox(async () => {
      const acc = await accountIdsByCode('1', '12', '13', '32', '1201', '1301', '1403', '3001', '3201', '4001');
      const [fixedAssets] = (await ChartOfAccountsService.getAllAccounts()).filter(a => a.level === 'general' && a.accountType === 'asset' && a.code.startsWith('2'));
      const under = async (code: string, parentId: number | null, accountType: 'asset' | 'liability' = 'asset') => (await ChartOfAccountsService.createAccount({
        code, name: `V12 ratios ${code}`, level: 'subsidiary', parentId, accountType, nature: accountType === 'asset' ? 'debit' : 'credit',
      })).id;
      const cheque = await under('1203', acc['12']);
      const bounced = await under('1303', acc['13']);
      const suppliers = await under('3209', acc['32'], 'liability');
      const cashWithoutParent = await under('1007', null);
      const customersOddCode = await under('9012', acc['12']);
      const materials = await under(`${fixedAssets.code}09`, fixedAssets.id);
      const day = '2016-04-10';
      const post = (debit: number, credit: number, amount: number) => postApproved(day, debit, credit, amount, 'V12 ratios mapped');
      await post(acc['1201'], acc['4001'], 500);
      await post(customersOddCode, acc['4001'], 17);
      await post(acc['1301'], acc['4001'], 70);
      await post(acc['1403'], acc['3001'], 200);
      await post(acc['4001'], acc['3201'], 40);
      await post(cashWithoutParent, acc['4001'], 11);
      const amounts = { receivablesBalance: 517, chequesReceivableBalance: 0, inventoryBalance: 200, cashAndBankBalance: 11 };
      const balance = (receivables: string, payables: string, net: string) => [{ currency: 'IRR', cash: '11', receivables, payables, net }];
      const problems = differences('standard accounts', await read('asOfDate=2016-05-01'), { ...amounts, currencyBalances: balance('517', '200', '328') });

      await AccountMappingService.saveMappings({ chequeReceivableAccountCode: '1203', chequeProtestAccountCode: '1303', tradePayablesAccountCode: '3209', inventoryRawMaterialsCode: `${fixedAssets.code}09` });
      problems.push(...differences('empty mapped accounts', await read('asOfDate=2016-05-01'), { ...amounts, currencyBalances: balance('517', '200', '328') }));
      await post(cheque, acc['4001'], 3);
      await post(bounced, acc['4001'], 4);
      await post(materials, suppliers, 300);
      problems.push(...differences('mapped accounts with amounts', await read('asOfDate=2016-05-01'), {
        ...amounts, chequesReceivableBalance: 7, inventoryBalance: 500, currencyBalances: balance('524', '500', '35'),
        // 788 of current assets less the 200 of stock among them, over 540 owed: by its code the materials account is not a current asset
        quickAssets: 588, quickRatio: 1.09,
      }));

      // a mapping that is switched off counts as the standard one
      await AccountMappingService.saveMappings({ tradeReceivablesAccountCode: '1301' }, ['tradeReceivablesAccountCode']);
      problems.push(...differences('mapping switched off', await read('asOfDate=2016-05-01'), { receivablesBalance: 517 }));
      await AccountMappingService.saveMappings({ tradeReceivablesAccountCode: '1301' }, []);
      problems.push(...differences('customers mapped elsewhere', await read('asOfDate=2016-05-01'), { receivablesBalance: 587 }));
      assertNoProblems(problems);
      return 'cheques 7 of the two mapped accounts, stock 500, suppliers 500, wages and staff loans apart';
    }));
  }

  const currencyId = 'reg_financial_ratios_currency_balances_v12';
  if (shouldRun(currencyId, 'v12', 'reports', 'ratio', 'financial', 'currency')) {
    await runCase(results, currencyId, 'v12: the ratios list what each currency holds and owes in that currency, not the sum of both sides of every voucher', async () => inFiscalSandbox(async () => {
      const acc = await accountIdsByCode('1002', '1001', '1201', '3001', '3101', '4001', '5001');
      const post = (debit: string, credit: string, amount: number, currency: string, exchangeRate: number, status: 'approved' | 'draft' = 'approved') => VoucherService.createJournalVoucher({
        date: '2016-04-10', voucherType: 'general', status, description: 'V12 ratios currency', referenceModule: 'manual',
        items: [
          { accountId: acc[debit], debit: amount, credit: 0, currency, exchangeRate, description: 'V12' },
          { accountId: acc[credit], debit: 0, credit: amount, currency, exchangeRate, description: 'V12' },
        ],
      });
      await post('1002', '4001', 100, 'EUR', 40_000);
      await post('1201', '5001', 70, 'EUR', 41_000);
      await post('1002', '3001', 30, 'EUR', 40_000);
      await post('1002', '5001', 999, 'EUR', 40_000, 'draft');
      await post('1002', '1002', 5, 'USD', 35_000);
      await post('1001', '3101', 900_000, 'IRR', 1);
      const erased = await post('1002', '5001', 777, 'EUR', 40_000);
      await orm.execute(sql`UPDATE journal_vouchers SET is_deleted = 1 WHERE id = ${erased.id}`);
      const kept = await post('1002', '5001', 666, 'EUR', 40_000);
      await orm.execute(sql`UPDATE journal_voucher_items SET is_deleted = 1 WHERE voucher_id = ${kept.id}`);
      const expected: CurrencyBalances[] = [
        { currency: 'IRR', cash: '900000', receivables: '0', payables: '900000', net: '0' },
        { currency: 'EUR', cash: '130', receivables: '70', payables: '30', net: '170' },
      ];
      const today = await businessTodayIsoDate();
      const daysToToday = Math.round((Date.parse(today) - Date.parse('2016-04-10')) / 86_400_000) + 1;
      assertNoProblems([
        ...differences('balances', await read('asOfDate=2016-05-01'), { currencyBalances: expected, periodDays: 22 }),
        ...differences('euros', await read('asOfDate=2016-05-01&currency=EUR'), { cashAndBankBalance: 130, receivablesBalance: 70 }),
        ...differences('without a date', await read(''), { currencyBalances: expected, periodDays: daysToToday }),
        ...differences('a day to come', await read(`asOfDate=${Number(today.slice(0, 4)) + 1}-01-01`), { currencyBalances: expected, periodDays: daysToToday, periodEnd: today }),
      ]);
      return 'EUR 130 in cash, 70 from customers, 30 to suppliers; a currency with nothing left is not listed';
    }));
  }

  const detailedId = 'reg_financial_ratios_mapped_detailed_accounts_v12';
  if (shouldRun(detailedId, 'v12', 'reports', 'ratio', 'financial', 'mapping', 'accounting')) {
    await runCase(results, detailedId, 'v12: a mapped account of the last level counts apart from the account above it, a mapped account counts with those under it, and each mapping has its own amount', async () => inFiscalSandbox(async () => {
      const acc = await accountIdsByCode('10', '13', '32', '1001', '1201', '4001', '3201');
      const add = async (code: string, level: 'subsidiary' | 'detailed', parentId: number, accountType: 'asset' | 'liability' = 'asset') => (await ChartOfAccountsService.createAccount({
        code, name: `V12 ratios ${code}`, level, parentId, accountType, nature: accountType === 'asset' ? 'debit' : 'credit',
      })).id;
      const mixed = await add('1305', 'subsidiary', acc['13']);
      const materials = await add('130501', 'detailed', mixed);
      const customers = await add('130502', 'detailed', mixed);
      // its own code begins with 2, the account above it is a current asset
      const partsInWork = await add('209001', 'detailed', mixed);
      const others = await add('130503', 'detailed', mixed);
      const boxes = await add('1009', 'subsidiary', acc['10']);
      const chequesInBox = await add('100901', 'detailed', boxes);
      const collection = await add('1306', 'subsidiary', acc['13']);
      const finished = await add('1308', 'subsidiary', acc['13']);
      // the first two digits of the code decide for an account without a parent only
      const codeOfCash = await add('1019', 'subsidiary', acc['13']);
      const ownCheques = await add('3210', 'subsidiary', acc['32'], 'liability');
      const post = (debit: number, credit: number, amount: number) => postApproved('2016-04-10', debit, credit, amount, 'V12 ratios detailed');
      await post(acc['1001'], acc['4001'], 100);
      await post(acc['1201'], acc['4001'], 60);
      await post(materials, acc['4001'], 250);
      await post(customers, acc['4001'], 80);
      await post(others, acc['4001'], 7);
      await post(chequesInBox, acc['4001'], 400);
      await post(partsInWork, acc['4001'], 11);
      await post(finished, acc['4001'], 13);
      await post(codeOfCash, acc['4001'], 5);
      await post(acc['4001'], ownCheques, 200);
      await AccountMappingService.saveMappings({
        inventoryRawMaterialsCode: '130501', workInProgressCode: '209001', inventoryFinishedGoodsCode: '1308', tradeReceivablesAccountCode: '130502',
        chequeReceivableAccountCode: '100901', chequeInCollectionAccountCode: '1306', chequePayableAccountCode: '3210',
      });
      // an account under a mapped one, added later
      await post(await add('130601', 'detailed', collection), acc['4001'], 30);
      const problems = differences('mapped detailed accounts', await read('asOfDate=2016-05-01'), {
        cashAndBankBalance: 100, chequesReceivableBalance: 430, receivablesBalance: 140, inventoryBalance: 274,
        totalCurrentAssets: 956, quickAssets: 682, cashRatio: 0.5, quickRatio: 3.41,
        currencyBalances: [{ currency: 'IRR', cash: '100', receivables: '570', payables: '200', net: '470' }],
      });
      // a reserve against the stock is a liability in the balance sheet, so the quick assets do not take it off twice
      const [stockGroup, material] = await Promise.all(['14', '1401'].map(async code => (await ChartOfAccountsService.getAllAccounts()).find(a => a.code === code)!.id));
      const reserve = await add('1409', 'subsidiary', stockGroup, 'liability');
      await post(material, reserve, 50);
      // stock on an account of the last level without a parent has no row in the balance sheet, so nothing is taken off for it
      const withoutParent = (await ChartOfAccountsService.createAccount({ code: '140999', name: 'V12 ratios 140999', level: 'detailed', parentId: null, accountType: 'asset', nature: 'debit' })).id;
      await post(withoutParent, acc['4001'], 9);
      problems.push(...differences('reserve', await read('asOfDate=2016-05-01'), { totalCurrentAssets: 1_006, quickAssets: 682, inventoryBalance: 283 }));
      // one account for the customers and their cheques: it is an account of the customers
      await AccountMappingService.saveMappings({ chequeReceivableAccountCode: '130502' });
      problems.push(...differences('one account for two', await read('asOfDate=2016-05-01'), { cashAndBankBalance: 500, chequesReceivableBalance: 30, receivablesBalance: 140 }));
      assertNoProblems(problems);
      return 'stock 274, customers 140 and cheques 430 beside 100 of cash, whatever stands above them in the chart';
    }));
  }

  return results;
}
