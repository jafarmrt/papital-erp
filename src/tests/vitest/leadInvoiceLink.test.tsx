import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CRMLead } from '../../types';

/** Request 24: «وصل کردن فاکتور» in the sales file window: who sees it, what it lists and what it sends. */
const fetchJson = vi.fn();
const permissions = vi.hoisted(() => ({ link: true }));
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: () => permissions.link, useAuth: () => ({ user: null }) }));

import { LinkInvoiceButton } from '../../components/crm/LinkInvoiceDialog';

const lead = { id: 31, title: 'سفارش میز', customerId: 5, customerName: 'شرکت الف', stage: 'proposal', status: 'active', hasProforma: 0, version: 4 } as unknown as CRMLead;
const euro = { id: 8, refNumber: '1405-12', date: '2026-06-11', currency: 'EUR', payableAmount: 250 };
const rial = { id: 7, refNumber: '1405-11', date: '2026-06-10', currency: 'IRR', payableAmount: 1_500_000 };
const pageOf = (data: unknown[]) => ({ data, total: data.length, page: 1, limit: 10, totalPages: 1 });

function open(row: CRMLead = lead, list: () => Promise<unknown> = () => Promise.resolve(pageOf([euro, rial]))) {
  const sent: unknown[] = [];
  fetchJson.mockImplementation((url: string, init?: { body?: string }) => {
    if (url.endsWith('/link-invoice')) {
      sent.push([url, JSON.parse(init?.body ?? '{}')]);
      return Promise.resolve({ success: true, refNumber: rial.refNumber });
    }
    return url.includes('/linkable-invoices') ? list() : Promise.resolve({});
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <LinkInvoiceButton lead={row} />
    </QueryClientProvider>,
  );
  return sent;
}
const button = () => screen.queryByRole('button', { name: /وصل کردن فاکتور/ });

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
  permissions.link = true;
});

describe('linking a recorded invoice to a sales file', () => {
  it('is offered only on an open file without a proforma, to who may link', () => {
    open();
    expect(button()).toBeTruthy();
    for (const closed of [{ hasProforma: 1 }, { stage: 'won', status: 'won' }, { stage: 'lost', status: 'lost' }, { status: 'archived' }]) {
      cleanup();
      open({ ...lead, ...closed } as CRMLead);
      expect(button()).toBeNull();
    }
    cleanup();
    permissions.link = false;
    open();
    expect(button()).toBeNull();
  });

  it('lists number, date and amount, and sends the chosen invoice with the version of the file', async () => {
    const sent = open();
    fireEvent.click(button()!);
    const dialog = await screen.findByRole('dialog', { name: 'وصل کردن فاکتور به پرونده' });
    const choice = await screen.findByLabelText(/فاکتور ۱۴۰۵-۱۱/);
    for (const said of ['۱۴۰۵/۰۳/۲۰', '۱۴۰۵/۰۳/۲۱', '۲۵۰', 'یورو']) expect(dialog.textContent).toContain(said);
    const confirm = screen.getByRole('button', { name: 'وصل کردن' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(choice);
    fireEvent.click(await screen.findByRole('button', { name: 'وصل کردن فاکتور ۱۴۰۵-۱۱' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent).toEqual([['/crm/leads/31/link-invoice', { documentId: 7, version: 4 }]]);
  });

  it('says why nothing is listed: no customer, no invoice, or a list that was not read', async () => {
    open({ ...lead, customerId: null } as unknown as CRMLead);
    fireEvent.click(button()!);
    expect(await screen.findByText(/این پرونده هنوز مشتری ندارد/)).toBeTruthy();
    expect(fetchJson).not.toHaveBeenCalled();
    cleanup();
    open(lead, () => Promise.resolve(pageOf([])));
    fireEvent.click(button()!);
    expect(await screen.findByText(/اگر او دو بار ثبت شده/)).toBeTruthy();
    cleanup();
    open(lead, () => Promise.reject(new Error('قطع شد')));
    fireEvent.click(button()!);
    expect(await screen.findByText('فاکتورهای این مشتری خوانده نشد')).toBeTruthy();
    expect(screen.queryByText(/اگر او دو بار ثبت شده/)).toBeNull();
  });
});
