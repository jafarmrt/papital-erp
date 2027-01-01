import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({
  fetchJson: (...args: unknown[]) => fetchJson(...args),
  getAuthToken: () => null,
  isAbortError: () => false,
}));

import { SortDraftNumbers } from '../../components/accounting/vouchers/SortDraftNumbers';
import type { DraftNumberingPreview } from '../../lib/accounting/draftNumbering';

// v12: the numbers of the drafts are sorted by date only after the user has seen what changes
const plan = (over: Partial<DraftNumberingPreview> = {}): DraftNumberingPreview => ({
  drafts: 40, moved: 12, confirmed: 3, kept: { closedDay: 0, named: 1 }, fingerprint: 'seen',
  sample: [{ id: 9, from: 1250, to: 17, date: '2026-03-21', description: 'sale' }], ...over,
});
let answers: DraftNumberingPreview[];
let post: (body: { fingerprint: string }) => unknown;
const posts: Array<{ fingerprint: string }> = [];

beforeEach(() => {
  answers = [plan()];
  posts.length = 0;
  post = () => ({ moved: 12 });
  fetchJson.mockImplementation(async (_url: string, options?: { method?: string; body?: string }) => {
    if (options?.method !== 'POST') return answers.length > 1 ? answers.shift() : answers[0];
    const body = JSON.parse(options.body ?? '{}') as { fingerprint: string };
    posts.push(body);
    return post(body);
  });
});
afterEach(() => { cleanup(); fetchJson.mockReset(); });

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>
);
const openWindow = async () => {
  render(<SortDraftNumbers />, { wrapper });
  expect(fetchJson).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'مرتب کردن شماره پیش‌نویس‌ها' }));
  return within(await screen.findByRole('dialog'));
};

describe('sorting the numbers of the draft vouchers', () => {
  it('shows what changes and what stays, and runs the plan that was shown', async () => {
    const dialog = await openWindow();
    const row = within((await dialog.findByText('۱۲۵۰')).closest('tr')!);
    expect(row.getByText('۱۷')).toBeTruthy();
    expect(row.getByText('۱۴۰۵/۰۱/۰۱')).toBeTruthy();
    expect(dialog.getByText('و ۱۱ سند دیگر.')).toBeTruthy();
    expect(dialog.getByText(/شماره ۳ سند تأییدشده و دائم عوض نمی‌شود/)).toBeTruthy();
    expect(dialog.getByText(/^۱ پیش‌نویس که شماره‌اش در سندی دیگر یا در یک اعلان آمده/)).toBeTruthy();
    expect(posts).toHaveLength(0);
    fireEvent.click(dialog.getByRole('button', { name: 'تغییر شماره ۱۲ سند' }));
    expect(await dialog.findByText(/شماره ۱۲ سند پیش‌نویس به ترتیب تاریخ مرتب شد/)).toBeTruthy();
    expect(posts).toEqual([{ fingerprint: 'seen' }]);
  });

  it('says why a plan that changed was not run, and shows the new one', async () => {
    answers = [plan(), plan({ moved: 13, fingerprint: 'new' })];
    const refusal = 'سندهای پیش‌نویس عوض شده‌اند';
    post = () => { throw new Error(refusal); };
    const dialog = await openWindow();
    fireEvent.click(await dialog.findByRole('button', { name: 'تغییر شماره ۱۲ سند' }));
    expect(await dialog.findByText(refusal)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'دیدن دوباره خلاصه' }));
    expect(await dialog.findByRole('button', { name: 'تغییر شماره ۱۳ سند' })).toBeTruthy();
  });

  it('offers no run when the numbers are in order, and still names the drafts that keep theirs', async () => {
    answers = [plan({ moved: 0, sample: [], kept: { closedDay: 2, named: 0 } })];
    const dialog = await openWindow();
    expect(await dialog.findByText('شماره سندهای پیش‌نویس همین حالا به ترتیب تاریخ است.')).toBeTruthy();
    expect(dialog.getByText(/^۲ پیش‌نویس روزهای قفل‌شده یا سال بسته/)).toBeTruthy();
    await waitFor(() => expect(dialog.queryByRole('button', { name: /تغییر شماره/ })).toBeNull());
  });
});
