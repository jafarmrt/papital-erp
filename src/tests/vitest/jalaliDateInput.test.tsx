import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { JalaliDateInput } from '../../components/common/JalaliDateInput';
import { toEnglishDigits } from '../../utils';

afterEach(cleanup);

// v7.0.136 (TD-232): ورودی تاریخ شمسی برای فرم‌هایی که ISO نگه می‌دارند (جایگزین input type="date" میلادی)
describe('JalaliDateInput', () => {
  it('shows a stored ISO date as a Jalali date', () => {
    const { container } = render(<JalaliDateInput value="2026-10-02" onChange={() => {}} />);
    const input = container.querySelector('input') as HTMLInputElement;
    expect(toEnglishDigits(input.value)).toBe('1405/07/10');
  });

  it('hands over a typed text that is no day where it is asked for, and else reads it as an empty field', () => {
    const [onChange, onUnreadable] = [vi.fn(), vi.fn()];
    const typed = (texts: string[], props: { onUnreadable?: (text: string) => void }) => {
      const { container } = render(<JalaliDateInput value="" onChange={onChange} {...props} />);
      for (const value of texts) fireEvent.change(container.querySelector('input') as HTMLInputElement, { target: { value } });
      cleanup();
    };
    typed(['1405/11', '1405/12/30', '1405/11/05', ''], { onUnreadable });
    expect([onUnreadable.mock.calls.flat(), onChange.mock.calls.flat()]).toEqual([['1405/11', '1405/12/30'], ['2027-01-25', '']]);
    onChange.mockClear();
    typed(['1405/11'], {});
    expect(onChange.mock.calls.flat()).toEqual(['']);
  });

  it('shows a Jalali value as is and an empty value as empty', () => {
    const { container, rerender } = render(<JalaliDateInput value="1405/7/1" onChange={() => {}} />);
    expect(toEnglishDigits((container.querySelector('input') as HTMLInputElement).value)).toBe('1405/07/01');
    rerender(<JalaliDateInput value="" onChange={() => {}} />);
    expect((container.querySelector('input') as HTMLInputElement).value).toBe('');
  });
});
