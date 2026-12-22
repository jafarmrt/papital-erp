import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as xlsx from 'xlsx';

/** Full review fixes, package 5: the party Excel window asks, shows «from … to …» and sends only what the user accepted */
const posted: Array<{ rows: Array<Record<string, unknown>>; updateIfExists: boolean }> = [];
const PARTIES = [
  { id: 4, name: 'فروشگاه نمونه', phone: '02188888888', city: 'تهران', country: 'ایران', partyType: 'customer', version: 3 },
  { id: 5, name: 'رم', phone: '09120000005', city: 'رم', country: 'ایتالیا', partyType: 'customer', version: 1 },
];
const SERVER_ERRORS = Array.from({ length: 7 }, (_v, i) => ({ row: 20 + i, message: `خطای ${i}` }));
vi.mock('../../api', () => ({
  API_URL: '/api', isAbortError: () => false,
  fetchJson: async (url: string, opts?: { method?: string; body?: string }) => {
    if (url === '/customers?export=true') return PARTIES;
    if (url === '/customers/bulk-import') {
      posted.push(JSON.parse(opts?.body ?? '{}'));
      return { createdCount: 1, updatedCount: 1, unchangedCount: 0, totalProcessed: 2, errors: SERVER_ERRORS };
    }
    throw new Error(`unexpected ${url}`);
  },
}));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { toast: t, default: t };
});
import { CustomerExcelModal } from '../../components/customers/CustomerExcelModal';

beforeEach(() => { posted.length = 0; });
afterEach(cleanup);

const ASK_NOTE = /ردیفی که تصمیمی ندارد ثبت نمی‌شود/;
const CONFIRM = /تایید و اعمال نهایی/;
const LEFT_OUT = /۱ ردیف فایل ثبت نشد.*ردیف ۲/;
const FROM_TO = /شهر: از «رم» به «میلان»/;
const decisionOf = (row: number) => within(screen.getByTestId(`party-row-${row}`)).getByRole('combobox') as HTMLSelectElement;

async function openWith(rows: Array<Record<string, unknown>>) {
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, xlsx.utils.json_to_sheet(rows), 's');
  const file = new File([xlsx.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer], 'parties.xlsx');
  const onClose = vi.fn();
  const view = render(<CustomerExcelModal isOpen onClose={onClose} onSuccess={vi.fn()} />);
  fireEvent.change(view.container.querySelector('input[type=file]') as HTMLInputElement, { target: { files: [file] } });
  await screen.findByTestId('party-row-2');
  return { onClose, view };
}
const ROWS = [
  { 'نام طرف حساب': 'علی کریمی', 'شماره تماس': '02188888888' },
  { 'نام طرف حساب': 'رم', 'شهر': 'میلان' },
  { 'نام طرف حساب': 'تازه' },
];

describe('party Excel window', () => {
  it('leaves an undecided row out and says so, and shows what changes on the others', async () => {
    await openWith(ROWS);
    expect(screen.getByText(ASK_NOTE)).toBeTruthy();
    expect(screen.getByTestId('party-row-2').textContent).toContain('فروشگاه نمونه');
    expect(screen.getByTestId('party-row-3').textContent).toMatch(FROM_TO);
    fireEvent.click(screen.getByRole('button', { name: CONFIRM }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].rows.map(r => [r.sheetRow, r.name])).toEqual([[3, 'رم'], [4, 'تازه']]);
    expect(posted[0].rows[0].country).toBe('');
    // each row carries what its preview showed
    expect(posted[0].rows.map(r => r.seen)).toEqual([{ partyId: 5, version: 1 }, null]);
    // the result names the row that was not written
    expect((await screen.findByTestId('customer-import-left-out')).textContent).toMatch(LEFT_OUT);
  });

  it('sends the answer with the party it was about, and an answer can be taken back', async () => {
    await openWith(ROWS);
    fireEvent.change(decisionOf(2), { target: { value: 'same' } });
    expect(screen.queryByText(ASK_NOTE)).toBeNull();
    fireEvent.change(decisionOf(2), { target: { value: '' } });
    expect(screen.getByText(ASK_NOTE)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'همه طرف حساب دیگری‌اند' }));
    expect(decisionOf(2).value).toBe('separate');
    fireEvent.change(decisionOf(2), { target: { value: 'rename' } });
    fireEvent.click(screen.getByRole('button', { name: CONFIRM }));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0].rows[0]).toMatchObject({ sheetRow: 2, name: 'علی کریمی', decision: 'rename', decisionPartyId: 4, seen: { partyId: 4, version: 3 } });
  });

  it('lists every error of the server and opens again on its first step after closing (OBS-R2-25)', async () => {
    const { onClose } = await openWith(ROWS);
    fireEvent.click(screen.getByRole('button', { name: CONFIRM }));
    expect((await screen.findByTestId('customer-import-errors')).children).toHaveLength(SERVER_ERRORS.length);
    fireEvent.click(screen.getByRole('button', { name: 'بستن' }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByTestId('customer-import-errors')).toBeNull();
    expect(screen.getByText('فایل اکسل خود را بکشید و اینجا رها کنید')).toBeTruthy();
  });
});
