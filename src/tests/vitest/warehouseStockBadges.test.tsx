import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ItemsTable } from '../../components/items/ItemsTable';
import type { Item } from '../../types';
import { READ_OK } from './helpers/readStates';

const warehouses = [
  { code: 'main', name: 'انبار آزمون اصلی' },
  ...['a', 'b', 'c', 'd', 'e'].map(k => ({ code: `ev_${k}`, name: `ایونت آزمون ${k}` })),
];

/** the names of the warehouses the item's row shows, with their quantity */
function renderStock(stock: Record<string, unknown>, list = warehouses) {
  const item = { id: 7, code: 'NE-100', name: 'گردنبند آزمون', type: 'product', current_stock: 0, ...stock } as unknown as Item;
  render(
    <ItemsTable
      read={READ_OK} sortedItems={[item]} warehouses={list} sortConfig={null} requestSort={() => undefined} loading={false}
      onViewImage={() => undefined} page={1} totalPages={1} totalItems={1} onPageChange={() => undefined}
    />,
  );
}
const shownBadges = () => list().map(el => el.textContent);
const list = () => warehouses.flatMap(w => screen.queryAllByTitle(w.name));

afterEach(cleanup);

describe('stock per warehouse in the item list', () => {
  it('names the main warehouse always and another one only while the item has stock in it', () => {
    renderStock({ stock_main: 0, stock_ev_a: 0, stock_ev_b: '4.0000', stock_ev_c: '0.0000' });
    expect(shownBadges()).toEqual(['انبار آزمون اصلی: ۰', 'ایونت آزمون b: ۴']);
    expect(screen.queryByRole('button', { name: /انبار دیگر/ })).toBeNull();
  });

  it('keeps a negative quantity in sight', () => {
    renderStock({ stock_main: 2, stock_ev_a: -1 });
    expect(list()).toHaveLength(2);
  });

  it('takes the first active warehouse as the main one, whatever its code', () => {
    renderStock({ stock_ev_a: 0, stock_ev_b: 0 }, warehouses.slice(1));
    expect(shownBadges()).toEqual(['ایونت آزمون a: ۰']);
  });

  it('shows up to three others, and puts more of them behind one button', () => {
    renderStock({ stock_main: 1, stock_ev_a: 1, stock_ev_b: 1, stock_ev_c: 1 });
    expect(list()).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /انبار دیگر/ })).toBeNull();
    cleanup();
    renderStock({ stock_main: 1, stock_ev_a: 1, stock_ev_b: 1, stock_ev_c: 1, stock_ev_d: 1, stock_ev_e: 1 });
    expect(list()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'و ۳ انبار دیگر' }));
    expect(list()).toHaveLength(6);
    fireEvent.click(screen.getByRole('button', { name: 'نمایش کمتر' }));
    expect(list()).toHaveLength(3);
  });
});
