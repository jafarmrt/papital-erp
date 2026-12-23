import type { FormEvent, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePersonnel } from '../../hooks/usePersonnel';
import { ConfirmDialogHost } from '../../components/ConfirmDialogHost';
import { PersonnelAccountCloseField } from '../../components/personnel/PersonnelAccountCloseField';
import {
  ACCOUNT_CLOSE_FUTURE_HINT, ACCOUNT_CLOSE_HINT, ACCOUNT_CLOSE_OWN_MESSAGE, ACCOUNT_SHARED_NOTE, ACCOUNT_STAYS_OPEN_NOTE, accountCloseOffer,
  closesAccount, linkedAccountOffer, type AccountViewer,
} from '../../lib/personnel/personnelAccountClose';
import { openDialogEscapeCount } from '../../lib/a11y/dialogEscapeStack';
import { employmentIsOver } from '../../lib/personnel/employmentEnd';
import type { Personnel } from '../../types';

// full review, package 1: ending a person's employment asks whether the linked sign-in account closes too
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args), isAbortError: () => false }));
const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('react-hot-toast', () => ({ toast: toastFn, default: toastFn }));

const ENDED = 'قطع همکاری';
const TODAY = '2026-12-22';
const account = { userId: 7, username: 'maryam', accountState: 'open' as const };
const working = { employmentStatus: 'فعال', ...account };
const left = { employmentStatus: ENDED, ...account };
type Stored = Parameters<typeof accountCloseOffer>[1];
const ask = ({ form = { employmentStatus: ENDED, endDate: '' }, stored = working, ...viewer }: { form?: object; stored?: Stored } & Partial<AccountViewer> = {}) =>
  accountCloseOffer(form, stored, { mayClose: true, ownUserId: 1, ...viewer }, TODAY);

describe('the question about the account of a person who leaves', () => {
  it('says when the employment is over', () => {
    expect(employmentIsOver({ employmentStatus: ENDED, endDate: '' }, TODAY)).toBe(true);
    expect(employmentIsOver({ employmentStatus: ENDED, endDate: TODAY }, TODAY)).toBe(true);
    expect(employmentIsOver({ employmentStatus: ENDED, endDate: '۱۴۰۵/۱۰/۰۱' }, TODAY)).toBe(true);
    expect(employmentIsOver({ employmentStatus: ENDED, endDate: '2026-12-23' }, TODAY)).toBe(false);
    expect(employmentIsOver({ employmentStatus: 'مرخصی', endDate: '2026-01-01' }, TODAY)).toBe(false);
  });

  it('offers the close by default at the end of employment, and unticked for a future end or a person who had left before', () => {
    expect(ask()).toMatchObject({ kind: 'ask', closeByDefault: true, hint: ACCOUNT_CLOSE_HINT });
    expect(ask({ form: { employmentStatus: ENDED, endDate: '2027-02-01' } })).toMatchObject({ kind: 'ask', closeByDefault: false, hint: ACCOUNT_CLOSE_FUTURE_HINT });
    expect(ask({ stored: left })).toMatchObject({ kind: 'ask', closeByDefault: false });
  });

  it('asks nothing for a working person, a new person, or one without a live account', () => {
    expect(ask({ form: { employmentStatus: 'مرخصی' } }).kind).toBe('none');
    expect(ask({ stored: null }).kind).toBe('none');
    expect(ask({ stored: { employmentStatus: 'فعال', userId: null, accountState: null } }).kind).toBe('none');
    expect(ask({ stored: { ...working, accountState: 'closed' } }).kind).toBe('none');
  });

  it('only informs a user who may not close accounts, or one looking at the own account', () => {
    expect(ask({ mayClose: false })).toEqual({ kind: 'note', text: ACCOUNT_STAYS_OPEN_NOTE });
    expect(ask({ ownUserId: 7 })).toEqual({ kind: 'note', text: ACCOUNT_CLOSE_OWN_MESSAGE });
    expect(closesAccount(ask({ mayClose: false }), true)).toBe(false);
  });

  it('follows the user\'s own tick over the default', () => {
    expect(closesAccount(ask(), null)).toBe(true);
    expect(closesAccount(ask(), false)).toBe(false);
    expect(closesAccount(ask({ stored: left }), true)).toBe(true);
  });

  it('leaves an account alone that another live file has too', () => {
    expect(ask({ stored: { ...working, accountState: 'shared' } })).toEqual({ kind: 'note', text: ACCOUNT_SHARED_NOTE });
    expect(linkedAccountOffer({ ...account, accountState: 'shared' }, { mayClose: true })).toEqual({ kind: 'note', text: ACCOUNT_SHARED_NOTE });
  });
});

