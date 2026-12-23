import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const { perms } = vi.hoisted(() => ({ perms: { keys: [] as string[] } }));
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: (key: string) => perms.keys.includes(key) }));

import { fetchJson } from '../../api';
import { LockedPeriodDialogHost } from '../../components/LockedPeriodDialogHost';
import { LOCKED_PERIOD_HEADER, LOCKED_PERIOD_PERMISSION, decodeLockedPeriodReason, encodeLockedPeriodReason } from '../../lib/accounting/accountingLock';
import { resetSubmissionKeys } from '../../lib/submissionKey';

const LOCKED = { error: 'حساب‌ها تا ۱۴۰۵/۰۲/۳۱ قفل است', code: 'ACCOUNTS_LOCKED', details: { lockDate: '2026-05-21' } };
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const server = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const writes = () => server.mock.calls.filter(([url]) => String(url).endsWith('/accounting/vouchers')).map(([, init]) => init);
const headerOf = (init: RequestInit, name: string) => (init.headers as Record<string, string>)[name];
const save = () => fetchJson('/accounting/vouchers', { method: 'POST', body: JSON.stringify({ date: '2026-05-10' }) });

beforeEach(() => {
  resetSubmissionKeys();
  perms.keys = [LOCKED_PERIOD_PERMISSION];
  server.mockReset();
  server.mockImplementation(async (url, init) => {
    if (!String(url).endsWith('/accounting/vouchers')) return answer(200, { csrfToken: 'x' });
    return headerOf(init, LOCKED_PERIOD_HEADER) ? answer(201, { id: 7 }) : answer(409, LOCKED);
  });
  vi.stubGlobal('fetch', server);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('a write on a locked day', () => {
  it('asks a user who may write there for a reason and sends the same request again with it', async () => {
    render(<LockedPeriodDialogHost />);
    const saved = save();
    await screen.findByText('این روز قفل است');
    expect(screen.queryByText(/از این فهرست/)).toBeNull();
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'ثبت با این دلیل' });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('دلیل ثبت در روز قفل‌شده'), { target: { value: ' قبض دیر رسید ' } });
    await act(async () => { fireEvent.click(confirm); });
    await expect(saved).resolves.toEqual({ id: 7 });
    const [first, second] = writes();
    expect(writes()).toHaveLength(2);
    expect(second.body).toBe(first.body);
    expect(decodeLockedPeriodReason(headerOf(second, LOCKED_PERIOD_HEADER))).toBe('قبض دیر رسید');
    expect(screen.queryByText('این روز قفل است')).toBeNull();
  });

  it('shows the message of the server when the user gives none', async () => {
    render(<LockedPeriodDialogHost />);
    const saved = save();
    const refused = expect(saved).rejects.toMatchObject({ code: 'ACCOUNTS_LOCKED', message: LOCKED.error });
    await screen.findByText('این روز قفل است');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'انصراف' })); });
    await refused;
    expect(writes()).toHaveLength(1);
  });

  it('names the voucher of a list that needs the reason', async () => {
    render(<LockedPeriodDialogHost />);
    server.mockImplementation(async (url, init) => (headerOf(init, LOCKED_PERIOD_HEADER)
      ? answer(200, { approvedCount: 2 }) : answer(409, { ...LOCKED, details: { ...LOCKED.details, voucherNumber: 15 } })));
    const approved = fetchJson('/accounting/vouchers', { method: 'POST', body: JSON.stringify({ ids: [1, 2] }) });
    expect((await screen.findByText(/از این فهرست، سند شماره/)).textContent).toContain('«۱۵»');
    fireEvent.change(screen.getByLabelText('دلیل ثبت در روز قفل‌شده'), { target: { value: 'قبض دیر رسید' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ثبت با این دلیل' })); });
    await expect(approved).resolves.toEqual({ approvedCount: 2 });
  });

  it('never asks a user without the permission', async () => {
    perms.keys = ['accounting.vouchers'];
    render(<LockedPeriodDialogHost />);
    await expect(save()).rejects.toMatchObject({ code: 'ACCOUNTS_LOCKED' });
    expect(screen.queryByText('این روز قفل است')).toBeNull();
  });

  it('a second refused write while the window is open keeps its own message', async () => {
    render(<LockedPeriodDialogHost />);
    const first = save();
    await screen.findByText('این روز قفل است');
    await expect(fetchJson('/accounting/vouchers', { method: 'POST', body: JSON.stringify({ date: '2026-05-11' }) })).rejects.toMatchObject({ code: 'ACCOUNTS_LOCKED' });
    fireEvent.change(screen.getByLabelText('دلیل ثبت در روز قفل‌شده'), { target: { value: 'دلیل' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'ثبت با این دلیل' })); });
    await expect(first).resolves.toEqual({ id: 7 });
  });
});

describe('the reason in the header', () => {
  it('a Persian reason passes through a header of Latin letters, and what cannot be read is no reason', () => {
    const coded = encodeLockedPeriodReason('  قبض آب ۵٪ + مالیات\nخط دوم ');
    expect(coded).toMatch(/^[\x20-\x7e]+$/);
    expect(decodeLockedPeriodReason(coded)).toBe('قبض آب ۵٪ + مالیات\nخط دوم');
    for (const bad of [undefined, '', '%20%20', '%E0%A4%A', ['a', 'b']]) expect(decodeLockedPeriodReason(bad)).toBeUndefined();
  });
});
