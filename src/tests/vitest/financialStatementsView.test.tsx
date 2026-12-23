import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { IncomeStatementView } from '../../components/accounting/reports/IncomeStatementView';
import { BalanceSheetView } from '../../components/accounting/reports/BalanceSheetView';
import type { BalanceSheetReport, IncomeStatementReport } from '../../lib/accounting/financialStatements';
import { READ_OK } from './helpers/readStates';
import { shown } from './helpers/shownText';

/**
 * v9.0.114 (TD-563، B03-21): صورت سود و زیان و ترازنامه کلیدهای پاسخ سرور را می‌خوانند.
 * پاسخ‌ها با نوع مشترک سرور (`getIncomeStatement` / `getBalanceSheet` همین نوع را برمی‌گردانند) ساخته می‌شوند.
 * روی v9.0.113 سرجمع درآمد ۰، حاشیه ۰٪، ردیف هزینه خالی و ترازنامه بی ردیف دارایی و بدهی بود.
 */

afterEach(cleanup);

// درآمد ۱٬۰۰۰، بهای فروش ۶۰۰، هزینه اداری ۱۵۰ ← سود ناخالص ۴۰۰ و سود عملیاتی ۲۵۰؛ سود تسعیر ۹۰ و زیان تسعیر ۳۰ ← سود خالص ۳۱۰ میلیون، حاشیه ۳۱٪
const incomeStatement: IncomeStatementReport = {
  revenues: [{ code: '5001', name: 'فروش کالا', amount: 1_000_000_000 }],
  totalRevenue: 1_000_000_000,
  costOfSales: [{ code: '6001', name: 'بهای تمام‌شده کالای فروش‌رفته', amount: 600_000_000 }],
  totalCostOfSales: 600_000_000,
  grossProfit: 400_000_000,
  operatingExpenses: [{ code: '6101', name: 'هزینه حقوق اداری', amount: 150_000_000 }],
  totalOperatingExpenses: 150_000_000,
  operatingProfit: 250_000_000,
  otherIncome: [{ code: '5201', name: 'سود تسعیر ارز', amount: 90_000_000 }, { code: '7008', name: 'زیان تسعیر ارز', amount: -30_000_000 }],
  totalOtherIncome: 60_000_000,
  netProfit: 310_000_000,
};

// صندوق ۳۰۰ (جاری) + ماشین‌آلات ۲۰۰ (غیرجاری) = ۵۰۰؛ پرداختنی ۱۲۰ + سرمایه ۳۰۰ + سود دوره ۸۰ = ۵۰۰ میلیون
const balanceSheet: BalanceSheetReport = {
  currentAssets: [{ code: '1001', name: 'صندوق', amount: 300_000_000 }],
  totalCurrentAssets: 300_000_000,
  nonCurrentAssets: [{ code: '2001', name: 'ماشین‌آلات', amount: 200_000_000 }],
  totalNonCurrentAssets: 200_000_000,
  totalAssets: 500_000_000,
  currentLiabilities: [{ code: '3001', name: 'حساب‌های پرداختنی تجاری', amount: 120_000_000 }],
  totalCurrentLiabilities: 120_000_000,
  equity: [{ code: '4001', name: 'سرمایه', amount: 300_000_000 }],
  totalEquity: 300_000_000,
  netProfitPeriod: 80_000_000,
  totalLiabilitiesAndEquity: 500_000_000,
  customerAdvances: 0,
  supplierAdvances: 0,
};

