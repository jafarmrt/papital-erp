import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

/**
 * Full review fixes, package 8, piece 1: before the proforma form opens, a sales file that differs from its party is shown
 * beside it and the seller says whose account the proforma goes to.
 */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: () => true, useHasAnyPermission: () => true, useAuth: () => ({ user: null }) }));

import toast from 'react-hot-toast';
import CRMPage from '../../pages/CRMPage';

const lead = { id: 31, title: 'سفارش میز', customerName: 'شرکت الف', company: '', phone: '09350000000', stage: 'lead', status: 'active', customerId: 5, estimatedValue: 0, currency: 'IRR', probability: 50, assignedTo: '' };
const linked = { id: 5, name: 'محمد رضایی', phone: '09121111111', contacts: [], notes: '' };
const fresh = { id: 9, name: 'شرکت الف', phone: '09350000000', contacts: [], notes: '' };

function Proforma() {
  const { state } = useLocation() as { state: { customerId?: number } };
  return <p>proforma for {state?.customerId}</p>;
}

function open(row = lead, customerCreated = false) {
  const converted: unknown[] = [];
  fetchJson.mockImplementation((url: string, init?: { body?: string }) => {
    if (url.endsWith('/convert-to-customer')) {
      const body = JSON.parse(init?.body ?? '{}') as { partyDecision?: { choice: string } };
      converted.push(body.partyDecision ?? null);
      return Promise.resolve({ lead: row, customerCreated, customer: body.partyDecision?.choice === 'separate' ? fresh : linked });
    }
    if (url.startsWith('/crm/leads')) return Promise.resolve([row]);
    if (url.startsWith('/crm/stats')) return Promise.resolve({});
    return Promise.resolve([]);
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/crm']}>
        <Routes>
          <Route path="/crm" element={<CRMPage user={{ id: 1, username: 'sales' }} />} />
          <Route path="/invoices/create" element={<Proforma />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return converted;
}

const clickProforma = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /جدول پرونده‌های فروش/ }));
  fireEvent.click((await screen.findAllByTitle('تبدیل به مشتری و صدور پیش‌فاکتور'))[0]);
};

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
});

describe('the party of a proforma from a sales file', () => {
  it('shows both names and phones, and goes on with the linked party', async () => {
    const converted = open();
    await clickProforma();
    const dialog = await screen.findByRole('dialog', { name: 'پیش‌فاکتور به حساب چه کسی برود؟' });
    for (const said of ['شرکت الف', 'محمد رضایی', '۰۹۳۵۰۰۰۰۰۰۰', '۰۹۱۲۱۱۱۱۱۱۱']) expect(dialog.textContent).toContain(said);
    fireEvent.click(screen.getByLabelText(/همین «محمد رضایی» است/));
    fireEvent.click(screen.getByRole('button', { name: 'ادامه' }));
    expect(await screen.findByText('proforma for 5')).toBeTruthy();
    expect(converted).toEqual([null]);
  });

  it('a new customer gets a party of its own before the form opens', async () => {
    const converted = open();
    await clickProforma();
    fireEvent.click(await screen.findByLabelText(/مشتری تازه است/));
    fireEvent.click(screen.getByRole('button', { name: 'ادامه' }));
    expect(await screen.findByText('proforma for 9')).toBeTruthy();
    expect(converted).toEqual([null, { choice: 'separate', seenPartyIds: [5] }]);
  });

  it('stopping there opens no form; a file that agrees with its party is not asked', async () => {
    open();
    await clickProforma();
    fireEvent.click(await screen.findByRole('button', { name: 'انصراف' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText(/proforma for/)).toBeNull();
    cleanup();
    open({ ...lead, customerName: 'محمد رضایی', phone: '09121111111' });
    await clickProforma();
    expect(await screen.findByText('proforma for 5')).toBeTruthy();
  });

  it.each([[true, 1], [false, 0]])('says that a customer was added only when one was (%s)', async (created, said) => {
    const success = vi.spyOn(toast, 'success').mockReturnValue('');
    open({ ...lead, customerName: 'محمد رضایی', phone: '09121111111' }, created);
    await clickProforma();
    expect(await screen.findByText('proforma for 5')).toBeTruthy();
    expect(success).toHaveBeenCalledTimes(said);
    success.mockRestore();
  });
});
