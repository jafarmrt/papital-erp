import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { renderWithQuery } from './helpers/queryWrapper';
import { emptyTransfer, transferBlock, withAllGoods, withGoods, type TransferGoods } from '../../lib/inventory/warehouseTransferForm';
import { TRANSFER_MAX_LINES, type WarehouseGoods } from '../../lib/inventory/warehouseTransfer';
import { formatPersianNumber, formatPersianPrice } from '../../utils';

/**
 * v12 (request 10): the transfer window holds many goods on one document, lists all that is left in a warehouse, and the
 * print of a transfer shows the sale price of each item.
 */
/** Persian words the tests look for, kept apart from the assertions (AGENTS §6, terminal English) */
const SHOWN = {
  from: /انبار مبدا/, to: /انبار مقصد/, quantity: /^مقدار انتقال/, remove: /^برداشتن/, all: /افزودن همهٔ مانده/, submit: /تأیید و صدور/,
  priceList: 'قیمت فروش از فهرست', noPrice: 'بدون قیمت', short: /موجودی انبار مبدا کافی نیست/, reserved: /رزرو/,
} as const;

const GOODS: TransferGoods[] = [1, 2, 3].map(id => ({ id, code: `P-${id}`, name: `N${id}`, unit: 'u', stocks: { MAIN: 10, EVENT: 0 } }));
const held = (id: number, stock: number, reserved = 0): WarehouseGoods => ({ id, code: `P-${id}`, name: `N${id}`, unit: 'u', secondUnit: null, secondUnitRatio: null, stock, reserved, movable: stock - reserved });
let left: WarehouseGoods[] = [];
let sent: Array<Record<string, unknown>> = [];
let refusal: string | null = null;
const confirmAction = vi.fn(async () => true);
const granted = new Set<string>();

vi.mock('../../api', () => ({
  fetchJson: async (url: string, options?: { method?: string; body?: string }) => {
    if (url === '/warehouses') return [{ code: 'MAIN', name: 'WM' }, { code: 'EVENT', name: 'WE' }, { code: 'OTHER', name: 'WO' }];
    if (url.startsWith('/documents/next-ref')) return { nextRef: '5' };
    if (url.startsWith('/inventory/transfer/goods')) return url.endsWith('=EVENT') ? { data: left, total: left.length } : { data: [], total: 0 };
    if (url === '/inventory/transfer' && options?.method === 'POST') {
      sent.push(JSON.parse(String(options.body)));
      if (refusal) throw new Error(refusal);
      return { data: { transferDocId: 44, refNumber: '5' } };
    }
    if (url.startsWith('/items/prices/for-items')) {
      return { strategies: ['L1', 'L2'], prices: { 1: [{ id: 1, itemId: 1, title: 'L1', price: 250000, currency: 'IRR' }, { id: 2, itemId: 1, title: 'L2', price: '12.345', currency: 'EUR' }], 3: [{ id: 3, itemId: 3, title: 'L2', price: '9.875', currency: 'EUR' }] } };
    }
    return { data: [] };
  },
}));
vi.mock('../../components/ConfirmDialogHost', () => ({ confirmAction: () => confirmAction() }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { toast: t, default: t };
});
vi.mock('../../contexts/AuthContext', () => ({
  useHasPermission: (p: string) => granted.has(p),
  useHasAnyPermission: (list: readonly string[]) => list.some(p => granted.has(p)),
}));
vi.mock('../../components/SearchableSelect', () => ({
  SearchableSelect: ({ onChange, buttonRef }: { onChange: (value: string, raw?: unknown) => void; buttonRef?: React.Ref<HTMLButtonElement> }) => (
    <>{GOODS.map((g, i) => <button key={g.id} ref={i === 0 ? buttonRef : undefined} type="button" onClick={() => onChange(String(g.id), g)}>{`pick ${g.id}`}</button>)}</>
  ),
}));

import WarehouseTransferModal from '../../components/WarehouseTransferModal';
import { TransferDocumentPrint } from '../../components/inventory/TransferDocumentPrint';

beforeEach(() => { left = []; sent = []; refusal = null; granted.clear(); confirmAction.mockClear(); confirmAction.mockResolvedValue(true); });
afterEach(cleanup);