describe('financial statements read the server keys (TD-563)', () => {
  it('income statement: revenue total, a 31% net margin in Persian digits and the expense rows', () => {
    render(<IncomeStatementView read={READ_OK} incomeStatement={incomeStatement} startDate="" endDate="" onPeriodChange={() => {}} onApplyIncomeFilter={() => {}} />);
    const revenueHeader = screen.getByText('درآمد فروش و خدمات (الف)').parentElement!;
    expect(revenueHeader.textContent).toContain('۱٬۰۰۰٬۰۰۰٬۰۰۰');
    expect(screen.getByText('حاشیه سود خالص:').parentElement!.textContent).toContain('۳۱٪');
    const expenseBox = screen.getByText('هزینه‌های عمومی، اداری و تشکیلاتی (ج)').closest('div.border') as HTMLElement;
    expect(within(expenseBox).getByText(shown('۶۱۰۱ - هزینه حقوق اداری'))).toBeTruthy();
    expect(within(expenseBox).queryByText('ثبتی یافت نشد')).toBeNull();
    const costBox = screen.getByText('بهای تمام شده کالای فروش رفته (ب)').parentElement!;
    expect(costBox.textContent).toContain('۶۰۰٬۰۰۰٬۰۰۰');
  });

  it('income statement: other income and the exchange loss stand after the operating profit, not in the gross profit', () => {
    const { container } = render(<IncomeStatementView read={READ_OK} incomeStatement={incomeStatement} startDate="" endDate="" onPeriodChange={() => {}} onApplyIncomeFilter={() => {}} />);
    const amountOf = (label: string) => screen.getByText(label).parentElement!.textContent;
    expect(amountOf('سود ناخالص (الف - ب)')).toContain('۴۰۰٬۰۰۰٬۰۰۰');
    expect(amountOf('سود عملیاتی (سود ناخالص - ج)')).toContain('۲۵۰٬۰۰۰٬۰۰۰');
    expect(amountOf('سایر درآمدها و هزینه‌ها (د)')).toContain('۶۰٬۰۰۰٬۰۰۰');
    expect(amountOf('سود خالص (سود عملیاتی + د)')).toContain('۳۱۰٬۰۰۰٬۰۰۰');
    const otherBox = screen.getByText('سایر درآمدها و هزینه‌ها (د)').closest('div.border') as HTMLElement;
    expect(within(otherBox).getByText(shown('۵۲۰۱ - سود تسعیر ارز'))).toBeTruthy();
    expect(within(otherBox).getByText(shown('۷۰۰۸ - زیان تسعیر ارز')).parentElement!.textContent).toMatch(/[-−]\s*۳۰٬۰۰۰٬۰۰۰|۳۰٬۰۰۰٬۰۰۰[-−]/);
    const order = ['سود ناخالص (الف - ب)', 'سود عملیاتی (سود ناخالص - ج)', 'سایر درآمدها و هزینه‌ها (د)'].map(label => container.textContent!.indexOf(label));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('income statement without revenue shows no margin instead of 0%', () => {
    render(<IncomeStatementView read={READ_OK} incomeStatement={{ ...incomeStatement, revenues: [], totalRevenue: 0, netProfit: -150_000_000 }} startDate="" endDate="" onPeriodChange={() => {}} onApplyIncomeFilter={() => {}} />);
    expect(screen.getByText('حاشیه سود خالص:').parentElement!.textContent).not.toContain('٪');
  });

  it('income statement with more returns than sales shows no margin instead of a negative one of a profitable period', () => {
    render(<IncomeStatementView read={READ_OK} incomeStatement={{ ...incomeStatement, totalRevenue: -20_000_000, netProfit: 980_000_000 }} startDate="" endDate="" onPeriodChange={() => {}} onApplyIncomeFilter={() => {}} />);
    expect(screen.getByText('حاشیه سود خالص:').parentElement!.textContent).not.toContain('٪');
  });

  it('income statement: an answer without the other income shows an empty section', () => {
    const older = { ...incomeStatement, otherIncome: undefined, totalOtherIncome: undefined } as unknown as IncomeStatementReport;
    render(<IncomeStatementView read={READ_OK} incomeStatement={older} startDate="" endDate="" onPeriodChange={() => {}} onApplyIncomeFilter={() => {}} />);
    const box = screen.getByText('سایر درآمدها و هزینه‌ها (د)').closest('div.border') as HTMLElement;
    expect(within(box).getByText('ثبتی یافت نشد')).toBeTruthy();
    expect(within(box).getByText('۰')).toBeTruthy();
  });

  it('balance sheet: says that prepayments stand on the other side only when there are some', () => {
    const show = (over: Partial<BalanceSheetReport>) => render(
      <BalanceSheetView read={READ_OK} balanceSheet={{ ...balanceSheet, ...over }} asOfDate="" onAsOfDateChange={() => {}} onApplyBalanceSheetFilter={() => {}} />);
    show({});
    expect(screen.queryByRole('note')).toBeNull();
    cleanup();
    show({ customerAdvances: 30, currentLiabilities: [...balanceSheet.currentLiabilities, { code: '1201', name: 'پیش‌دریافت از مشتریان', amount: 30 }] });
    expect(screen.getByText(shown('۱۲۰۱ - پیش‌دریافت از مشتریان'))).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('در تراز آزمایشی این مبلغ‌ها در مانده همان حساب');
    cleanup();
    show({ supplierAdvances: 20 });
    expect(screen.getByRole('note')).toBeTruthy();
  });

  it('balance sheet: asset, liability and equity rows and the period profit add up to both totals', () => {
    const { container } = render(<BalanceSheetView read={READ_OK} balanceSheet={balanceSheet} asOfDate="" onAsOfDateChange={() => {}} onApplyBalanceSheetFilter={() => {}} />);
    const text = container.textContent || '';
    expect(text).toContain('۱۰۰۱ - صندوق');
    expect(text).toContain('۲۰۰۱ - ماشین‌آلات');
    expect(text).toContain('۳۰۰۱ - حساب‌های پرداختنی تجاری');
    expect(text).toContain('۴۰۰۱ - سرمایه');
    expect(screen.getByText('سود (زیان) دوره').parentElement!.textContent).toContain('۸۰٬۰۰۰٬۰۰۰');
    expect(screen.getByText('دارایی‌های جاری').parentElement!.textContent).toContain('۳۰۰٬۰۰۰٬۰۰۰');
    expect(screen.getByText('دارایی‌های غیرجاری').parentElement!.textContent).toContain('۲۰۰٬۰۰۰٬۰۰۰');
    expect(screen.getAllByText('۵۰۰٬۰۰۰٬۰۰۰')).toHaveLength(2);
    expect(screen.queryByText('اطلاعاتی ثبت نشده است')).toBeNull();
  });
});
