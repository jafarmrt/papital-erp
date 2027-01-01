import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ALL_SHORTCUTS, CustomizableShortcuts, defaultShortcutsFor } from '../../components/dashboard/CustomizableShortcuts';
import { MOBILE_NAV_MAX_ITEMS, visibleMobileNavItems } from '../../components/layout/mobileNavItems';
import { doesWork, ROLE_WORK, worksOf } from '../../lib/dashboard/roleWork';
import { mayHaveWork, MY_WORK_ROWS, myWorkGates } from '../../lib/dashboard/myWork';
import { PAGE_ACCESS, passesGate } from '../../lib/permissions/pageAccess';
import { PERMISSION_KEYS, withRequiredPermissions } from '../../lib/permissions/permissionCatalog';
import { ROLE_TEMPLATES } from '../../lib/permissions/roleTemplates';
import type { User } from '../../types';

// v12: one table says what the work of a person is; the phone bar and the first shortcuts of the dashboard read it

vi.mock('../../api', () => ({ fetchJson: () => Promise.resolve({}) }));
afterEach(() => { cleanup(); localStorage.clear(); });

const keysOf = (code: string) => withRequiredPermissions(ROLE_TEMPLATES.find(t => t.code === code)!.permissions);
const phone = (code: string) => visibleMobileNavItems({ permissions: keysOf(code) }).map(i => i.path);
const shortcuts = (code: string) => defaultShortcutsFor({ permissions: keysOf(code) }).map(s => s.id);

describe('the work of each role (v12)', () => {
  it('the phone bar holds the own works of each role template, the dashboard first', () => {
    expect(Object.fromEntries(ROLE_TEMPLATES.map(t => [t.code, phone(t.code).slice(1)]))).toEqual({
      manager: ['/workshop/review', '/approval-inbox', '/crm', '/projects'],
      cfo_accountant: ['/approval-inbox', '/invoices/create', '/accounting/vouchers', '/accounting/treasury'],
      warehouse_keeper: ['/approval-inbox', '/projects', '/receipts', '/audit'],
      accountant: ['/approval-inbox', '/invoices/create', '/accounting/vouchers', '/accounting/treasury'],
      production_manager: ['/workshop/review', '/approval-inbox', '/projects', '/piecework'],
      treasurer: ['/approval-inbox', '/accounting/treasury', '/accounting/cheques', '/daily-logs'],
      sales_manager: ['/approval-inbox', '/crm', '/invoices/create', '/daily-logs'],
      inventory_auditor: ['/audit', '/daily-logs', '/approval-inbox', '/projects'],
      viewer: ['/approval-inbox', '/crm', '/projects', '/invoices'],
      daily_logger: ['/daily-logs'],
      procurement_officer: ['/approval-inbox', '/procurement', '/invoices/create', '/daily-logs'],
      sales_agent: ['/approval-inbox', '/crm', '/invoices/create', '/daily-logs'],
      site_manager: ['/site-orders', '/site-messages', '/site-reviews', '/site-buyers'],
      workshop_operator: ['/piecework', '/daily-logs', '/projects'],
      workshop_worker: ['/workshop'],
    });
    for (const t of ROLE_TEMPLATES) {
      expect(phone(t.code)[0]).toBe('/');
      expect(phone(t.code).length).toBeLessThanOrEqual(MOBILE_NAV_MAX_ITEMS);
    }
  });

  it('the first shortcuts of a role are its own works, and no role starts without one', () => {
    expect(shortcuts('workshop_worker')).toEqual(['workshop', 'my_payslips']);
    expect(shortcuts('accountant')).toEqual(['approval_inbox', 'create_invoice', 'vouchers', 'treasury', 'cheques', 'daily_logs']);
    expect(shortcuts('sales_agent').slice(0, 5)).toEqual(['approval_inbox', 'crm', 'create_invoice', 'daily_logs', 'customers']);
    expect(shortcuts('site_manager').slice(0, 4)).toEqual(['site_orders', 'site_messages', 'site_reviews', 'site_buyers']);
    for (const t of ROLE_TEMPLATES) expect(shortcuts(t.code).length, t.code).toBeGreaterThan(0);
    expect(defaultShortcutsFor({ permissions: keysOf('manager') }).find(s => s.id === 'workshop')?.path).toBe('/workshop/review');
  });

  it('every row names a page of the access table, keys of the catalog and a shortcut, and asks for no role code', () => {
    const shortcutIds = ALL_SHORTCUTS.map(s => s.id);
    for (const row of ROLE_WORK) {
      for (const page of [row.page, ...(row.fallbackPage ? [row.fallbackPage] : [])]) expect(PAGE_ACCESS, row.id).toHaveProperty([page]);
      for (const key of row.doneWith) expect(PERMISSION_KEYS, row.id).toContain(key);
      expect(shortcutIds).toContain(row.id);
    }
    expect(worksOf({ permissions: keysOf('sales_agent'), role: 'anything' })).toEqual(worksOf({ permissions: keysOf('sales_agent'), role: 'sales_agent' }));
    expect(worksOf(null).map(w => w.id)).toEqual(['my_payslips']);
  });

  it('a page that is only read is no own work', () => {
    expect(doesWork('crm', { permissions: keysOf('accountant') })).toBe(false);
    expect(doesWork('crm', { permissions: keysOf('sales_agent') })).toBe(true);
    // the key of a work without its page opens nothing
    expect(doesWork('crm', { permissions: ['crm.manage'] })).toBe(false);
  });
});

