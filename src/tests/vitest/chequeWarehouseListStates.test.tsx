import type { FormEvent, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

/** Full review, package 9: cheques and warehouses that were not read are never shown, or refused, as «none is recorded» */
const { toastError, refused } = vi.hoisted(() => ({ toastError: vi.fn(), refused: { urls: [] as string[], people: [] as unknown[], items: [] as unknown[] } }));
vi.mock('../../api', () => ({
  fetchJson: (url: string) => (refused.urls.includes(url) ? Promise.reject(new Error('Internal Server Error')) : Promise.resolve(url === '/personnel' ? refused.people : url.startsWith('/items/options') ? refused.items : [])),
}));
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ userPermissions: { permissions: ['warehouse.in', 'warehouse.out', 'documents.finalize'], isAdmin: false } }),
  useHasPermission: () => false,
  useHasAnyPermission: () => false,
}));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: toastError });
  return { toast: t, default: t };
});

import DocumentsPage from '../../pages/DocumentsPage';
import { OpenProformasPanel } from '../../components/invoices/create/OpenProformasPanel';
import { ChequesTab } from '../../components/accounting/ChequesTab';
import { InvoiceHeaderFields } from '../../components/invoices/create/InvoiceHeaderFields';
import { useStockDocumentSubmit } from '../../hooks/documents/useStockDocumentSubmit';
import type { StockDocumentForm } from '../../hooks/documents/useStockDocumentForm';
import type { StockDocumentReferenceData } from '../../hooks/documents/useStockDocumentReferenceData';
import { StockItemPicker } from '../../components/documents/stock/StockItemPicker';
import { ProjectReservedItemsCard } from '../../components/documents/stock/ProjectReservedItemsCard';
import { createStockDocumentItemActions } from '../../hooks/documents/stockDocumentItemActions';
import { useDocumentDetailChange } from '../../hooks/invoices/useDocumentDetailChange';
import type { GlobalReservation, StockDocProject } from '../../lib/documents/stockReservations';
import { DocItemsTable } from '../../components/documents/DocItemsTable';
import { GlobalReservationsPanel } from '../../components/documents/GlobalReservationsPanel';
import { REFRESH_FAILED_TITLE } from '../../components/common/ListState';
import { RESERVATIONS_NOT_READ, WAREHOUSES_NOT_READ, type ReadState } from '../../lib/readState';
import type { Item, User } from '../../types';
import { READ_LOADING, READ_OK, readFailed } from './helpers/readStates';

afterEach(() => { cleanup(); toastError.mockReset(); });
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
const nothing = () => undefined;

