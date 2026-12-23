import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DocumentDueDateInput } from '../../components/documents/DocumentDueDateInput';
import { toEnglishDigits } from '../../utils';

afterEach(cleanup);

/** v12 (full review fixes, package 11): the field of the payment due day on its own; its forms are in `documentDueDate.test.tsx` */
describe('DocumentDueDateInput', () => {
  it('picks no day by itself when it is opened, and shows no other day in place of a text it could not read', async () => {
    const onChange = vi.fn();
    const field = () => screen.getByLabelText<HTMLInputElement>('مهلت');
    const Form = () => {
      const [day, setDay] = useState('');
      return (
        <>
          <label htmlFor="due">مهلت</label>
          <DocumentDueDateInput id="due" value={day} onChange={next => { onChange(next); setDay(next); }} className="" />
          <input aria-label="توضیح" />
          <button type="button" onClick={() => setDay('')}>فرم تازه</button>
          <button type="button" onClick={() => setDay('2027-01-25')}>سند دیگر</button>
        </>
      );
    };
    render(<Form />);
    fireEvent.focus(field());
    fireEvent.click(field());
    await waitFor(() => expect(document.querySelector('.rmdp-calendar')).toBeTruthy());
    expect([onChange.mock.calls, field().value]).toEqual([[], '']);
    // the calendar closes: the text stands in the message, and the field is empty instead of holding the day it would roll on to
    const type = (value: string) => {
      field().focus();
      fireEvent.change(field(), { target: { value } });
      expect(screen.queryByRole('status')).toBeNull();
    };
    const goTo = (label: string) => {
      const next = screen.getByLabelText(label);
      fireEvent.mouseDown(next);
      next.focus();
      // the message would move a button away under the mouse
      expect(screen.queryByRole('status')).toBeNull();
      fireEvent.click(next);
      expect(document.activeElement).toBe(next);
    };
    type('1405/13/45');
    goTo('توضیح');
    await waitFor(() => expect(field().value).toBe(''));
    expect(document.activeElement).toBe(screen.getByLabelText('توضیح'));
    expect([screen.getByRole('status').textContent?.includes('«۱۴۰۵/۱۳/۴۵»'), onChange.mock.calls.flat()]).toEqual([true, ['1405/13/45']]);
    // the same day in Arabic digits stays on the screen
    for (const value of ['1405/11/05', '١٤٠٥/١١/٠٥']) {
      type(value);
      goTo('توضیح');
      await waitFor(() => expect(field().value).toBe('۱۴۰۵/۱۱/۰۵'));
    }
    expect(onChange).toHaveBeenLastCalledWith('2027-01-25');
    // a form that starts again empties the field too, and another document fills it
    fireEvent.change(field(), { target: { value: '1405/11' } });
    expect(field().value).not.toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'فرم تازه' }));
    expect([field().value, screen.queryByRole('status')]).toEqual(['', null]);
    fireEvent.change(field(), { target: { value: '1405/11' } });
    fireEvent.click(screen.getByRole('button', { name: 'سند دیگر' }));
    expect([toEnglishDigits(field().value), screen.queryByRole('status')]).toEqual(['1405/11/05', null]);
  });
});
