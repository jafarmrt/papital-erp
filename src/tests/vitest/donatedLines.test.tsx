import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Item, ProductionProject, PurchaseListItem, PurchaseRequisition } from '../../types';

const fetchJson = vi.fn();
const toastError = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('react-hot-toast', () => ({ toast: { error: (msg: string) => toastError(msg), success: () => undefined } }));
const { warehousesResult, suppliersResult } = vi.hoisted(() => {
  const parties = [{ id: 12, name: 'تأمین‌کننده الف', partyType: 'supplier', phone: '' }];
  return { warehousesResult: { data: [{ id: 1, code: 'WH1', name: 'انبار مرکزی' }] }, suppliersResult: { suppliers: parties, options: [] } };
});
vi.mock('../../hooks/queries/useSettingsQueries', () => ({ useWarehousesQuery: () => warehousesResult }));
vi.mock('../../hooks/useEntitySelectors', () => ({ useSupplierSelectOptions: () => suppliersResult }));
vi.mock('../../hooks/useAppCurrency', () => ({ useRialDisplay: () => ({ label: 'ریال', amount: (v: number) => `${v} ریال`, number: String, money: (v: number) => `${v} ریال` }) }));
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: () => true, useHasAnyPermission: () => true }));
vi.mock('../../components/SearchableSelect', () => ({
  SearchableSelect: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <input aria-label="تأمین‌کننده" value={value} onChange={e => onChange(e.target.value)} />
  ),
}));

import { SplitOrderModal } from '../../components/procurement/SplitOrderModal';
import { ConfirmWarehouseDeliveryModal } from '../../components/procurement/ConfirmWarehouseDeliveryModal';
import { CreatePurchaseOrderModal } from '../../components/project/CreatePurchaseOrderModal';
import { deliverRequest, donatedField, unsaidFreeLinesOf } from '../../lib/transactions/donatedLines';

const bodyOf = (call: number) => JSON.parse(String((fetchJson.mock.calls[call][1] as { body: string }).body)) as { orderGroups: Array<{ items: Array<Record<string, unknown>> }> };

beforeEach(() => {
  fetchJson.mockReset();
  fetchJson.mockResolvedValue({ success: true, data: { id: 41, code: 'PR-1405-0007', createdDocuments: [{ id: 90, refNumber: 'R-90' }] } });
  toastError.mockReset();
});
afterEach(cleanup);

// v12 full review, package 5 (rule 4.4): a zero price is sent to the server only as goods the user called donated
describe('donated goods in the split form', () => {
  const requisition = {
    id: 5, code: 'PR-1405-0005', title: 'درخواست', status: 'approved', notes: '',
    items: [
      { id: 'r1', itemId: 9, itemCode: 'RM-9', itemName: 'فیروزه', unit: 'عدد', requestedQty: 10, unitPriceEstimate: 0 },
      { id: 'r2', itemId: 10, itemCode: 'RM-10', itemName: 'عقیق', unit: 'عدد', requestedQty: 2, unitPriceEstimate: 500 },
    ],
  } as unknown as PurchaseRequisition;
  const open = () => {
    render(<SplitOrderModal isOpen requisition={requisition} onClose={() => undefined} onSuccess={() => undefined} />);
    fireEvent.change(screen.getByLabelText('تأمین‌کننده'), { target: { value: 'تأمین‌کننده الف' } });
  };
  const submit = () => fireEvent.click(screen.getByText('ثبت و صدور سفارش‌های خرید تفکیکی'));

  it('asks about the line without a price only, and sends it as donated', async () => {
    open();
    expect(screen.queryByLabelText('کالای اهدایی عقیق در بسته ۱')).toBeNull();
    submit();
    expect(fetchJson).not.toHaveBeenCalled();
    expect(toastError.mock.calls[0][0]).toContain('«فیروزه»');

    fireEvent.click(screen.getByLabelText('کالای اهدایی فیروزه در بسته ۱'));
    submit();
    await vi.waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(1));
    expect(bodyOf(0).orderGroups[0].items.map(i => [i.itemId, i.unitPrice, i.donated])).toEqual([[9, 0, true], [10, 500, undefined]]);
  });

  it('counts a discount of the whole price as no price', () => {
    const order = (discount: number) => [{ id: 4, items: [{ itemId: 9, itemName: 'فیروزه', quantity: 2, unitPrice: 50, discount }] }];
    expect(unsaidFreeLinesOf(order(100))).toHaveLength(1);
    expect(unsaidFreeLinesOf(order(99))).toEqual([]);
  });

  it('forgets the tick of a line that has a price now', () => {
    expect(donatedField({ unitPrice: 0, donated: true })).toEqual({ donated: true });
    expect(donatedField({ unitPrice: 300, donated: true })).toEqual({});
    expect(donatedField({ unitPrice: '', donated: false })).toEqual({});
  });
});