describe('list states of cheques and warehouses', () => {
  const cheques = (read: ReadState) => render(
    <ChequesTab cheques={[]} read={read} bankAccounts={[]} customers={[]} personnelList={[]} loading={false} onRefresh={nothing}
      onCreateCheque={async () => undefined} onUpdateStatus={async () => undefined} onDeleteCheque={async () => undefined} />, { wrapper });

  it('the cheque list says loading, not read (with a retry) or empty', () => {
    const retry = vi.fn();
    cheques(readFailed(retry));
    expect(screen.getByText('فهرست چک‌ها از سرور خوانده نشد')).toBeTruthy();
    expect(screen.queryByText('چکی ثبت نشده است')).toBeNull();
    fireEvent.click(screen.getByText('تلاش دوباره'));
    expect(retry).toHaveBeenCalledTimes(1);
    cleanup();
    cheques(READ_LOADING);
    expect(screen.getByText('در حال خواندن…')).toBeTruthy();
    cleanup();
    cheques(READ_OK);
    expect(screen.getByText('چکی ثبت نشده است')).toBeTruthy();
  });

  const header = (read: ReadState) => render(
    <InvoiceHeaderFields status="proforma" onStatusChange={nothing} finalDisabled={false} finalOptionNote="" currency="IRR" onCurrencyChange={nothing}
      exchangeRate={0} onExchangeRateChange={nothing} warehouses={[]} warehousesRead={read} location="" onLocationChange={nothing} multiWarehouseEdit={false}
      refNumber="auto" date="2026-10-01" onDateChange={nothing} dueDate="" onDueDateChange={nothing} dueDateFill={null} paperNumber="" onPaperNumberChange={nothing}
      validUntil="" onValidUntilChange={nothing} project={null} onProjectChange={nothing} seller={null} onSellerChange={nothing} />, { wrapper });

  it('the invoice form names an unread list of warehouses, not «no warehouse is defined»', () => {
    header(readFailed());
    expect(screen.getByText('فهرست انبارها از سرور خوانده نشد')).toBeTruthy();
    expect(screen.queryByText(/هنوز انباری تعریف نشده است/)).toBeNull();
    cleanup();
    header(READ_OK);
    expect(screen.getByText(/هنوز انباری تعریف نشده است/)).toBeTruthy();
  });

  it('saving a stock document refuses with the reason that is true', async () => {
    const form = { actionType: 'in', docType: 'receipt', docItems: [], currency: 'IRR', exchangeRate: 0 } as unknown as StockDocumentForm;
    const refusal = async (warehousesRead: ReadState) => {
      const refData = { warehouses: [], warehousesRead } as unknown as StockDocumentReferenceData;
      const { result } = renderHook(() => useStockDocumentSubmit(form, refData, { id: 1 } as User), { wrapper });
      await act(async () => { await result.current.handleSubmit({ preventDefault: nothing } as unknown as FormEvent); });
      return toastError.mock.lastCall?.[0];
    };
    expect(await refusal(readFailed())).toBe(WAREHOUSES_NOT_READ);
    expect(await refusal(READ_OK)).toContain('هیچ انباری در سامانه تعریف نشده است');
  });

  it('the stock form names what was not read: reserved goods, its warehouse and its people', async () => {
    refused.urls = ['/inventory/reserved-items', '/warehouses', '/personnel'];
    render(<MemoryRouter><DocumentsPage user={{ id: 1, username: 'storekeeper', role: 'staff' } as User} /></MemoryRouter>, { wrapper });
    expect(await screen.findByText('فهرست انبارها از سرور خوانده نشد')).toBeTruthy();
    expect(screen.queryByText(/هیچ انباری تعریف نشده/)).toBeNull();
    fireEvent.click(await screen.findByText('اقلام رزرو شده انبار (— کالا)'));
    expect(screen.getByText('کالاهای رزروشده از سرور خوانده نشد')).toBeTruthy();
    expect(screen.queryByText(/آزاد و قابل خروج/)).toBeNull();
    fireEvent.click(screen.getByText('خروج از انبار (حواله مصرف)'));
    expect(await screen.findByText(/فهرست پرسنل از سرور خوانده نشد/)).toBeTruthy();
    // a name typed meanwhile is not hidden behind an empty picker once the list comes
    fireEvent.change(screen.getByPlaceholderText('نام پرسنل گیرنده حواله...'), { target: { value: 'علی احمدی' } });
    refused.urls = [];
    refused.people = [{ id: 7, fullName: 'سارا رضایی' }];
    const notice = screen.getByText(/فهرست پرسنل از سرور خوانده نشد/).closest('[role=alert]') as HTMLElement;
    fireEvent.click(within(notice).getByText('تلاش دوباره'));
    fireEvent.click(await screen.findByText('انتخاب از فهرست پرسنل'));
    expect(screen.queryByPlaceholderText('نام پرسنل گیرنده حواله...')).toBeNull();
    refused.people = [];
  });

  it('reserved rows of an earlier answer say that the refresh failed', () => {
    const failedRefresh = { ...readFailed(), known: true };
    render(<GlobalReservationsPanel isOpen onClose={nothing} read={failedRefresh} reservations={[{ projectCode: 'P-1', projectTitle: 'پروژه', itemCode: 'RM-4', itemName: 'مهره', reservedQty: 5, unit: 'عدد' }]} />);
    expect(screen.getByText('مهره')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(REFRESH_FAILED_TITLE);
    cleanup();
    render(<ProjectReservedItemsCard project={{ id: 1, title: 'پروژه', project_code: 'P-1' } as unknown as StockDocProject} read={failedRefresh} docItems={[]} onAddAll={nothing} onAddSingle={nothing}
      reservedItems={[{ projectCode: 'P-1', itemCode: 'RM-4', itemName: 'مهره', reservedQty: 5, unit: 'عدد' } as unknown as GlobalReservation]} />);
    expect(screen.getByRole('alert').textContent).toContain(REFRESH_FAILED_TITLE);
  });

  it('the exit limit is a dash, and a quantity above the stock is refused without calling the stock a limit, while the reserved goods are not read', async () => {
    const bead = { id: 4, code: 'RM-4', name: 'مهره', unit: 'عدد', current_stock: 10 } as Item;
    const summary = { reservedForOtherProjects: 0, reservedElsewhere: 0, reservedForSelectedProject: 0, totalReservedQty: 0, locationStock: 10, maxAllowedForExit: 10, matchingReservations: [] };
    refused.items = [bead];
    const form = (selectedItemObj: Item | null) => ({ actionType: 'out', docType: 'out', docItems: [], currency: 'IRR', quantity: 12, unitPrice: '', selectedItem: selectedItemObj ? '4' : '', selectedItemObj,
      setQuantity: nothing, setUnitPrice: nothing, getItemReservationSummary: () => summary }) as unknown as StockDocumentForm;
    const picker = (chosen: Item | null, read: ReadState) => <StockItemPicker form={form(chosen)} reservedRead={read} onItemSelect={nothing} onUnitSelect={nothing} onAddItem={nothing} onCreateItem={nothing} />;
    const { rerender } = render(picker(null, readFailed()));
    fireEvent.click(screen.getByText('کد یا نام کالا را تایپ کنید...'));
    fireEvent.click(await screen.findByRole('option', { name: /مهره/ }));
    rerender(picker(bead, readFailed()));
    expect(screen.getByText(/حداکثر مجاز خروج: — /)).toBeTruthy();
    expect(screen.getAllByText(new RegExp(RESERVATIONS_NOT_READ))).toHaveLength(2);
    createStockDocumentItemActions(form(bead), [bead], false).handleAddItem();
    expect(toastError.mock.lastCall?.[0]).toContain(RESERVATIONS_NOT_READ);
    expect(toastError.mock.lastCall?.[0]).not.toContain('قابل خروج');
    // the same for a quantity changed in its row, and for the save
    toastError.mockReset();
    const listed = { ...form(null), docItems: [{ item: bead, quantity: 12, unitPrice: 0 }], buyerName: 'سارا' } as unknown as StockDocumentForm;
    createStockDocumentItemActions(listed, [bead], false).handleUpdateItemQty(0, 11);
    expect(toastError.mock.lastCall?.[0]).toContain(RESERVATIONS_NOT_READ);
    toastError.mockReset();
    const refData = { warehouses: [{ code: 'WH1' }], warehousesRead: READ_OK, reservedRead: readFailed() } as unknown as StockDocumentReferenceData;
    const { result } = renderHook(() => useStockDocumentSubmit(listed, refData, { id: 1 } as User), { wrapper });
    await act(async () => { await result.current.handleSubmit({ preventDefault: nothing } as unknown as FormEvent); });
    expect(toastError.mock.lastCall?.[0]).toContain(RESERVATIONS_NOT_READ);
    // read again: the limit is a number, and the chosen item no longer says otherwise
    rerender(picker(bead, READ_OK));
    expect(screen.getByText(/حداکثر مجاز خروج: ۱۰/)).toBeTruthy();
    expect(screen.queryByText(new RegExp(RESERVATIONS_NOT_READ))).toBeNull();
    refused.items = [];
  });

  it('a document read again after a change by a colleague ends an earlier failure of its window', async () => {
    const onReread = vi.fn();
    const { result } = renderHook(() => useDocumentDetailChange({ doc: { id: 1 }, onChanged: nothing, onReread, onSavingChange: nothing, onEditingChange: nothing, locked: false }, false, false));
    await act(async () => { await result.current.run(() => Promise.reject(new Error('offline')), 'x'); });
    expect(onReread).not.toHaveBeenCalled();
    await act(async () => { await result.current.run(() => Promise.reject(Object.assign(new Error('changed'), { code: 'OCC_CONFLICT' })), 'x'); });
    expect(onReread).toHaveBeenCalledTimes(1);
  });

  it('a row is not called free stock while the reserved goods are not read', () => {
    const row = { item: { id: 4, code: 'RM-4', name: 'مهره', unit: 'عدد', current_stock: 10 } as Item, quantity: 2, unitPrice: 0 };
    const table = (known: boolean) => render(<DocItemsTable docItems={[row]} actionType="out" currencyLabel="IRR" totalSum={0} reservationsKnown={known}
      getItemReservationSummary={() => ({ reservedForSelectedProject: 0, reservedForOtherProjects: 0 })} onUpdateItemQty={nothing} onUpdateItemPrice={nothing} onRemove={nothing} />);
    table(false);
    expect(screen.queryByText('موجودی عادی آزاد')).toBeNull();
    expect(screen.getByText(RESERVATIONS_NOT_READ)).toBeTruthy();
  });

  it('the open proformas are not left out without a word', () => {
    render(<OpenProformasPanel read={readFailed()} proformas={[]} total={0} page={1} onPageChange={nothing} editingDocId={null} onPrint={nothing} onEdit={nothing} onWorkflowStateChange={nothing} />, { wrapper });
    expect(screen.getByText(/پیش‌فاکتورهای باز از سرور خوانده نشد/)).toBeTruthy();
    cleanup();
    render(<OpenProformasPanel read={{ ...readFailed(), known: true }} proformas={[{ id: 5, ref_number: 'PF-5' }]} total={1} page={1} onPageChange={nothing} editingDocId={null} onPrint={nothing} onEdit={nothing} onWorkflowStateChange={nothing} />, { wrapper });
    expect(screen.getByRole('alert').textContent).toContain(REFRESH_FAILED_TITLE);
  });

  it('unread cheques make no Excel file', () => {
    cheques(readFailed());
    expect((screen.getByRole('button', { name: 'اکسل' }) as HTMLButtonElement).disabled).toBe(true);
    cleanup();
    cheques(READ_OK);
    expect((screen.getByRole('button', { name: 'اکسل' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