const quantities = () => screen.queryAllByLabelText(SHOWN.quantity) as HTMLInputElement[];
const select = (label: RegExp) => screen.getByLabelText(label) as HTMLSelectElement;
async function openWindow(mode: 'transfer' | 'returnAll' = 'transfer') {
  const onSuccess = vi.fn();
  const onClose = vi.fn();
  renderWithQuery(<WarehouseTransferModal isOpen mode={mode} onClose={onClose} onSuccess={onSuccess} />);
  await waitFor(() => expect(select(SHOWN.to).value).not.toBe(''));
  return { onSuccess, onClose };
}
const submit = () => fireEvent.submit(screen.getByRole('button', { name: SHOWN.submit }).closest('form') as HTMLFormElement);

describe('the transfer window with many goods', () => {
  it('sends every listed item on one transfer and gives the page the new document', async () => {
    const { onSuccess, onClose } = await openWindow();
    fireEvent.click(screen.getByText('pick 1'));
    await waitFor(() => expect(document.activeElement).toBe(quantities()[0]));
    fireEvent.change(quantities()[0], { target: { value: '4' } });
    // Enter goes back to the picker and records nothing
    fireEvent.keyDown(quantities()[0], { key: 'Enter' });
    expect(document.activeElement).toBe(screen.getByText('pick 1'));
    fireEvent.click(screen.getByText('pick 2'));
    fireEvent.click(screen.getByText('pick 3'));
    fireEvent.click(screen.getByText('pick 1'));
    expect(quantities().map(q => q.value)).toEqual([formatPersianNumber(4), '', '']);
    fireEvent.change(quantities()[1], { target: { value: '2.5' } });
    submit();
    expect(sent).toHaveLength(0);
    expect(screen.getByRole('alert').textContent).toContain('N3');
    fireEvent.click(screen.getAllByRole('button', { name: SHOWN.remove })[2]);
    submit();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith(44));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ fromLocation: 'MAIN', toLocation: 'EVENT', refNumber: 'auto', lines: [{ itemId: 1, quantity: '4' }, { itemId: 2, quantity: '2.5' }] });
  });

  it('keeps the goods when the server refuses, and names a short item before asking the server', async () => {
    const { onClose } = await openWindow();
    fireEvent.click(screen.getByText('pick 1'));
    fireEvent.change(quantities()[0], { target: { value: '11' } });
    submit();
    expect(screen.getByRole('alert').textContent).toMatch(SHOWN.short);
    expect(sent).toHaveLength(0);
    fireEvent.change(quantities()[0], { target: { value: '10' } });
    refusal = 'refused by the server';
    submit();
    expect(await screen.findByText('refused by the server')).toBeTruthy();
    expect(quantities()).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lists all that is left in the picked warehouse, less what proformas hold, and sends it to the main one', async () => {
    left = [held(1, 3), held(2, 5, 2), held(3, 4, 4)];
    const { onSuccess } = await openWindow('returnAll');
    expect([select(SHOWN.from).value, select(SHOWN.to).value]).toEqual(['', 'MAIN']);
    fireEvent.change(select(SHOWN.from), { target: { value: 'EVENT' } });
    await waitFor(() => expect(quantities().map(q => q.value)).toEqual([3, 3].map(n => formatPersianNumber(n))));
    expect(screen.getByRole('status').textContent).toMatch(SHOWN.reserved);
    fireEvent.change(quantities()[0], { target: { value: '1' } });
    submit();
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(sent[0]).toMatchObject({ fromLocation: 'EVENT', toLocation: 'MAIN', lines: [{ itemId: 1, quantity: '1' }, { itemId: 2, quantity: '3' }] });
  });

  it('asks before another warehouse replaces the goods of a return', async () => {
    left = [held(1, 3)];
    await openWindow('returnAll');
    fireEvent.change(select(SHOWN.from), { target: { value: 'EVENT' } });
    await waitFor(() => expect(quantities()).toHaveLength(1));
    confirmAction.mockResolvedValue(false);
    fireEvent.change(select(SHOWN.from), { target: { value: 'OTHER' } });
    await waitFor(() => expect(confirmAction).toHaveBeenCalledTimes(1));
    expect([select(SHOWN.from).value, quantities().length]).toEqual(['EVENT', 1]);
    confirmAction.mockResolvedValue(true);
    fireEvent.change(select(SHOWN.from), { target: { value: 'OTHER' } });
    await waitFor(() => expect(quantities()).toHaveLength(0));
    expect(select(SHOWN.from).value).toBe('OTHER');
  });

  it('adds what is left to the goods already listed, and keeps their quantities', async () => {
    left = [held(1, 3), held(2, 5)];
    await openWindow();
    fireEvent.change(select(SHOWN.to), { target: { value: 'MAIN' } });
    fireEvent.change(select(SHOWN.from), { target: { value: 'EVENT' } });
    fireEvent.click(screen.getByText('pick 2'));
    fireEvent.change(quantities()[0], { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: SHOWN.all }));
    await waitFor(() => expect(quantities().map(q => q.value)).toEqual([1, 3].map(n => formatPersianNumber(n))));
  });
});

