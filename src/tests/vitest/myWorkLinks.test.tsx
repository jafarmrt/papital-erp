import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MyWorkshopTasks } from '../../lib/workshop/workshopContract';

// Full review fixes, package 8: a link of «کار امروز من» opens its list with the filters that made its number
const cheque = (id: number, status: string, dueDate: string) => ({
  id, type: 'received', chequeNumber: `CHQ-${id}`, bankName: 'bank', issueDate: '2026-09-01', dueDate, amount: 1000, currency: 'IRR', partyName: 'party', status,
});
const CHEQUES = [cheque(1, 'received', '2026-12-20'), cheque(2, 'passed', '2026-12-20'), cheque(3, 'in_collection', '2026-12-30'), cheque(4, 'in_safe', '2027-02-01')];
const asked: string[] = [];
let workshopTasks: MyWorkshopTasks;
const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('../../api', async (original) => ({ ...(await original<typeof import('../../api')>()), fetchJson }));
fetchJson.mockImplementation(async (url: string) => {
  asked.push(url);
  if (url === '/workshop/my-tasks') return workshopTasks;
  return url.startsWith('/accounting/cheques') ? CHEQUES : url.includes('requisitions') ? { data: [], total: 0 } : [];
});

vi.mock('../../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../../contexts/AuthContext')>()),
  useHasPermission: (key: string) => key === 'workshop.self',
}));

import AccountingPage from '../../pages/AccountingPage';
import ProcurementPage from '../../pages/ProcurementPage';
import WorkshopPage from '../../pages/WorkshopPage';
import { WORKSHOP_TO_REPORT_PATH } from '../../lib/workshop/workshopView';
import { chequeListAddress } from '../../lib/treasury/chequeList';
import { requisitionListAddress } from '../../lib/procurement/procurementLists';

const open = (address: string, route: string, page: ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[address]}><Routes><Route path={route} element={page} /></Routes></MemoryRouter>
  </QueryClientProvider>,
);
afterEach(() => { cleanup(); asked.length = 0; });

describe('the lists behind my work today', () => {
  it('the cheque list shows only the open cheques due by that day', async () => {
    open(chequeListAddress({ status: 'open', dueTo: '2026-12-30' }), '/accounting/:tab', <AccountingPage userPermissions={{ permissions: [], isAdmin: true }} />);
    const digits = (text: string | null) => (text ?? '').replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
    await waitFor(() => expect(digits(document.body.textContent)).toContain('CHQ-1'));
    const shown = [1, 2, 3, 4].filter(id => digits(document.body.textContent).includes(`CHQ-${id}`));
    expect(shown).toEqual([1, 3]);
    const status = screen.getAllByRole('combobox').find(el => [...(el as HTMLSelectElement).options ?? []].some(o => o.value === 'open')) as HTMLSelectElement;
    expect(status.value).toBe('open');
    fireEvent.change(status, { target: { value: 'all' } });
    expect(digits(document.body.textContent)).toContain('CHQ-2');
  });

  it('the procurement desk asks the server for the open requisitions', async () => {
    open(requisitionListAddress('open'), '/procurement', <ProcurementPage />);
    await waitFor(() => expect(asked.some(url => url.includes('requisitions?') && url.includes('status=open'))).toBe(true));
  });

  it('the workshop page lists the tasks still to report and links to all of them', async () => {
    const task = (rowId: string, quantity: number, status?: string) => ({
      projectId: 1, projectCode: 'P', projectTitle: 'project', stageId: 1, stageTitle: 'stage', productId: 'p', productName: 'product', rowId, taskId: 1,
      taskTitle: `task ${rowId}`, quantity, unit: 'u', deadline: null, daysLeft: null, report: status ? { id: 1, status, quantity: 1 } : null,
    });
    const data = { personnel: { id: 1, fullName: 'worker' }, approved: [], tasks: [task('a', 2), task('b', 2, 'submitted'), task('c', 0), task('d', 2, 'rejected')] } as unknown as MyWorkshopTasks;
    workshopTasks = data;
    open(WORKSHOP_TO_REPORT_PATH, '/workshop', <WorkshopPage />);
    expect((await screen.findAllByText(/^task /)).map(el => el.textContent)).toEqual(['task a', 'task d']);
    fireEvent.click(screen.getAllByRole('link').find(el => el.getAttribute('href') === '/workshop')!);
    expect(screen.getAllByText(/^task /)).toHaveLength(4);
  });
});
