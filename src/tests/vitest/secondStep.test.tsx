import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import type { ReactNode } from 'react';
import { ApiError, fetchJson } from '../../api';
import { matchingTotpStep, newTotpKey, totpCode, totpLink, totpStepAt } from '../../services/auth/totp';
import { SECOND_STEP_REQUIRED, SECOND_STEP_WRONG, SECOND_STEP_WRONG_MESSAGE, groupedKey, secondStepCode } from '../../lib/auth/secondStep';
import { SecondStepPanel } from '../../components/users/SecondStepPanel';
import { ManagedSecondStep } from '../../components/users/ManagedSecondStep';
import LoginPage from '../../pages/LoginPage';
import { serviceUidInstead } from '../../services/auth/serviceUser';

/** Full review, package 1: the codes of the second sign-in step, the sign-in page, the profile and the users page */
vi.mock('../../api', async () => {
  const actual = await vi.importActual<typeof import('../../api')>('../../api');
  return { ...actual, fetchJson: vi.fn() };
});
const signedIn = vi.hoisted(() => ({ id: 7, role: 'sales' }));
const REFUSED = 'خطا';
const WRONG_PASSWORD = 'رمز عبور اشتباه است';
vi.mock('../../components/ConfirmDialogHost', () => ({ confirmAction: vi.fn(async () => true) }));
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useAuth: () => ({ user: signedIn }) };
});
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { toast: t, default: t };
});
afterEach(() => { cleanup(); vi.mocked(fetchJson).mockReset(); vi.mocked(toast.error).mockReset(); signedIn.role = 'sales'; });

const wrap = (children: ReactNode) =>
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
const sentTo = (url: string) => vi.mocked(fetchJson).mock.calls.filter(([to, options]) => to === url && options?.method === 'POST').map(([, options]) => JSON.parse(String(options?.body)));

describe('the codes of the authenticator app', () => {
  // the SHA-1 vectors of RFC 6238, appendix B, cut to six digits
  const KEY = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  it('are those of RFC 6238', () => {
    for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']] as const) {
      expect(totpCode(KEY, totpStepAt(seconds * 1000))).toBe(code);
    }
  });

  it('are taken one step either side, and never a step that was used', () => {
    const now = 1_800_000_000_000;
    const step = totpStepAt(now);
    for (const offset of [-1, 0, 1]) expect(matchingTotpStep(KEY, totpCode(KEY, step + offset), now)).toBe(step + offset);
    for (const offset of [-2, 2]) expect(matchingTotpStep(KEY, totpCode(KEY, step + offset), now)).toBeNull();
    expect(matchingTotpStep(KEY, totpCode(KEY, step), now, step)).toBeNull();
    expect(matchingTotpStep(KEY, totpCode(KEY, step + 1), now, step)).toBe(step + 1);
    for (const typed of ['', '12', '1234567', 'abcdef']) expect(matchingTotpStep(KEY, typed, now)).toBeNull();
  });

  it('come from a key of 160 bits, and the link names the app and the account', () => {
    const key = newTotpKey();
    expect(key).toMatch(/^[A-Z2-7]{32}$/);
    expect(newTotpKey()).not.toBe(key);
    expect(groupedKey(key).split(' ')).toHaveLength(8);
    const link = new URL(totpLink(key, 'a b@c'));
    expect(decodeURIComponent(link.pathname)).toContain('Papital ERP:a b@c');
    expect(link.searchParams.get('secret')).toBe(key);
  });

  it('are read as typed: Persian digits and spaces, nothing else', () => {
    expect(secondStepCode('۱۲۳ ۴۵۶')).toBe('123456');
    expect(secondStepCode('123-456')).toBe('123456');
    for (const typed of ['12345', '1234567', '12345a', '', undefined, 123456]) expect(secondStepCode(typed)).toBe('');
  });
});