describe('the shortcuts a person picks (v12)', () => {
  const user = { id: 31, username: 'u', full_name: 'کاربر', role: 'custom' } as User;
  const show = (code: string) => render(<MemoryRouter><CustomizableShortcuts user={user} userPermissions={{ permissions: keysOf(code) }} /></MemoryRouter>);
  const titles = () => screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent);

  it('their own choice stays, and clearing it brings the works of the role back', () => {
    localStorage.setItem('user_shortcuts_31', JSON.stringify(['customers']));
    show('accountant');
    expect(titles()).toEqual(['طرفین حساب']);
    fireEvent.click(screen.getByTitle('تغییر میانبرهای میز کار'));
    fireEvent.click(screen.getByRole('dialog').querySelector('.cursor-pointer.bg-blue-50\\/70')!);
    fireEvent.click(screen.getByText('ذخیره میانبرها'));
    expect(titles()).toHaveLength(6);
    expect(titles()).toContain('خزانه و حساب‌های بانکی');
    expect(localStorage.getItem('user_shortcuts_31')).toBeNull();
  });

  it('saving without a change picks nothing, and a pick whose page is closed for now is kept', () => {
    const save = () => { fireEvent.click(screen.getByTitle('تغییر میانبرهای میز کار')); fireEvent.click(screen.getByText('ذخیره میانبرها')); };
    show('accountant');
    save();
    expect(localStorage.getItem('user_shortcuts_31')).toBeNull();
    cleanup();
    localStorage.setItem('user_shortcuts_31', JSON.stringify(['customers', 'workshop', 'vouchers']));
    show('accountant');
    expect(titles()).toHaveLength(2);
    fireEvent.click(screen.getByTitle('تغییر میانبرهای میز کار'));
    fireEvent.click(screen.getByRole('dialog').querySelector('.cursor-pointer.bg-blue-50\\/70')!);
    fireEvent.click(screen.getByText('ذخیره میانبرها'));
    expect(titles()).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem('user_shortcuts_31')!)).toContain('workshop');
  });

  it('a choice whose pages the role lost gives the works of the role', () => {
    localStorage.setItem('user_shortcuts_31', JSON.stringify(['pricing']));
    show('workshop_worker');
    expect(titles()).toEqual(['کارتابل کارگاه', 'فیش‌های حقوقی من']);
  });
});

describe('the late work of a shop in the my-work card (v12)', () => {
  const rowsOf = (code: string) => MY_WORK_ROWS.filter(row => myWorkGates(row).every(keys => passesGate({ anyOf: keys }, { permissions: keysOf(code) }))).map(r => r.key);

  it('everyone\'s follow-ups are for who leads the sales, and late projects for who plans them', () => {
    expect(rowsOf('manager')).toEqual(expect.arrayContaining(['due_followups', 'team_followups', 'late_projects']));
    expect(rowsOf('sales_manager')).toContain('team_followups');
    expect(rowsOf('sales_agent')).toContain('due_followups');
    expect(rowsOf('sales_agent')).not.toContain('team_followups');
    expect(rowsOf('cfo_accountant')).not.toContain('team_followups');
    expect(rowsOf('production_manager')).toContain('late_projects');
    expect(rowsOf('warehouse_keeper')).not.toContain('late_projects');
    expect(mayHaveWork({ permissions: ['reports.sales', 'crm.view'] })).toBe(false);
  });
});
