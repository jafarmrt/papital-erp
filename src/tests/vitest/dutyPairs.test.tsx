/**
 * Full review fixes, package 2: the role form and the roles tab say when one role holds both ends of a job that a second
 * person is meant to look at. It is a note: the role is still saved with the ticks of the user.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RoleFormModal } from '../../components/users/RoleFormModal';
import { RolesTab } from '../../components/users/RolesTab';
import { setCsrfToken } from '../../api';
import { DUTY_PAIRS, dutyPairsOfRole, heldDutyPairs } from '../../lib/permissions/dutyPairs';
import { PERMISSION_CATALOG, SYSTEM_ADMIN_ROLE, permissionDefinition } from '../../lib/permissions/permissionCatalog';
import type { PermissionCategory, Role } from '../../types';
import { QueryWrapper } from './helpers/queryWrapper';
import { READ_OK } from './helpers/readStates';

const catalog = PERMISSION_CATALOG as unknown as PermissionCategory[];
const role = (extra: Partial<Role>): Role => ({ id: 7, code: 'finance_desk', name: 'میز مالی', description: '', permissions: [], isSystem: 0, ...extra } as Role);
const NOTE = { name: 'دو سر یک کار در این نقش' };

const box = (key: string) => {
  const label = Array.from(document.querySelectorAll('label')).find(l => l.textContent?.includes(`(${key})`));
  if (!label) throw new Error(`no checkbox for ${key}`);
  return label.querySelector('input[type="checkbox"]') as HTMLInputElement;
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('both ends of a job in one role', () => {
  it('names only permissions of the catalog, and a pair needs both ends', () => {
    for (const pair of DUTY_PAIRS) for (const key of [...pair.first, ...pair.second]) expect(permissionDefinition(key), key).toBeTruthy();
    for (const pair of DUTY_PAIRS) {
      expect(heldDutyPairs([pair.first[0]]).map(p => p.id)).not.toContain(pair.id);
      expect(heldDutyPairs([pair.first[0], pair.second[0]]).map(p => p.id)).toContain(pair.id);
    }
    expect(heldDutyPairs(['procurement.manage', 'procurement.approve']).map(p => p.id)).toEqual(['purchase']);
    expect(dutyPairsOfRole({ code: SYSTEM_ADMIN_ROLE, permissions: ['accounting.treasury', 'accounting.vouchers_approve'] })).toEqual([]);
    expect(dutyPairsOfRole({ code: 'x', permissions: null })).toEqual([]);
  });

  it('the role form shows the note while both ends are ticked and still saves the role', async () => {
    setCsrfToken('test-csrf');
    const bodies: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') bodies.push(init.body);
      return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    render(<RoleFormModal isOpen onClose={() => {}} editingRole={role({ permissions: ['accounting.view', 'accounting.treasury'] })} permCatalog={catalog} onSuccess={() => {}} />, { wrapper: QueryWrapper });
    expect(screen.queryByRole('note', NOTE)).toBeNull();
    fireEvent.click(box('accounting.vouchers_approve'));
    const note = screen.getByRole('note', NOTE);
    expect(within(note).getAllByRole('listitem').map(li => li.textContent)).toEqual([expect.stringContaining('دریافت و پرداخت پول و تأیید سند حسابداری')]);
    fireEvent.submit(note.closest('form')!);
    await waitFor(() => expect(bodies.length).toBe(1));
    expect(JSON.parse(bodies[0]).permissions).toEqual(expect.arrayContaining(['accounting.treasury', 'accounting.vouchers_approve']));
    fireEvent.click(box('accounting.vouchers_approve'));
    expect(screen.queryByRole('note', NOTE)).toBeNull();
  });

  it('the roles tab marks a role with both ends, never the system admin', () => {
    const roles = [
      role({ id: 1, code: SYSTEM_ADMIN_ROLE, name: 'مدیر سیستم', permissions: ['accounting.treasury', 'accounting.vouchers_approve'] }),
      role({ id: 2, permissions: ['accounting.vouchers', 'accounting.vouchers_approve', 'accounting.treasury', 'piecework.payroll_approve', 'piecework.pay'] }),
      role({ id: 3, code: 'approver', name: 'تأییدکننده', permissions: ['accounting.vouchers', 'accounting.vouchers_approve'] }),
    ];
    render(<RolesTab read={READ_OK} rolesList={roles} users={[]} totalCatalogPermsCount={10} onAddRole={() => undefined} onEditRole={() => undefined} onDeleteRole={() => undefined} />);
    const marks = screen.getAllByText(/هر دو سر .* کار با این نقش است/);
    expect(marks.map(m => m.textContent)).toEqual(['هر دو سر ۲ کار با این نقش است']);
  });
});
