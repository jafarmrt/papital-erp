/**
 * v9.0.217 (TD-532, B02-17, owner decision t5 A): one shared minimum password length (8) for every form and route. The
 * profile form accepted 4 characters, the user form and the restore form 6 (server 6), the setup page 6 (server 8): a
 * 7-character password went through the user form and setup, and the profile form sent 5 characters to a server that
 * wanted 8. Since the full review the same forms also refuse a common password and one that holds the username.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UserFormModal } from '../../components/users/UserFormModal';
import UserProfileModal from '../../components/UserProfileModal';
import SetupPage from '../../pages/SetupPage';
import { AuthProvider, useAuth } from '../../contexts/AuthContext';
import { setCsrfToken } from '../../api';
import {
  MIN_PASSWORD_LENGTH, PASSWORD_COMMON_MESSAGE, PASSWORD_HOLDS_USERNAME_MESSAGE, PASSWORD_NOTICE_ID, PASSWORD_SHOULD_CHANGE_NOTICE, PASSWORD_TOO_SHORT_MESSAGE,
  newPasswordError, passwordLengthError,
} from '../../lib/auth/passwordPolicy';
import LoginPage from '../../pages/LoginPage';
import type { Role, User } from '../../types';
import { QueryWrapper } from './helpers/queryWrapper';

const toastError = vi.fn();
const toastNotice = vi.fn();
const toastDismiss = vi.fn();
vi.mock('react-hot-toast', () => {
  const toast = Object.assign((msg: string, options?: { id?: string }) => toastNotice(msg, options?.id), { error: (msg: string) => toastError(msg), success: vi.fn(), loading: vi.fn(), dismiss: (id?: string) => toastDismiss(id) });
  return { default: toast, toast, Toaster: () => null };
});

const SEVEN = 'abc1234';

function stubFetch(answers: Record<string, unknown> = {}) {
  const calls: Array<{ url: string; method: string }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: (init?.method || 'GET').toUpperCase() });
    return new Response(JSON.stringify(answers[String(input)] ?? { success: true, id: 9 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  return calls;
}

const writes = (calls: Array<{ method: string }>) => calls.filter(c => c.method !== 'GET');
const flush = () => new Promise(r => setTimeout(r, 20));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); toastError.mockReset(); toastNotice.mockReset(); toastDismiss.mockReset(); });

describe('password minimum length (TD-532)', () => {
  it('is one constant of eight characters with one Persian message', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(PASSWORD_TOO_SHORT_MESSAGE).toBe('رمز عبور باید دست‌کم ۸ نویسه داشته باشد.');
    expect(passwordLengthError(SEVEN)).toBe(PASSWORD_TOO_SHORT_MESSAGE);
    expect(passwordLengthError('gol7-b9x')).toBeNull();
  });

  it.each([
    [SEVEN, PASSWORD_TOO_SHORT_MESSAGE], ['12345678', PASSWORD_COMMON_MESSAGE], ['x9-ALI-77k', PASSWORD_HOLDS_USERNAME_MESSAGE],
  ])('the user form does not send «%s»', async (password, message) => {
    setCsrfToken('test-csrf');
    const calls = stubFetch();
    const roles = [{ id: 3, code: 'accountant', name: 'حسابدار', permissions: [], isSystem: 0 }] as unknown as Role[];
    render(<UserFormModal isOpen onClose={() => {}} editingUser={null} rolesList={roles} onSuccess={() => {}} />, { wrapper: QueryWrapper });
    const inputs = Array.from(document.querySelectorAll('input')) as HTMLInputElement[];
    fireEvent.change(inputs[0], { target: { value: 'علی رضایی' } });
    fireEvent.change(inputs[1], { target: { value: 'ali' } });
    fireEvent.change(document.querySelector('input[type="password"]') as HTMLInputElement, { target: { value: password } });
    const select = document.querySelector('select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'accountant' } });
    fireEvent.submit(select.closest('form')!);
    await flush();
    expect(writes(calls)).toEqual([]);
    expect(toastError).toHaveBeenCalledWith(message);
  });

  it.each([['Password1', PASSWORD_COMMON_MESSAGE], ['x9-ALI-77k', PASSWORD_HOLDS_USERNAME_MESSAGE]])('the edit form does not send «%s», and sends an edit with no password', async (password, message) => {
    setCsrfToken('test-csrf');
    const calls = stubFetch();
    const roles = [{ id: 3, code: 'accountant', name: 'حسابدار', permissions: [], isSystem: 0 }] as unknown as Role[];
    const user = { id: 5, username: 'ali', full_name: 'علی رضایی', role: 'accountant' } as unknown as User;
    render(<UserFormModal isOpen onClose={() => {}} editingUser={user} rolesList={roles} onSuccess={() => {}} />, { wrapper: QueryWrapper });
    const field = document.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(field, { target: { value: password } });
    fireEvent.submit(field.closest('form')!);
    await flush();
    expect(writes(calls)).toEqual([]);
    expect(toastError).toHaveBeenCalledWith(message);
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.submit(field.closest('form')!);
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
  });

  it.each([
    ['abc12', PASSWORD_TOO_SHORT_MESSAGE], ['Password1', PASSWORD_COMMON_MESSAGE], ['x9-ALI-77k', PASSWORD_HOLDS_USERNAME_MESSAGE],
  ])('the profile form does not send «%s»', async (password, message) => {
    setCsrfToken('test-csrf');
    const calls = stubFetch();
    const user = { id: 5, username: 'ali', full_name: 'علی', role: 'accountant' } as unknown as User;
    render(<UserProfileModal user={user} isOpen onClose={() => {}} onUserUpdate={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /تغییر رمز عبور|امنیت|رمز/ }));
    const [current, next, confirm] = Array.from(document.querySelectorAll('input[type="password"]')) as HTMLInputElement[];
    fireEvent.change(current, { target: { value: 'Old-pass-1' } });
    fireEvent.change(next, { target: { value: password } });
    fireEvent.change(confirm, { target: { value: password } });
    fireEvent.submit(next.closest('form')!);
    await flush();
    expect(writes(calls)).toEqual([]);
    expect(toastError).toHaveBeenCalledWith(message);
  });

  it.each([
    [SEVEN, PASSWORD_TOO_SHORT_MESSAGE], ['qwerty12', PASSWORD_COMMON_MESSAGE], ['k-Admin-2-dar', PASSWORD_HOLDS_USERNAME_MESSAGE],
  ])('the setup page stops the admin password «%s»', async (password, message) => {
    stubFetch();
    render(<SetupPage onLogin={() => {}} />);
    // v9.0.393 (TD-621): step 1 needs the setup token first
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'test_setup_token_at_least_16_chars_long' } });
    fireEvent.change(screen.getByPlaceholderText('مثال: علی رضایی'), { target: { value: 'مدیر سامانه' } });
    for (const input of Array.from(document.querySelectorAll('input[type="password"]')) as HTMLInputElement[]) {
      fireEvent.change(input, { target: { value: password } });
    }
    fireEvent.submit(screen.getByPlaceholderText('مثال: علی رضایی').closest('form')!);
    await waitFor(() => expect(screen.getByText(message)).toBeTruthy());
    // the strength meter beside the field says the same
    expect(screen.getByText('ضعیف')).toBeTruthy();
    expect(screen.queryByPlaceholderText('مثال: انبار مرکزی')).toBeNull();
  });
});

describe('a password that is simple but already in use', () => {
  it('is measured by length first, then by the common list and the username', () => {
    expect(newPasswordError('1234', 'ali')).toBe(PASSWORD_TOO_SHORT_MESSAGE);
    expect(newPasswordError('12345678', 'ali')).toBe(PASSWORD_COMMON_MESSAGE);
    expect(newPasswordError('kaveh-Ali-river', 'ali')).toBe(PASSWORD_HOLDS_USERNAME_MESSAGE);
    expect(newPasswordError('kaveh-river-88', 'ali')).toBeNull();
    // an old username shorter than today's rule would stand in half of all passwords
    expect(newPasswordError('kaveh-river-88', 'ri')).toBeNull();
    // the same letters typed with an Arabic keyboard, or with a half-space between them, are the same name
    expect(newPasswordError('x9-كيان-77', 'کیان')).toBe(PASSWORD_HOLDS_USERNAME_MESSAGE);
    expect(newPasswordError('x9-کی\u200cان-77', 'کیان')).toBe(PASSWORD_HOLDS_USERNAME_MESSAGE);
  });

  const signIn = async (user: Record<string, unknown>, extra: Record<string, unknown>) => {
    stubFetch({ '/api/check-setup': { isSetup: true }, '/api/login': { success: true, user, ...extra } });
    const onLogin = vi.fn();
    render(<LoginPage onLogin={onLogin} />);
    const username = await screen.findByPlaceholderText('نام کاربری');
    fireEvent.change(username, { target: { value: 'ali' } });
    fireEvent.change(screen.getByPlaceholderText('رمز عبور'), { target: { value: '12345678' } });
    fireEvent.submit(username.closest('form')!);
    await waitFor(() => expect(onLogin).toHaveBeenCalledTimes(1));
  };

  it('still signs in, and its owner is told to change it', async () => {
    await signIn({ id: 5, username: 'ali' }, { passwordTooSimple: true });
    expect(toastNotice).toHaveBeenCalledWith(PASSWORD_SHOULD_CHANGE_NOTICE, PASSWORD_NOTICE_ID);
  });

  it('is not told to the next user: the notice goes with the session', async () => {
    stubFetch({ '/api/auth/me': { authenticated: false } });
    const Leave = () => { const { logout } = useAuth(); return <button type="button" onClick={() => { void logout(); }}>leave</button>; };
    render(<AuthProvider><Leave /></AuthProvider>);
    await flush();
    toastDismiss.mockReset();
    fireEvent.click(screen.getByText('leave'));
    await waitFor(() => expect(toastDismiss).toHaveBeenCalledWith(PASSWORD_NOTICE_ID));
  });

  it('is not mentioned when it is fine, or when the page that changes it opens anyway', async () => {
    await signIn({ id: 5, username: 'ali' }, {});
    cleanup();
    await signIn({ id: 5, username: 'ali', must_reset_password: 1 }, { passwordTooSimple: true });
    expect(toastNotice).not.toHaveBeenCalled();
  });
});