describe('the goods of a transfer form', () => {
  const draft = { ...emptyTransfer('2026-01-01'), fromLocation: 'EVENT', toLocation: 'MAIN' };

  it('takes no more goods than one transfer holds, and says how many stay', () => {
    const data = Array.from({ length: TRANSFER_MAX_LINES }, (_, i) => held(i + 1, 1));
    const listed = withGoods(draft, { ...GOODS[0], id: 9999 });
    const { draft: full, note } = withAllGoods(listed, { data, total: TRANSFER_MAX_LINES + 30 });
    expect(full.lines).toHaveLength(TRANSFER_MAX_LINES);
    expect(note).toContain(formatPersianNumber(31));
  });

  it('refuses one warehouse for both sides, no goods, and an item without a quantity', () => {
    expect(transferBlock({ ...draft, toLocation: 'EVENT' })).not.toBeNull();
    expect(transferBlock(draft)).not.toBeNull();
    expect(transferBlock(withGoods(draft, GOODS[0]))).toContain('N1');
    const ready = withAllGoods(draft, { data: [held(1, 0.3333)], total: 1 }).draft;
    expect([ready.lines[0].quantity, transferBlock(ready)]).toEqual(['0.3333', null]);
  });
});

describe('the print of a transfer with sale prices', () => {
  const doc = { id: 44, refNumber: '5', date: '2026-01-01', items: [{ item_id: 1, code: 'P-1', name: 'N1', unit: 'u', quantity: 0.3333 }, { item_id: 2, code: 'P-2', name: 'N2', unit: 'u', quantity: 2 }] };

  it('shows the price of the chosen list in its own currency, and says how many goods have none', async () => {
    granted.add('documents.create');
    renderWithQuery(<TransferDocumentPrint doc={doc} onClose={() => undefined} />);
    expect(await screen.findByText(formatPersianPrice(250000, 'IRR'))).toBeTruthy();
    const table = within(screen.getByRole('table'));
    expect(table.getByText(new RegExp(formatPersianNumber(0.3333, 4)))).toBeTruthy();
    const list = screen.getByLabelText(SHOWN.priceList);
    expect(document.body.lastElementChild?.classList.contains('doc-print-root')).toBe(true); // straight under the body: the pages after the first are printed too
    fireEvent.change(list, { target: { value: 'L2' } });
    expect(table.getByText(formatPersianPrice('12.345', 'EUR'))).toBeTruthy();
    expect(table.getAllByRole('columnheader')).toHaveLength(5);
    fireEvent.change(list, { target: { value: '' } });
    expect(table.getAllByRole('columnheader')).toHaveLength(4);
    expect(screen.getByText(SHOWN.noPrice)).toBeTruthy();
  });

  it('opens on the first list that has a price for its goods', async () => {
    granted.add('documents.create');
    renderWithQuery(<TransferDocumentPrint doc={{ ...doc, items: [{ item_id: 3, code: 'P-3', name: 'N3', unit: 'u', quantity: 1 }] }} onClose={() => undefined} />);
    expect(await screen.findByText(formatPersianPrice('9.875', 'EUR'))).toBeTruthy();
    expect((screen.getByLabelText(SHOWN.priceList) as HTMLSelectElement).value).toBe('L2');
  });

  it('prints without prices for a user who may not read them', async () => {
    renderWithQuery(<TransferDocumentPrint doc={doc} onClose={() => undefined} />);
    expect(screen.queryByLabelText(SHOWN.priceList)).toBeNull();
    expect(screen.getAllByRole('columnheader')).toHaveLength(4);
  });
});