describe('the sign-in page', () => {
  async function openAndSend(answers: Array<() => unknown>) {
    const onLogin = vi.fn();
    vi.mocked(fetchJson).mockImplementation(async (url: string) => (url === '/login' ? answers.shift()?.() : { isSetup: true }));
    render(<LoginPage onLogin={onLogin} />);
    fireEvent.change(await screen.findByLabelText('نام کاربری'), { target: { value: 'mina' } });
    fireEvent.change(screen.getByLabelText('رمز عبور'), { target: { value: 'the-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'ورود به سامانه' }));
    return onLogin;
  }
  const refuse = (code: string, status = 401, message = REFUSED) => () => { throw new ApiError(message, code, status); };

  it('asks for the code only when the server does, keeps asking after a wrong one, and sends all three', async () => {
    const user = { id: 1, username: 'mina' };
    const onLogin = await openAndSend([refuse(SECOND_STEP_REQUIRED), refuse(SECOND_STEP_WRONG, 401, SECOND_STEP_WRONG_MESSAGE), () => ({ success: true, user, token: 't' })]);
    const code = await screen.findByLabelText('کد شش‌رقمی');
    expect(screen.queryByLabelText('رمز عبور')).toBeNull();
    fireEvent.change(code, { target: { value: '111111' } });
    fireEvent.click(screen.getByRole('button', { name: 'ورود به سامانه' }));
    expect(await screen.findByText(SECOND_STEP_WRONG_MESSAGE)).toBeTruthy();
    expect((screen.getByLabelText('کد شش‌رقمی') as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('کد شش‌رقمی'), { target: { value: '222222' } });
    fireEvent.click(screen.getByRole('button', { name: 'ورود به سامانه' }));
    await waitFor(() => expect(onLogin).toHaveBeenCalledWith(user, 't'));
    expect(sentTo('/login')).toEqual([{ username: 'mina', password: 'the-password' }, { username: 'mina', password: 'the-password', code: '111111' }, { username: 'mina', password: 'the-password', code: '222222' }]);
  });

  it('goes back to the password when a code meets a lock', async () => {
    await openAndSend([refuse(SECOND_STEP_REQUIRED), () => { throw new ApiError(REFUSED, 'LOGIN_LOCKED', 429, { locked: true, remainingMinutes: 2 }); }]);
    fireEvent.change(await screen.findByLabelText('کد شش‌رقمی'), { target: { value: '111111' } });
    fireEvent.click(screen.getByRole('button', { name: 'ورود به سامانه' }));
    expect(await screen.findByTestId('lockout-countdown')).toBeTruthy();
    expect(screen.queryByLabelText('کد شش‌رقمی')).toBeNull();
    expect(screen.getByLabelText('رمز عبور')).toBeTruthy();
  });

  it('goes back to the password on its button', async () => {
    await openAndSend([refuse(SECOND_STEP_REQUIRED), refuse('UNAUTHORIZED')]);
    fireEvent.click(await screen.findByRole('button', { name: 'بازگشت به نام کاربری و رمز' }));
    fireEvent.click(await screen.findByRole('button', { name: 'ورود به سامانه' }));
    expect(await screen.findByText('خطا')).toBeTruthy();
    expect(screen.getByLabelText('رمز عبور')).toBeTruthy();
    expect(sentTo('/login')[1]).toEqual({ username: 'mina', password: 'the-password' });
  });
});

describe('the server command', () => {
  it('runs as the owner of the log folder, never as root beside a service with its own user', () => {
    expect(serviceUidInstead(0, 998)).toBe(998);
    for (const [uid, folder] of [[0, 0], [0, null], [998, 998], [1000, 0], [undefined, 998]] as const) expect(serviceUidInstead(uid, folder)).toBeNull();
  });
});

describe('the profile and the users page', () => {
  it('turns the step on with the password and the first code, and off with both', async () => {
    let enabled = false;
    let answer = () => {};
    vi.mocked(fetchJson).mockImplementation(async (url: string) => {
      if (url === '/auth/second-step/start') await new Promise<void>(resolve => { answer = resolve; });
      if (url === '/auth/second-step/start') return { secretKey: 'ABCDEFGH', link: 'otpauth://totp/x?secret=ABCDEFGH' };
      if (url === '/auth/second-step/confirm') enabled = true;
      if (url === '/auth/second-step/turn-off') enabled = false;
      return { enabled, enabledAt: enabled ? '2026-12-22T10:00:00.000Z' : null };
    });
    const busy = vi.fn();
    render(wrap(<SecondStepPanel onBusyChange={busy} />));
    expect(await screen.findByText('ورود دومرحله‌ای خاموش است')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('رمز عبور:'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'ساخت کلید' }));
    // its window stays open until the answer is here
    await waitFor(() => expect(busy).toHaveBeenLastCalledWith(true));
    answer();
    expect((await screen.findByTestId('second-step-key')).textContent).toBe('ABCD EFGH');
    await waitFor(() => expect(busy).toHaveBeenLastCalledWith(false));
    expect(screen.getByText('باز کردن در برنامهٔ کدساز همین گوشی').getAttribute('href')).toContain('otpauth:');
    fireEvent.change(screen.getByLabelText('کد شش‌رقمی برنامهٔ کدساز:'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'روشن کردن' }));
    expect(await screen.findByText(/ورود دومرحله‌ای روشن است/)).toBeTruthy();
    expect(screen.queryByTestId('second-step-key')).toBeNull();
    fireEvent.change(screen.getByLabelText('رمز عبور:'), { target: { value: 'pw' } });
    fireEvent.change(screen.getByLabelText('کد شش‌رقمی برنامهٔ کدساز:'), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'خاموش کردن' }));
    expect(await screen.findByText('ورود دومرحله‌ای خاموش است')).toBeTruthy();
    expect([sentTo('/auth/second-step/start'), sentTo('/auth/second-step/confirm'), sentTo('/auth/second-step/turn-off')]).toEqual([[{ password: 'pw' }], [{ code: '123456' }], [{ password: 'pw', code: '654321' }]]);
  });

  it('tells a wrong password once, and tells an admin the way back when no other admin can help', async () => {
    const start = vi.fn<() => unknown>(() => { throw new ApiError(WRONG_PASSWORD, 'BAD_REQUEST', 400); });
    vi.mocked(fetchJson).mockImplementation(async (url: string) => (url === '/auth/second-step/start' ? start() : { enabled: false, enabledAt: null }));
    const { queryClient } = await import('../../lib/queryClient');
    signedIn.role = 'admin';
    render(<QueryClientProvider client={queryClient}><SecondStepPanel /></QueryClientProvider>);
    fireEvent.change(await screen.findByLabelText('رمز عبور:'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'ساخت کلید' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(WRONG_PASSWORD));
    expect(toast.error).toHaveBeenCalledTimes(1);
    start.mockImplementation(() => ({ secretKey: 'ABCDEFGH', link: 'otpauth://totp/x' }));
    fireEvent.click(screen.getByRole('button', { name: 'ساخت کلید' }));
    expect(await screen.findByText(/اگر مدیر دیگری نیست/)).toBeTruthy();
  });

  it('a manager turns another user\'s step off, never their own from there', async () => {
    let enabled = true;
    let answer = () => {};
    const busy = vi.fn();
    vi.mocked(fetchJson).mockImplementation(async (_url: string, options?: RequestInit) => {
      if (options?.method === 'POST') {
        await new Promise<void>(resolve => { answer = resolve; });
        enabled = false;
      }
      return { enabled, enabledAt: null };
    });
    render(wrap(<ManagedSecondStep userId={3} userName="مینا" onBusyChange={busy} />));
    fireEvent.click(await screen.findByRole('button', { name: /خاموش کردن/ }));
    await waitFor(() => expect(sentTo('/users/3/second-step/turn-off')).toHaveLength(1));
    // its window stays open until the answer is here
    await waitFor(() => expect(busy).toHaveBeenLastCalledWith(true));
    answer();
    expect(await screen.findByText('خاموش')).toBeTruthy();
    await waitFor(() => expect(busy).toHaveBeenLastCalledWith(false));
    cleanup();
    enabled = true;
    render(wrap(<ManagedSecondStep userId={7} userName="خودم" />));
    expect(await screen.findByText('روشن')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /خاموش کردن/ })).toBeNull();
  });
});
