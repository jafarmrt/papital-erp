import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PieceworkExcelModal } from '../../components/piecework/PieceworkExcelModal';
import { readPieceworkTaskFile } from '../../components/piecework/pieceworkExcelUtils';
import { loadXlsx } from '../../lib/excel/downloadSheet';
import type { TaskImportPreview } from '../../lib/piecework/taskImport';

const fetchJson = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock('../../api', async original => ({ ...await original<object>(), fetchJson }));
vi.mock('react-hot-toast', () => ({ default: { error: toastError, success: vi.fn() } }));
vi.mock('../../hooks/usePieceworkPermissions', () => ({ usePieceworkPermissions: () => ({ canManageTasks: true }) }));
vi.mock('../../hooks/useAppCurrency', async () => {
  const { rialDisplayOf } = await import('../../lib/rialDisplay');
  return { useRialDisplay: () => rialDisplayOf('IRR') };
});

/** a sheet with an empty row between its two rows */
async function sheetFile(): Promise<File> {
  const xlsx = await loadXlsx();
  const sheet = xlsx.utils.aoa_to_sheet([['کد کار', 'عنوان کار', 'نرخ پایه'], ['PW-1', 'مونتاژ', 40000], [], ['PW-2', 'پولیش', '']]);
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, sheet, 'a');
  const bytes = xlsx.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const file = new File([bytes], 'tasks.xlsx');
  if (!file.arrayBuffer) Object.assign(file, { arrayBuffer: async () => bytes });
  return file;
}

const previewOf = (over: Partial<TaskImportPreview> = {}): TaskImportPreview => ({
  rows: [
    { row: 2, code: 'PW-1', title: 'مونتاژ', action: 'update', changes: [{ field: 'defaultRate', from: '35000', to: '40000' }], notes: ['یادداشت نرخ شخصی'] },
    { row: 4, code: 'PW-2', title: 'پولیش', action: 'none', changes: [], notes: [] },
  ],
  removed: [], fingerprint: 'f1', ...over,
});

const bodyOf = (call: number) => JSON.parse(fetchJson.mock.calls[call][1].body);

async function openWindow(onSuccess = vi.fn()) {
  const { container } = render(<PieceworkExcelModal isOpen onClose={() => {}} tasksList={[]} onSuccess={onSuccess} />);
  fireEvent.change(container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement, { target: { files: [await sheetFile()] } });
  await screen.findByText('مونتاژ');
  return onSuccess;
}

describe('the piecework task Excel window (v12 full review, package 5)', () => {
  beforeEach(() => { fetchJson.mockReset(); toastError.mockReset(); });
  afterEach(cleanup);

  it('reads the rows as they are, with their own numbers in the sheet', async () => {
    const file = await readPieceworkTaskFile(await sheetFile());
    expect(file.rows).toEqual([{ 'کد کار': 'PW-1', 'عنوان کار': 'مونتاژ', 'نرخ پایه': 40000 }, { 'کد کار': 'PW-2', 'عنوان کار': 'پولیش', 'نرخ پایه': '' }]);
    expect(file.rowNumbers).toEqual([2, 4]);
  });

  it('shows from what to what, names the removed tasks of a replacement and confirms with the preview it showed', async () => {
    fetchJson.mockResolvedValueOnce(previewOf())
      .mockResolvedValueOnce(previewOf({ removed: [{ id: 9, code: 'PW-9', title: 'بسته‌بندی', personalRates: 2 }], fingerprint: 'f2' }))
      .mockResolvedValueOnce({ message: 'فایل ثبت شد', createdCount: 0, updatedCount: 1, removedCount: 1, errors: [{ row: 4, title: '', message: 'عنوان خالی' }] });
    const onSuccess = await openWindow();
    expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(['نرخ پایه: از ۳۵٬۰۰۰ ریال به ۴۰٬۰۰۰ ریال']);
    expect(screen.getByText('یادداشت نرخ شخصی')).toBeTruthy();
    expect(screen.getAllByRole('row').map(r => r.querySelector('td')?.textContent)).toEqual([undefined, '۲', '۴']);
    expect(screen.queryByText(/از فهرست حذف می‌شود$/)).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: /جایگزینی کامل/ }));
    await screen.findByText(/۱ عنوان در فایل نیست/);
    expect(screen.getByText(/نرخ شخصی ۲ همکار/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /تأیید و ثبت ۲ تغییر/ }));
    await screen.findByText('فایل ثبت شد');
    expect(screen.getByText('ردیف ۴: عنوان خالی')).toBeTruthy();
    expect(bodyOf(1)).toMatchObject({ mode: 'replace', rowNumbers: [2, 4] });
    expect(bodyOf(2)).toMatchObject({ mode: 'replace', previewed: 'f2', rowNumbers: [2, 4] });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('a replacement with an unreadable row and a file without a change cannot be confirmed', async () => {
    const refused: TaskImportPreview['rows'][number] = { row: 4, code: '', title: '', action: 'refused', changes: [], notes: [], error: 'عنوان کار خالی است' };
    fetchJson.mockResolvedValueOnce(previewOf({ rows: [previewOf().rows[0], refused] })).mockResolvedValueOnce(previewOf({ rows: [previewOf().rows[0], refused] }));
    await openWindow();
    const confirm = () => screen.getByRole('button', { name: /تأیید و ثبت/ }) as HTMLButtonElement;
    expect(confirm().disabled).toBe(false);
    fireEvent.click(screen.getByRole('radio', { name: /جایگزینی کامل/ }));
    await screen.findByText(/فایل ردیف نادرست دارد/);
    expect(confirm().disabled).toBe(true);
    cleanup();
    fetchJson.mockResolvedValueOnce(previewOf({ rows: [{ ...previewOf().rows[0], action: 'none', changes: [], notes: [] }] }));
    await openWindow();
    expect(confirm().disabled).toBe(true);
  });

  it('when the list changed after the preview, the new preview is asked before the next confirmation', async () => {
    fetchJson.mockResolvedValueOnce(previewOf()).mockRejectedValueOnce(Object.assign(new Error('changed since'), { code: 'PIECEWORK_TASK_IMPORT_CHANGED' }))
      .mockResolvedValueOnce(previewOf({ fingerprint: 'f3' })).mockResolvedValueOnce({ message: 'فایل ثبت شد', createdCount: 0, updatedCount: 1, removedCount: 0, errors: [] });
    await openWindow();
    fireEvent.click(screen.getByRole('button', { name: /تأیید و ثبت/ }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('changed since'));
    await waitFor(() => expect(fetchJson).toHaveBeenCalledTimes(3));
    await screen.findByText('مونتاژ');
    fireEvent.click(screen.getByRole('button', { name: /تأیید و ثبت/ }));
    await screen.findByText('فایل ثبت شد');
    expect(bodyOf(3).previewed).toBe('f3');
  });

  it('a preview that did not arrive is told without saying that something may be saved', async () => {
    fetchJson.mockRejectedValueOnce(Object.assign(new Error('may have been saved'), { code: 'NETWORK_ERROR' })).mockResolvedValueOnce(previewOf());
    const { container } = render(<PieceworkExcelModal isOpen onClose={() => {}} tasksList={[]} onSuccess={() => {}} />);
    fireEvent.change(container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement, { target: { files: [await sheetFile()] } });
    expect((await screen.findByRole('alert')).textContent).toContain('چیزی ثبت نشده است');
    fireEvent.click(screen.getByRole('button', { name: 'دوباره بیازمایید' }));
    await screen.findByText('مونتاژ');
  });
});
