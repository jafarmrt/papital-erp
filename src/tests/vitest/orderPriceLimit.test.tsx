/**
 * Full review fixes, package 2 (owner's decision, 2026-12-22): a purchase order priced more than 20 percent above the approved
 * estimate waits for another user. The rule itself, the split form and the order list; the server side is
 * `reg_purchase_price_second_approval_v12`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ProcurementOrder, PurchaseRequisition } from '../../types';

const { warehousesResult, suppliersResult } = vi.hoisted(() => ({
  warehousesResult: { data: [{ id: 1, code: 'WH1', name: 'Main' }] },
  suppliersResult: { options: [] },
}));
vi.mock('../../api', () => ({ fetchJson: vi.fn() }));
vi.mock('../../hooks/queries/useSettingsQueries', () => ({ useWarehousesQuery: () => warehousesResult }));
vi.mock('../../hooks/useEntitySelectors', () => ({ useSupplierSelectOptions: () => suppliersResult }));
vi.mock('../../hooks/useAppCurrency', () => ({
  useRialDisplay: () => ({ label: 'IRR', amount: (v: number) => `${v} IRR`, number: (v: number) => String(v), money: (v: number) => `${v} IRR`, unit: 'IRR' }),
  useAppCurrency: () => 'IRR',
}));
vi.mock('../../components/SearchableSelect', () => ({ SearchableSelect: () => null }));

import { SplitOrderModal } from '../../components/procurement/SplitOrderModal';
import { ProcurementOrderList } from '../../components/procurement/ProcurementOrderList';
import { orderPriceOverruns, pendingOrderPrices, pricesOthersSet, type OrderPriceApproval } from '../../lib/procurement/orderPriceLimit';

const rows = [
  { itemId: 1, itemName: 'silver', unitPriceEstimate: 1000 },
  { itemId: 1, itemName: 'silver', unitPriceEstimate: 1500 },
  { itemId: 2, itemName: 'stone', unitPriceEstimate: 0 },
  { itemId: 3, itemName: 'box', unitPriceEstimate: 0.1 },
];
const approval = (items: Array<{ itemId: number; approvedPrice: string | null; setByIds?: number[] }>): OrderPriceApproval => ({
  items: items.map(item => ({ setByIds: [5], approvedById: item.approvedPrice ? 7 : null, approvedByName: 'x', approvedAt: '2026-12-22', ...item })),
});

beforeEach(() => { window.HTMLElement.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

describe('the price limit over the approved estimate', () => {
  it('counts only a price above 20 percent, against the highest estimate of the item', () => {
    expect(orderPriceOverruns(rows, [{ itemId: 1, unitPrice: 1800 }])).toEqual([]);
    expect(orderPriceOverruns(rows, [{ itemId: 1, unitPrice: '1800.01' }, { itemId: 1, unitPrice: 10 }]))
      .toEqual([{ itemId: 1, itemName: 'silver', estimate: 1500, unitPrice: 1800.01, exactPrice: '1800.01', percent: 20.1 }]);
    expect(orderPriceOverruns(rows, [{ itemId: 3, unitPrice: 0.12 }])).toEqual([]);
    expect(orderPriceOverruns(rows, [{ itemId: 3, unitPrice: 0.3 }]).map(o => o.percent)).toEqual([200]);
  });

  it('an item without an estimate, or outside the requisition, has nothing to be compared with', () => {
    expect(orderPriceOverruns(rows, [{ itemId: 2, unitPrice: 9_000_000 }, { itemId: 99, unitPrice: 5 }, { itemId: null, unitPrice: 5 }])).toEqual([]);
  });

  it('an approved price covers itself and any lower one, not a higher one or another item', () => {
    const over = orderPriceOverruns([...rows, { itemId: 4, itemName: 'chain', unitPriceEstimate: 100 }], [{ itemId: 1, unitPrice: 3000 }, { itemId: 4, unitPrice: 200 }]);
    expect(pendingOrderPrices(over, null).map(o => o.itemId)).toEqual([1, 4]);
    expect(pendingOrderPrices(over, approval([{ itemId: 1, approvedPrice: '3000' }])).map(o => o.itemId)).toEqual([4]);
    expect(pendingOrderPrices(over, approval([{ itemId: 1, approvedPrice: '2999.99' }, { itemId: 4, approvedPrice: '250' }])).map(o => o.itemId)).toEqual([1]);
    expect(pendingOrderPrices(over, approval([{ itemId: 1, approvedPrice: null }, { itemId: 4, approvedPrice: null }])).length).toBe(2);
  });

  it('a user approves only the prices another user set; one with no known user is open to all', () => {
    const over = orderPriceOverruns([...rows, { itemId: 4, itemName: 'chain', unitPriceEstimate: 100 }], [{ itemId: 1, unitPrice: 3000 }, { itemId: 4, unitPrice: 200 }]);
    const set = approval([{ itemId: 1, approvedPrice: null, setByIds: [5, 8] }]);
    expect(pricesOthersSet(over, set, 5).map(o => o.itemId)).toEqual([4]);
    expect(pricesOthersSet(over, set, 8).map(o => o.itemId)).toEqual([4]);
    expect(pricesOthersSet(over, set, 6).map(o => o.itemId)).toEqual([1, 4]);
  });
});

describe('the split form and the order list', () => {
  const requisition = {
    id: 5, code: 'PR-1405-0005', title: 'x', status: 'approved', notes: '',
    items: [{ id: 'r1', itemId: 9, itemCode: 'RM-9', itemName: 'silver sheet', unit: 'عدد', requestedQty: 1, orderedQty: 0, remainingQty: 1, unitPriceEstimate: 1000 }],
  } as unknown as PurchaseRequisition;

  it('the form says before the issue that a high price waits for another user', () => {
    const NOTE = { name: 'قیمت بالاتر از برآورد' };
    render(<SplitOrderModal isOpen requisition={requisition} onClose={() => undefined} onSuccess={() => undefined} />);
    expect(screen.queryByRole('note', NOTE)).toBeNull();
    const price = screen.getAllByRole('textbox').find(el => /^1[,٬]?000$|^۱[,٬]?۰۰۰$/.test((el as HTMLInputElement).value)) as HTMLInputElement;
    fireEvent.change(price, { target: { value: '1350' } });
    expect(screen.getByRole('note', NOTE).textContent).toContain('silver sheet: برآورد 1000 IRR، قیمت سفارش 1350 IRR (۳۵ درصد بالاتر)');
    fireEvent.change(price, { target: { value: '1200' } });
    expect(screen.queryByRole('note', NOTE)).toBeNull();
  });

  const order = (priceApproval: ProcurementOrder['priceApproval']): ProcurementOrder => ({
    id: 3, refNumber: '12', docType: 'receipt', status: 'draft', date: '2026-12-22', supplierName: 's', notes: '', totalAmount: 1350, itemsCount: 1, version: 4, priceApproval,
    items: [{ id: 1, itemId: 9, itemName: 'silver sheet', itemCode: 'RM-9', unit: 'عدد', quantity: 1, unitPrice: 1350, estimate: 1000, totalPrice: 1350 }] as ProcurementOrder['items'],
  });
  const silver = { itemId: 9, itemName: 'silver sheet', estimate: 1000, unitPrice: 1350, percent: 35, pending: true, setByViewer: false };
  const renderList = (o: ProcurementOrder, onApprovePrice?: (order: ProcurementOrder) => void) => render(
    <ProcurementOrderList orders={[o]} total={1} page={1} pageSize={20} onPageChange={() => undefined} search="" onSearchChange={() => undefined} isLoading={false}
      type="active" onDeliverOrder={() => undefined} onApprovePrice={onApprovePrice} />);
  const deliver = () => screen.getByText('تأیید و تحویل به انبار').closest('button') as HTMLButtonElement;

  it('a waiting order is not delivered; the approver gets the button, the user who set the price the reason', () => {
    const onApprove = vi.fn();
    renderList(order({ pending: true, items: [silver], approvedByName: '' }), onApprove);
    expect(deliver().disabled).toBe(true);
    fireEvent.click(screen.getByText('تأیید قیمت این سفارش'));
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ id: 3, version: 4 }));
    cleanup();
    renderList(order({ pending: true, items: [{ ...silver, setByViewer: true }], approvedByName: '' }), onApprove);
    expect(screen.queryByText('تأیید قیمت این سفارش')).toBeNull();
    expect(screen.getByText(/قیمتی را که خودتان گذاشته‌اید کاربر دیگری/)).toBeTruthy();
    cleanup();
    // one item of each user: the button stays, and each line says its state
    renderList(order({ pending: true, items: [silver, { ...silver, itemId: 10, itemName: 'stone', setByViewer: true }, { ...silver, itemId: 11, itemName: 'chain', pending: false }], approvedByName: 'Approver' }), onApprove);
    expect(screen.getByText('تأیید قیمت این سفارش')).toBeTruthy();
    expect(screen.getAllByRole('listitem').map(li => li.textContent?.split('؛ ')[1])).toEqual(['منتظر تأیید', 'قیمت را خودتان گذاشته‌اید', 'تأیید شده']);
  });

  it('an approved or normal order is delivered as before; the lines show the estimate', () => {
    renderList(order({ pending: false, items: [{ ...silver, pending: false }], approvedByName: 'Approver' }));
    expect(deliver().disabled).toBe(false);
    fireEvent.click(screen.getByTitle('مشاهده اقلام'));
    expect(screen.getByText(/Approver تأیید کرده است/)).toBeTruthy();
    expect(screen.getByText('1000')).toBeTruthy();
    cleanup();
    renderList(order(null));
    expect(deliver().disabled).toBe(false);
  });
});
