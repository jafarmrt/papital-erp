import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { BrowserRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from './helpers/queryWrapper';

/** Full review fixes, package 8: a notice of the bell opens the documents list searched by its number, also from the list itself */
vi.mock('../../pages/InvoicesListPage', async () => {
  const { useInvoiceListQuery } = await vi.importActual<typeof import('../../hooks/invoices/useInvoiceListQuery')>('../../hooks/invoices/useInvoiceListQuery');
  return {
    default: function ListProbe() {
      const { search, setSearch } = useInvoiceListQuery();
      return <input aria-label="list search" value={search} onChange={e => setSearch(e.target.value)} />;
    },
  };
});
vi.mock('../../components/auth/ProtectedRoute', () => ({ ProtectedRoute: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('../../api', () => ({ fetchJson: () => Promise.resolve({ data: [], total: 0, page: 1, totalPages: 1 }) }));

import { AppRoutes } from '../../components/AppRoutes';
import { SearchProvider, SearchRouteReset } from '../../SearchContext';

let go: (path: string) => void = () => {};
function Navigator() {
  const navigate = useNavigate();
  go = path => { act(() => { void navigate(path); }); };
  return null;
}
const box = () => screen.getByLabelText<HTMLInputElement>('list search');

beforeEach(() => window.history.replaceState({}, '', '/invoices?search=1001'));
afterEach(() => { cleanup(); window.history.replaceState({}, '', '/'); });

describe('documents list opened from an address', () => {
  it('follows each link: another number, the same number again, and the menu link without one', async () => {
    renderWithQuery(
      <BrowserRouter>
        <SearchProvider>
          <SearchRouteReset />
          <Navigator />
          <AppRoutes user={{ id: 1, username: 'u', role: 'admin' } as never} userPermissions={{ permissions: [], isAdmin: true }} permissionsLoaded />
        </SearchProvider>
      </BrowserRouter>,
    );
    await waitFor(() => expect(box().value).toBe('1001'));
    go('/invoices?search=2002');
    await waitFor(() => expect(box().value).toBe('2002'));
    fireEvent.change(box(), { target: { value: 'other' } });
    expect(box().value).toBe('other');
    go('/invoices?search=2002');
    await waitFor(() => expect(box().value).toBe('2002'));
    go('/invoices');
    await waitFor(() => expect(box().value).toBe(''));
  });
});
