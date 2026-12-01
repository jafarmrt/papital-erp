import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FaqFields } from '../../components/storefront/pages/FaqFields';
import { FAQ_MAX, emptySection, type FaqSection } from '../../lib/storefront/storefrontPageRules';

/** Site design piece 11: the builder's fields of «پرسش‌های پرتکرار» */
afterEach(cleanup);

let last: FaqSection | null = null;
function Harness() {
  const [section, setSection] = useState(emptySection('faq') as FaqSection);
  return <FaqFields section={section} onChange={next => { last = next; setSection(next); }} />;
}

describe('the fields of «پرسش‌های پرتکرار»', () => {
  it('writes, adds, moves and removes questions, and keeps an answer to one paragraph', () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('عنوان بخش'), { target: { value: 'پرسش‌های خرید' } });
    fireEvent.change(screen.getByLabelText('متن پرسش'), { target: { value: 'کی می‌رسد؟' } });
    fireEvent.change(screen.getByLabelText('پاسخ'), { target: { value: 'سه روز\nکاری.' } });
    fireEvent.click(screen.getByRole('button', { name: 'پرسش تازه' }));
    fireEvent.change(screen.getAllByLabelText('متن پرسش')[1], { target: { value: 'هدیه' } });
    fireEvent.click(screen.getByRole('button', { name: 'پرسش ۲ بالاتر' }));
    expect(last).toEqual({ kind: 'faq', background: 'white', title: 'پرسش‌های خرید', items: [{ question: 'هدیه', answer: '' }, { question: 'کی می‌رسد؟', answer: 'سه روز کاری.' }] });
    fireEvent.click(screen.getByRole('button', { name: 'حذف پرسش ۱' }));
    expect(last?.items).toEqual([{ question: 'کی می‌رسد؟', answer: 'سه روز کاری.' }]);
  });

  it('offers no question past the last one a part may have', () => {
    render(<Harness />);
    const add = screen.getByRole('button', { name: 'پرسش تازه' }) as HTMLButtonElement;
    for (let i = 1; i < FAQ_MAX; i++) fireEvent.click(add);
    expect(screen.getAllByLabelText('متن پرسش')).toHaveLength(FAQ_MAX);
    expect(add.disabled).toBe(true);
  });
});
