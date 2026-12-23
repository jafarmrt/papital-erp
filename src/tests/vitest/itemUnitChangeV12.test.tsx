import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Category, Item } from '../../types';
import { ItemFormModal } from '../../components/items/ItemFormModal';
import { itemUnitChangeFromError, unitChangeMeaning } from '../../lib/items/itemUnitChange';
import { QueryWrapper } from './helpers/queryWrapper';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({}), useHasPermission: () => false, useHasAnyPermission: () => false }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
const refusals: Error[] = [];
const fetchJson = vi.fn(async (_url: string, opts?: { method?: string; body?: string }): Promise<unknown> => {
  const refused = opts?.method === 'PUT' ? refusals.shift() : undefined;
  if (refused) throw refused;
  return { success: true };
});
vi.mock('../../api', () => ({ fetchJson: (url: string, opts?: { method?: string; body?: string }) => fetchJson(url, opts) }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const CATEGORIES = [
  { name: 'گوشواره آویز', type: 'product', prefix: 'E', defaultUnit: 'جفت' },
  { name: 'گردنبند', type: 'product', prefix: 'N', defaultUnit: 'عدد' },
] as unknown as Category[];
const EARRINGS = { id: 5, version: 3, type: 'product', name: 'گوشواره', code: '1405-E-101-01', unit: 'جفت', category: 'گوشواره آویز', current_stock: 7 } as unknown as Item;
const ASKED = { from: 'جفت', to: 'عدد', stock: 7, openDocuments: ['1405-12'], openRequisitions: ['PR-1405-0003'], openProjects: ['PRJ-7'] };
const refusal = () => Object.assign(new Error('unit'), { code: 'ITEM_UNIT_CHANGE_UNCONFIRMED', details: ASKED });

const open = (item: Item | null = EARRINGS) => render(<ItemFormModal isOpen onClose={vi.fn()} editingItem={item} allCategories={CATEGORIES} type="product" />, { wrapper: QueryWrapper });
const unit = () => screen.getByLabelText<HTMLInputElement>('واحد اندازه‌گیری');
const submit = () => fireEvent.submit(screen.getByRole('dialog').querySelector('form') as HTMLFormElement);
const saves = () => fetchJson.mock.calls.filter(([, opts]) => opts?.method === 'PUT').map(([, opts]) => JSON.parse(opts?.body ?? '{}') as Record<string, unknown>);

// v12 full review, package 5 (04:M1)
describe('unit of an item in use', () => {
  it('an existing item keeps its unit and code when its category changes; a new item takes the unit of its category', () => {
    open();
    fireEvent.change(screen.getByLabelText('دسته‌بندی'), { target: { value: 'گردنبند' } });
    expect(unit().value).toBe('جفت');
    submit();
    expect(saves()).toMatchObject([{ unit: 'جفت', category: 'گردنبند', code: '1405-E-101-01' }]);
    cleanup();
    open(null);
    fireEvent.change(screen.getByLabelText('دسته‌بندی'), { target: { value: 'گردنبند' } });
    expect(unit().value).toBe('عدد');
  });

  it('asks before the numbers get another unit, and sends the confirmation of that unit only', async () => {
    refusals.push(refusal());
    open();
    fireEvent.change(unit(), { target: { value: 'عدد' } });
    submit();
    const tick = await screen.findByRole<HTMLInputElement>('checkbox', { name: /فقط نام واحد اشتباه ثبت شده بود/ });
    expect(saves()[0]).not.toHaveProperty('confirm_unit_change');
    expect(screen.getByRole('alert').textContent).toMatch(/۷ جفت می‌شود ۷ عدد.*۱۴۰۵-۱۲.*PR-۱۴۰۵-۰۰۰۳.*PRJ-۷/);
    expect(tick.checked).toBe(false);
    fireEvent.click(tick);
    // another unit typed after the tick is another question
    fireEvent.change(unit(), { target: { value: 'بسته' } });
    expect(screen.queryByRole('alert')).toBeNull();
    refusals.push(refusal());
    submit();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(saves()[1]).not.toHaveProperty('confirm_unit_change');
    fireEvent.change(unit(), { target: { value: 'عدد' } });
    fireEvent.click(await screen.findByRole('checkbox', { name: /فقط نام واحد اشتباه ثبت شده بود/ }));
    submit();
    await waitFor(() => expect(saves()).toHaveLength(3));
    expect(saves()[2]).toMatchObject({ unit: 'عدد', confirm_unit_change: true });
  });

  it('reads the question of the server and nothing else', () => {
    expect(itemUnitChangeFromError(refusal())).toEqual(ASKED);
    expect(itemUnitChangeFromError(new Error('x'))).toBeNull();
    expect(itemUnitChangeFromError(null)).toBeNull();
    expect(unitChangeMeaning({ ...ASKED, stock: 0 })).toBe('');
    expect(unitChangeMeaning({ ...ASKED, stock: 0.5 })).toBe('۰٫۵ جفت می‌شود ۰٫۵ عدد');
  });
});