describe('the field in the personnel form', () => {
  afterEach(cleanup);
  it('shows the tick with its explanation, and only a line where closing is not offered', () => {
    const onChange = vi.fn();
    const view = render(<PersonnelAccountCloseField offer={ask()} checked onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: /maryam/ });
    expect((box as HTMLInputElement).checked).toBe(true);
    expect(document.getElementById(box.getAttribute('aria-describedby') ?? '')?.textContent).toBe(ACCOUNT_CLOSE_HINT);
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(false);
    view.rerender(<PersonnelAccountCloseField offer={ask({ mayClose: false })} checked={false} onChange={onChange} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(view.container.textContent).toContain('مدیریت کاربران');
    view.rerender(<PersonnelAccountCloseField offer={{ kind: 'none' }} checked={false} onChange={onChange} />);
    expect(view.container.textContent).toBe('');
  });
});

describe('saving and deleting with the answer', () => {
  const person = { id: 5, version: 3, firstName: 'مریم', lastName: 'آزمون', fullName: 'مریم آزمون', employmentStatus: 'فعال', ...account } as unknown as Personnel;
  const writes = () => fetchJson.mock.calls.filter(c => (c[1] as { method?: string } | undefined)?.method).map(c => [String(c[0]), (c[1] as { method: string }).method, (c[1] as { body?: string }).body]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
  );
  const open = async (options: Parameters<typeof usePersonnel>[0] = { mayCloseAccounts: true, ownUserId: 1 }) => {
    const { result } = renderHook(() => usePersonnel(options), { wrapper });
    await waitFor(() => expect(result.current.usersReady).toBe(true));
    act(() => result.current.handleOpenEditModal(person));
    await waitFor(() => expect(result.current.editingId).toBe(5));
    return result;
  };
  const save = (result: Awaited<ReturnType<typeof open>>) => act(async () => { await result.current.handleSave({ preventDefault: () => undefined } as FormEvent); });

  let stored = person;

  beforeEach(() => {
    stored = person;
    fetchJson.mockImplementation((url: string, init?: { method?: string }) => {
      if (init?.method) return Promise.resolve({ status: 'ok', closedAccount: String(url).includes('closeUserAccount') || init.method === 'PUT' ? 'maryam' : null });
      if (url === '/users') return Promise.resolve([]);
      if (url === '/personnel/5') return Promise.resolve(stored);
      return Promise.resolve(url === '/personnel' ? [person] : { data: [person], total: 1, page: 1, limit: 15 });
    });
  });
  afterEach(() => { cleanup(); fetchJson.mockReset(); toastFn.success.mockReset(); });

  it('sends the close with the end of employment unless the user unticks it', async () => {
    const result = await open();
    expect(result.current.accountOffer.kind).toBe('none');
    act(() => result.current.setFormData(prev => ({ ...prev, employmentStatus: ENDED })));
    expect(result.current.closeAccount).toBe(true);
    await save(result);
    expect(JSON.parse(String(writes()[0]?.[2]))).toMatchObject({ employmentStatus: ENDED, closeUserAccount: true });
    expect(String(toastFn.success.mock.calls[0]?.[0])).toContain('«maryam»');

    const kept = await open();
    act(() => kept.current.setFormData(prev => ({ ...prev, employmentStatus: ENDED })));
    act(() => kept.current.setCloseAccount(false));
    await save(kept);
    expect(JSON.parse(String(writes()[1]?.[2]))).not.toHaveProperty('closeUserAccount');
  });

  it('never sends the close for another status or for a user who may not close accounts', async () => {
    const result = await open();
    act(() => result.current.setCloseAccount(true));
    await save(result);
    const hr = await open({ mayCloseAccounts: false, ownUserId: 1 });
    act(() => hr.current.setFormData(prev => ({ ...prev, employmentStatus: ENDED })));
    await save(hr);
    for (const [, , body] of writes()) expect(JSON.parse(String(body))).not.toHaveProperty('closeUserAccount');
    expect(writes()).toHaveLength(2);
  });

  describe('the delete window', () => {
    const remove = async (result: Awaited<ReturnType<typeof open>>, answer: () => void) => {
      let done: Promise<void> | undefined;
      act(() => { done = result.current.handleDelete(person); });
      await screen.findByRole('dialog');
      // the window is on the page a moment before it listens to Esc; a key pressed in between is lost and `done` never ends
      await waitFor(() => expect(openDialogEscapeCount()).toBe(1));
      answer();
      await act(async () => { await done; });
    };
    const deletes = () => writes().filter(w => w[1] === 'DELETE').map(w => w[0]);
    const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'بله، مطمئنم' }));

    it('has the account in the same window, ticked, and sends the id of the account that was asked', async () => {
      render(<ConfirmDialogHost />);
      const result = await open();
      await remove(result, () => {
        expect((screen.getByRole('checkbox', { name: /maryam/ }) as HTMLInputElement).checked).toBe(true);
        confirm();
      });
      expect(deletes()).toEqual(['/personnel/5?closeUserAccount=7']);
    });

    it('deletes the file alone when the tick is taken off, and nothing at all on Esc', async () => {
      render(<ConfirmDialogHost />);
      const result = await open();
      await remove(result, () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });
      expect(deletes()).toEqual([]);
      await remove(result, () => { fireEvent.click(screen.getByRole('checkbox')); confirm(); });
      expect(deletes()).toEqual(['/personnel/5']);
    });

    it('asks about the account as it is now, not as the list had it', async () => {
      render(<ConfirmDialogHost />);
      const result = await open();
      stored = { ...person, userId: 9, username: 'sara' };
      await remove(result, () => { expect(screen.getByRole('checkbox', { name: /sara/ })).toBeTruthy(); confirm(); });
      stored = { ...person, accountState: 'closed' };
      await remove(result, () => { expect(screen.queryByRole('checkbox')).toBeNull(); confirm(); });
      expect(deletes()).toEqual(['/personnel/5?closeUserAccount=9', '/personnel/5']);
    });

    it('opens one window for the last press, and none after the page is left', async () => {
      const other = { ...person, id: 6, fullName: 'سارا آزمون', userId: null, username: undefined, accountState: null } as unknown as Personnel;
      const waiting: Array<{ url: string; answer: () => void }> = [];
      const usual = fetchJson.getMockImplementation() as (url: string, init?: { method?: string }) => Promise<unknown>;
      fetchJson.mockImplementation((url: string, init?: { method?: string }) => {
        if (init?.method || !/^\/personnel\/\d+$/.test(url)) return usual(url, init);
        return new Promise(resolve => { waiting.push({ url, answer: () => resolve(url === '/personnel/6' ? other : person) }); });
      });
      render(<ConfirmDialogHost />);
      const { result, unmount } = renderHook(() => usePersonnel({ mayCloseAccounts: true, ownUserId: 1 }), { wrapper });
      const presses: Array<Promise<void>> = [];
      act(() => { presses.push(result.current.handleDelete(person), result.current.handleDelete(other)); });
      expect(waiting.map(w => w.url)).toEqual(['/personnel/5', '/personnel/6']);
      await act(async () => { waiting[1]?.answer(); });
      await screen.findByRole('dialog');
      await act(async () => { waiting[0]?.answer(); });
      expect(screen.getByRole('dialog').textContent).toContain('سارا آزمون');
      confirm();
      await act(async () => { await Promise.all(presses); });
      expect(deletes()).toEqual(['/personnel/6']);

      let left: Promise<void> | undefined;
      act(() => { left = result.current.handleDelete(person); });
      unmount();
      await act(async () => { waiting[2]?.answer(); await left; });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('only says who may close the account to a user without the permission', async () => {
      render(<ConfirmDialogHost />);
      const result = await open({ mayCloseAccounts: false, ownUserId: 1 });
      await remove(result, () => {
        expect(screen.queryByRole('checkbox')).toBeNull();
        expect(screen.getByRole('dialog').textContent).toContain(ACCOUNT_STAYS_OPEN_NOTE);
        confirm();
      });
      expect(deletes()).toEqual(['/personnel/5']);
    });
  });
});
