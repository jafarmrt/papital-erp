import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';
import InvoicePrintView from '../../components/InvoicePrintView';
import { leadProformaState } from '../../lib/crm/leadProformaState';

/** v12 evaluation: the title of a sales file is the seller's own and never reaches the paper the buyer gets */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));

const doc = (notes: string) => ({
  id: 21, ref_number: 'PF-21', date: '2026-10-01', status: 'proforma', type: 'invoice', currency: 'IRR', buyer_name: 'buyer', notes,
  items: [{ item_id: 3, name: 'ring', code: 'P-3', unit: 'عدد', quantity: 1, unit_price: 1000, discount: 0 }],
});
const print = (notes: string) => {
  fetchJson.mockResolvedValue({});
  renderWithQuery(<InvoicePrintView printedDoc={doc(notes)} />);
};

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
});

describe('the notes of a proforma from a sales file', () => {
  it('a new one starts with no notes, and keeps the file by its id', () => {
    const state = leadProformaState({ id: 7, title: 'مشتری چانه‌زن' }, { id: 3, name: 'buyer' });
    expect(state.crmLeadId).toBe(7);
    expect(JSON.stringify({ ...state, buyerName: '' })).not.toContain('چانه‌زن');
  });

  it('an older one is printed without the line of the file, with everything else in its notes', () => {
    print('صادره از پرونده فروش #7 - مشتری چانه‌زن\nتحویل دو هفته پس از پیش‌پرداخت');
    expect(document.body.textContent).not.toContain('چانه‌زن');
    expect(screen.getByText('تحویل دو هفته پس از پیش‌پرداخت')).toBeTruthy();
  });

  it('the screen says that a line is not printed, whatever its line ending; words before the file\'s name are printed', () => {
    print('تحویل فوری، صادره از پرونده فروش #7 - مشتری چانه‌زن\r\nخط دوم');
    expect(screen.getByText(/تحویل فوری،\s+خط دوم/)).toBeTruthy();
    expect(screen.getByText(/چاپ نمی‌شود/).className).toContain('print:hidden');
    cleanup();
    print('خط دوم');
    expect(screen.queryByText(/چاپ نمی‌شود/)).toBeNull();
  });

  it('one with only that line is printed as one without notes', () => {
    print('صادره از پرونده فروش #7 - مشتری چانه‌زن');
    expect(screen.getByText('توضیحات خاصی ثبت نشده است.')).toBeTruthy();
  });
});
