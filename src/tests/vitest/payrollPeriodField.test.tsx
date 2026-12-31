import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PayrollPeriodField } from '../../components/piecework/PayrollPeriodField';
import { payrollMonthPeriod, wholePayrollMonth } from '../../lib/payroll/payrollMonth';
import { toEnglishDigits } from '../../utils';

// v12, request 14: the period of a payslip is a Jalali month; two dates only for a part of one, never filled in by themselves

let period = ['', ''];
function Form({ start = '', end = '' }: { start?: string; end?: string }) {
  const [dates, setDates] = useState([start, end]);
  period = dates;
  return <PayrollPeriodField startDate={dates[0]} endDate={dates[1]} onChange={(a, b) => setDates([a, b])} />;
}
const pick = (label: string, value: number) => fireEvent.change(screen.getByLabelText(label), { target: { value: String(value) } });
const custom = () => screen.getByLabelText(/بازهٔ دلخواه/) as HTMLInputElement;

afterEach(cleanup);

describe('the month of a payslip', () => {
  it('runs from the first to the last day of the month, whatever its length', () => {
    expect(payrollMonthPeriod(1405, 5)).toEqual({ startDate: '1405/05/01', endDate: '1405/05/31' });
    expect(payrollMonthPeriod(1405, 7)).toEqual({ startDate: '1405/07/01', endDate: '1405/07/30' });
    expect(payrollMonthPeriod(1405, 12)).toEqual({ startDate: '1405/12/01', endDate: '1405/12/29' });
    // a leap year
    expect(payrollMonthPeriod(1408, 12)?.endDate).toBe('1408/12/30');
    expect([payrollMonthPeriod(1405, 0), payrollMonthPeriod(1405, 13)]).toEqual([null, null]);
    expect(wholePayrollMonth('1405/07/01', '1405/07/30')).toEqual({ year: 1405, month: 7 });
    expect([wholePayrollMonth('1405/07/01', '1405/07/29'), wholePayrollMonth('1405/07/01', '1405/08/30'), wholePayrollMonth('', '')]).toEqual([null, null, null]);
  });

  it('is chosen by its name and year, and starts with none', () => {
    render(<Form />);
    expect((screen.getByLabelText('ماه') as HTMLSelectElement).value).toBe('');
    expect(screen.queryByPlaceholderText('انتخاب تاریخ شروع')).toBeNull();
    pick('سال', Number((screen.getByLabelText('سال') as HTMLSelectElement).value) - 1);
    expect(period).toEqual(['', '']);
    const year = Number((screen.getByLabelText('سال') as HTMLSelectElement).value);
    pick('ماه', 5);
    expect(period).toEqual([`${year}/05/01`, `${year}/05/31`]);
    pick('سال', year + 1);
    pick('ماه', 7);
    expect(period).toEqual([`${year + 1}/07/01`, `${year + 1}/07/30`]);
  });

  it('gives way to two dates for a part of a month, which stay as they are until the month is asked for again', () => {
    render(<Form start="1404/05/01" end="1404/05/31" />);
    fireEvent.click(custom());
    expect(period).toEqual(['1404/05/01', '1404/05/31']);
    fireEvent.change(screen.getByPlaceholderText('انتخاب تاریخ پایان'), { target: { value: '1404/05/15' } });
    expect(period).toEqual(['1404/05/01', '1404/05/15']);
    fireEvent.click(custom());
    expect(period).toEqual(['', '']);
    expect((screen.getByLabelText('ماه') as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText('سال') as HTMLSelectElement).value).toBe('1404');
  });

  it('shows the two dates at once for a period that is not a month', () => {
    render(<Form start="1405/05/01" end="1405/05/15" />);
    expect(custom().checked).toBe(true);
    expect(toEnglishDigits((screen.getByPlaceholderText('انتخاب تاریخ پایان') as HTMLInputElement).value)).toBe('1405/05/15');
  });

  it('leaves an empty date empty when its calendar is opened and closed', async () => {
    render(<Form />);
    fireEvent.click(custom());
    for (const name of ['انتخاب تاریخ شروع', 'انتخاب تاریخ پایان']) {
      fireEvent.focus(screen.getByPlaceholderText(name));
      await waitFor(() => expect(document.querySelector('.rmdp-calendar')).toBeTruthy());
      fireEvent.mouseDown(document.body);
    }
    expect(period).toEqual(['', '']);
  });
});
