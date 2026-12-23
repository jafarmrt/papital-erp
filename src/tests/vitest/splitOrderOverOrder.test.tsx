import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { PurchaseRequisition } from '../../types';

const fetchJson = vi.fn();
const toastError = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('react-hot-toast', () => ({ toast: { error: (msg: string) => toastError(msg), success: () => undefined } }));
// مرجع پایدار، مانند داده react-query؛ آرایه تازه در هر رندر useEffect انبارهای فرم را بی‌پایان اجرا می‌کند
const { warehousesResult, suppliersResult } = vi.hoisted(() => ({
  warehousesResult: { data: [{ id: 1, code: 'WH1', name: 'انبار مرکزی' }] },
  suppliersResult: { options: [] },
}));
vi.mock('../../hooks/queries/useSettingsQueries', () => ({ useWarehousesQuery: () => warehousesResult }));
vi.mock('../../hooks/useEntitySelectors', () => ({ useSupplierSelectOptions: () => suppliersResult }));
vi.mock('../../components/SearchableSelect', () => ({
  SearchableSelect: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <input aria-label="تامین‌کننده" value={value} onChange={e => onChange(e.target.value)} />
  ),
}));

import { SplitOrderModal } from '../../components/procurement/SplitOrderModal';

const requisition = {
  id: 5, code: 'PR-1405-0005', title: 'درخواست آزمون', status: 'approved', notes: '',
  items: [{ id: 'r1', itemId: 9, itemCode: 'RM-9', itemName: 'سنگ فیروزه', unit: 'عدد', requestedQty: 10, orderedQty: 0, remainingQty: 10, unitPriceEstimate: 1000 }],
} as unknown as PurchaseRequisition;

const renderModal = () => render(<SplitOrderModal isOpen requisition={requisition} onClose={() => undefined} onSuccess={() => undefined} />);
const submit = () => fireEvent.click(screen.getByText('ثبت و صدور سفارش‌های خرید تفکیکی'));
const sentBody = () => JSON.parse(String((fetchJson.mock.calls[0][1] as { body: string }).body)) as Record<string, unknown>;

beforeEach(() => {
  fetchJson.mockReset();
  fetchJson.mockResolvedValue({ success: true, message: 'ok' });
  toastError.mockReset();
});
afterEach(cleanup);

// v8.0.38 (TD-289، تصمیم مالک محصول — گزینه ب): سفارش بیش از مانده درخواست با هشدار و دلیل الزامی
describe('split order over-ordering (TD-289)', () => {
  it('sends no reason and shows no warning when the packages stay within the requisition', async () => {
    renderModal();
    fireEvent.change(screen.getByLabelText('تامین‌کننده'), { target: { value: 'تامین‌کننده الف' } });
    expect(screen.queryByText('سفارش بیش از درخواست')).toBeNull();
    submit();
    await vi.waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(1));
    expect(sentBody().overOrderReason).toBeUndefined();
  });

  it('warns about the excess and blocks submitting until a reason is entered, then sends it', async () => {
    renderModal();
    fireEvent.change(screen.getByLabelText('تامین‌کننده'), { target: { value: 'تامین‌کننده الف' } });
    fireEvent.change(screen.getByDisplayValue('۱۰'), { target: { value: '12' } });

    expect(screen.getByText('سفارش بیش از درخواست')).toBeTruthy();
    expect(screen.getByText(/«سنگ فیروزه»: ۲ عدد بیش از مانده درخواست/)).toBeTruthy();

    submit();
    expect(fetchJson).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining('دلیل سفارش بیش از درخواست'));

    fireEvent.change(screen.getByPlaceholderText('مثال: حداقل تیراژ تامین‌کننده ۲۰ عدد است'), { target: { value: 'پک ۱۲ تایی' } });
    submit();
    await vi.waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(1));
    expect(sentBody().overOrderReason).toBe('پک ۱۲ تایی');
  });
});

// v12 full review, package 5: typing «2.5» one key at a time gave 25, and 25 was ordered
describe('split order quantities with decimals', () => {
  it('keeps the decimal point while typing and orders 2.5', async () => {
    renderModal();
    fireEvent.change(screen.getByLabelText('تامین‌کننده'), { target: { value: 'تامین‌کننده الف' } });
    const quantity = screen.getByLabelText<HTMLInputElement>('مقدار خرید سنگ فیروزه در بسته ۱');
    for (const typed of ['2', '2.', '2.5']) fireEvent.change(quantity, { target: { value: typed } });
    expect(quantity.value).toBe('۲٫۵');
    submit();
    await vi.waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(1));
    const [group] = sentBody().orderGroups as Array<{ items: Array<{ quantity: number; unit: string }> }>;
    expect(group.items).toMatchObject([{ quantity: 2.5, unit: 'عدد' }]);
  });

  it('keeps the zeros before a small quantity: 0.04 is not 4', async () => {
    for (const text of ['0.04', '۰٫۰۴', '0.005', '1.05']) {
      fetchJson.mockClear();
      renderModal();
      fireEvent.change(screen.getByLabelText('تامین‌کننده'), { target: { value: 'تامین‌کننده الف' } });
      const quantity = screen.getByLabelText<HTMLInputElement>('مقدار خرید سنگ فیروزه در بسته ۱');
      fireEvent.change(quantity, { target: { value: '' } });
      expect(quantity.value).toBe('');
      for (const key of text) fireEvent.change(quantity, { target: { value: quantity.value + key } });
      submit();
      await vi.waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(1));
      const [group] = sentBody().orderGroups as Array<{ items: Array<{ quantity: number }> }>;
      expect(group.items[0].quantity).toBe(Number(text.replace('۰٫۰۴', '0.04')));
      cleanup();
    }
  });
});

// v12: the item's unit was renamed after the approval; the form says so, takes the quantity in the new unit and sends that unit
describe('split order of an item whose unit changed after the approval', () => {
  it('shows the unit the server names and sends it with the next submit', async () => {
    fetchJson.mockRejectedValueOnce(Object.assign(new Error('unit changed'), { code: 'PURCHASE_UNIT_MISMATCH', details: { items: [{ itemId: 9, unit: 'عدد', itemUnit: 'بسته' }] } }));
    renderModal();
    fireEvent.change(screen.getByLabelText('تامین‌کننده'), { target: { value: 'تامین‌کننده الف' } });
    submit();
    await screen.findByText(/واحد این کالا اکنون «بسته» است/);
    fireEvent.change(screen.getByLabelText('مقدار خرید سنگ فیروزه در بسته ۱'), { target: { value: '3' } });
    submit();
    await vi.waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(2));
    const body = JSON.parse(String((fetchJson.mock.calls[1][1] as { body: string }).body)) as { orderGroups: Array<{ items: unknown[] }> };
    expect(body.orderGroups[0].items).toMatchObject([{ quantity: 3, unit: 'بسته' }]);
  });
});
