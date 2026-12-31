import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithQuery } from './helpers/queryWrapper';

const fetchJson = vi.hoisted(() => vi.fn<(url: string, options?: { method?: string; body?: string }) => Promise<unknown>>());
vi.mock('../../api', async () => ({ ...(await vi.importActual<object>('../../api')), fetchJson }));

import { ItemConversionModal } from '../../components/documents/conversion/ItemConversionModal';

// v12: the window «تبدیل کالا»: two parts, one request, and a refusal of the server that keeps what was typed
const ITEMS = [
  { id: 1, name: 'مدل قدیم', code: 'A-1', unit: 'عدد', stocks: { main: 5 } },
  { id: 2, name: 'مدل نو', code: 'A-2', unit: 'عدد', stocks: {} },
];
let answer: () => Promise<unknown>;
const onClose = vi.fn();
const posts = () => fetchJson.mock.calls.filter(([, options]) => options?.method === 'POST').map(([url, options]) => ({ url, body: JSON.parse(options?.body ?? '{}') as unknown }));

async function pick(part: string, name: string) {
  const section = screen.getByRole('region', { name: part });
  fireEvent.click(within(section).getByLabelText(/^کالا ردیف/));
  fireEvent.click(await screen.findByText(new RegExp(name)));
}
const type = (part: string, label: RegExp, value: string) =>
  fireEvent.change(within(screen.getByRole('region', { name: part })).getByLabelText(label), { target: { value } });

describe('ItemConversionModal', () => {
  beforeEach(() => {
    onClose.mockReset();
    answer = async () => ({ success: true, documentId: 9, refNumber: '3' });
    fetchJson.mockReset();
    fetchJson.mockImplementation(async (url, options) => {
      if (options?.method === 'POST') return answer();
      if (url === '/warehouses') return [{ id: 1, code: 'main', name: 'انبار اصلی' }];
      if (url.startsWith('/documents/next-ref')) return { nextRef: '3' };
      return { data: ITEMS };
    });
  });
  afterEach(cleanup);

  it('sends both parts in one request and closes', async () => {
    renderWithQuery(<ItemConversionModal onClose={onClose} />);
    await screen.findByRole('region', { name: 'کالاهای مصرف‌شده' });
    fireEvent.click(screen.getByRole('button', { name: 'ثبت تبدیل' }));
    expect((await screen.findByRole('alert')).textContent).toContain('کالاهای مصرف‌شده');
    await pick('کالاهای مصرف‌شده', 'مدل قدیم');
    type('کالاهای مصرف‌شده', /^تعداد/, '6');
    await pick('کالاهای ساخته‌شده', 'مدل نو');
    type('کالاهای ساخته‌شده', /^تعداد/, '10');
    fireEvent.click(screen.getByRole('button', { name: 'ثبت تبدیل' }));
    expect(screen.getByRole('alert').textContent).toContain('کم است');
    expect(posts()).toHaveLength(0);
    type('کالاهای مصرف‌شده', /^تعداد/, '5');
    fireEvent.click(screen.getByRole('button', { name: 'ثبت تبدیل' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(posts()).toMatchObject([{ url: '/documents/conversions', body: {
      refNumber: 'auto', extraCost: '0', consumed: [{ itemId: 1, quantity: '5', location: 'main' }], made: [{ itemId: 2, quantity: '10', location: 'main' }],
    } }]);
  });

  it('shows the refusal of the server and keeps the window', async () => {
    answer = async () => { throw new Error('موجودی قابل فروش کافی نیست'); };
    renderWithQuery(<ItemConversionModal onClose={onClose} />);
    await screen.findByRole('region', { name: 'کالاهای مصرف‌شده' });
    await pick('کالاهای مصرف‌شده', 'مدل قدیم');
    type('کالاهای مصرف‌شده', /^تعداد/, '5');
    await pick('کالاهای ساخته‌شده', 'مدل نو');
    type('کالاهای ساخته‌شده', /^تعداد/, '1');
    fireEvent.click(screen.getByRole('button', { name: 'ثبت تبدیل' }));
    expect((await screen.findByRole('alert')).textContent).toContain('موجودی قابل فروش کافی نیست');
    expect(onClose).not.toHaveBeenCalled();
  });
});