describe('donated goods in the direct order of a project', () => {
  const project = { id: 7, project_code: 'PRJ-7', title: 'سفارش' } as unknown as ProductionProject;
  const purchaseList = [{ id: 'l1', itemCode: 'RM-9', itemName: 'فیروزه', category: '', totalRequiredQty: 3, unit: 'عدد', warehouseStockQty: 0, toPurchaseQty: 3 }] as PurchaseListItem[];
  const items = [{ id: 9, code: 'RM-9', name: 'فیروزه', unit: 'عدد', weighted_average_cost: 0 }] as unknown as Item[];
  const open = () => render(<CreatePurchaseOrderModal isOpen onClose={() => undefined} project={project} purchaseList={purchaseList} warehouseItems={items} onOrderCreated={() => undefined} />);

  it('stops before the requisition is stored, and sends the tick with the order only', async () => {
    open();
    expect(screen.queryByLabelText('کالای اهدایی فیروزه')).toBeNull();
    fireEvent.click(screen.getByText('سفارش خرید پیش‌نویس به تأمین‌کننده (سریع)'));
    fireEvent.change(screen.getByLabelText('تأمین‌کننده'), { target: { value: '12' } });
    fireEvent.click(screen.getByText('صدور سفارش خرید پیش‌نویس'));
    expect(fetchJson).not.toHaveBeenCalled();
    expect(toastError.mock.calls[0][0]).toContain('«فیروزه»');

    fireEvent.click(screen.getByLabelText('کالای اهدایی فیروزه'));
    fireEvent.click(screen.getByText('صدور سفارش خرید پیش‌نویس'));
    await vi.waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(2));
    expect(JSON.stringify(bodyOf(0))).not.toContain('donated');
    expect(bodyOf(1).orderGroups[0].items[0]).toMatchObject({ itemId: 9, unitPrice: 0, donated: true });
  });

  it('asks nothing for a requisition, whose price is only an estimate', async () => {
    open();
    fireEvent.click(screen.getByText('ثبت و ارسال درخواست به کارتابل تدارکات'));
    await vi.waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(1));
    expect(toastError).not.toHaveBeenCalled();
  });
});

describe('donated goods at the delivery of an older order', () => {
  const line = (itemId: number, itemName: string, unitPrice: number, donated = false) => ({ id: itemId, itemId, itemName, quantity: 1, unitPrice, donated });
  const orders = [
    { id: 41, refNumber: 'R-41', items: [line(1, 'فیروزه', 0), line(1, 'فیروزه', 0), line(2, 'عقیق', 500)] },
    { id: 42, refNumber: 'R-42', items: [line(1, 'فیروزه', 0), line(3, 'مروارید', 0, true)] },
  ];
  const confirmButton = () => screen.getByText<HTMLElement>('تأیید و صدور رسید قطعی انبار').closest('button')!;

  it('one order: the delivery waits for the tick and names the item', () => {
    const onConfirm = vi.fn();
    render(<ConfirmWarehouseDeliveryModal isOpen isSubmitting={false} onClose={() => undefined} onConfirm={onConfirm} order={orders[0]} />);
    expect(confirmButton().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('کالای اهدایی: فیروزه'));
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    const donatedItemIds = onConfirm.mock.calls[0][0] as (orderId: number) => number[];
    expect(donatedItemIds(41)).toEqual([1]);
  });

  it('several orders: each is confirmed on its own; an order with nothing to ask is delivered as before', () => {
    const onConfirm = vi.fn();
    render(<ConfirmWarehouseDeliveryModal isOpen isSubmitting={false} onClose={() => undefined} onConfirm={onConfirm} order={null} bulkOrders={orders} />);
    fireEvent.click(screen.getByLabelText('کالای اهدایی: فیروزه (سفارش R-۴۱)'));
    expect(confirmButton().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('کالای اهدایی: فیروزه (سفارش R-۴۲)'));
    fireEvent.click(confirmButton());
    const donatedItemIds = onConfirm.mock.calls[0][0] as (orderId: number) => number[];
    expect([donatedItemIds(41), donatedItemIds(42)]).toEqual([[1], [1]]);

    cleanup();
    render(<ConfirmWarehouseDeliveryModal isOpen isSubmitting={false} onClose={() => undefined} onConfirm={onConfirm} order={{ id: 43, items: [line(2, 'عقیق', 500)] }} />);
    expect(screen.queryByText(/کالای اهدایی:/)).toBeNull();
    expect(confirmButton().disabled).toBe(false);
  });

  it('sends a body only when something was confirmed', () => {
    expect(deliverRequest([])).toEqual({ method: 'POST' });
    expect(JSON.parse(String(deliverRequest([1]).body))).toEqual({ donatedItemIds: [1] });
    expect(unsaidFreeLinesOf(orders).map(l => `${l.orderId}-${l.itemId}`)).toEqual(['41-1', '42-1']);
  });
});
