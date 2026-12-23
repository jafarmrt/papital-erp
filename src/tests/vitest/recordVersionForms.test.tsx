// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/** AGENTS.md §2.7: a form sends the version it was opened with, and a refused save reads the list again and keeps the window open */
const fetchJson = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ fetchJson }));
vi.mock('react-hot-toast', () => ({ toast: { error: toastError, success: vi.fn() }, default: { error: toastError, success: vi.fn() } }));
vi.mock('../../hooks/invoices/useInvoiceRowAccess', () => ({ useInvoiceRowAccess: () => ({}) }));

import { RoleFormModal } from '../../components/users/RoleFormModal';
import { UserFormModal } from '../../components/users/UserFormModal';
import { ProjectStageCard } from '../../components/project/workspace/ProjectStageCard';
import { useInvoiceListActions } from '../../hooks/invoices/useInvoiceListActions';
import { useSaveTransferMutation } from '../../hooks/queries/useTransferQueries';
import { isRecordConflict, recordVersionInput } from '../../lib/recordVersion';
import type { InvoiceListDocument } from '../../lib/invoices/invoiceListDocuments';
import type { ProjectStage, Role, User } from '../../types';

const EDIT_STAGE = /ویرایش/;
const SAVE_STAGE = /ذخیره/;
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const conflict = Object.assign(new Error('changed by a colleague'), { code: 'OCC_CONFLICT', status: 409 });
const sent = () => fetchJson.mock.calls.filter(call => (call[1] as RequestInit | undefined)?.body).map(call => JSON.parse(String(call[1].body)) as Record<string, unknown>);

afterEach(() => { cleanup(); fetchJson.mockReset(); toastError.mockReset(); });

const role: Role = { id: 7, version: 4, name: 'keeper', code: 'keeper', description: '', permissions: ['customers.view'], isSystem: 0 };
const user: User = { id: 5, version: 9, username: 'u5', full_name: 'user five', role: 'keeper' };
const stage = { id: 11, version: 3, project_id: 7, stage_order: 1, title: 'cutting', status: 'pending', assigned_personnel: [], required_resources: [], progress_percent: 0, notes: '' } as unknown as ProjectStage;

describe('a form sends the version of the record it opened', () => {
  it('reads a version as a whole positive number and nothing else', () => {
    expect(recordVersionInput.safeParse('4').data).toBe(4);
    for (const wrong of [undefined, null, '', 'x', 0, -1, 1.5]) expect(recordVersionInput.safeParse(wrong).success).toBe(false);
    expect(isRecordConflict(conflict)).toBe(true);
    expect(isRecordConflict(new Error('no answer'))).toBe(false);
  });

  it('role: a refused save says so, reads the roles again and leaves the window open', async () => {
    fetchJson.mockRejectedValue(conflict);
    const refresh = vi.fn();
    const close = vi.fn();
    const { container } = render(<RoleFormModal isOpen onClose={close} editingRole={role} permCatalog={[]} onSuccess={refresh} />, { wrapper });
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(sent()[0].version).toBe(4);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
  });

  it('user: an edit carries the version, a new user does not', async () => {
    fetchJson.mockResolvedValue({ success: true });
    const { container } = render(<UserFormModal isOpen onClose={() => undefined} onSuccess={() => undefined} rolesList={[role]} editingUser={user} />, { wrapper });
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0].version).toBe(9);
  });

  it('project stage: the version stays that of the opening when the page reads the stage again', async () => {
    fetchJson.mockRejectedValue(conflict);
    const changed = vi.fn();
    const card = (shown: ProjectStage) => <ProjectStageCard projectId={7} stage={shown} personnel={[]} stagesFromMatrix={false} canEdit onChanged={changed} onEditingChange={() => undefined} />;
    const view = render(card(stage), { wrapper });
    fireEvent.click(screen.getByRole('button', { name: EDIT_STAGE }));
    view.rerender(card({ ...stage, version: 8, title: 'sawing' }));
    fireEvent.click(screen.getByRole('button', { name: SAVE_STAGE }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(sent()[0]).toMatchObject({ version: 3, title: 'cutting' });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('document notes: the version is the one shown when the edit began', async () => {
    fetchJson.mockRejectedValue(conflict);
    const reload = vi.fn();
    const { result } = renderHook(() => useInvoiceListActions(reload), { wrapper });
    act(() => result.current.startEditingNotes({ id: 1, version: 6, notes: 'by courier' } as InvoiceListDocument));
    await act(async () => { await result.current.handleUpdateNotes(1); });
    expect(sent()[0]).toEqual({ notes: 'by courier', version: 6 });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(result.current.editingNotesId).toBe(1);
  });

  it('transfer: a code without a record is sent with no version yet', async () => {
    fetchJson.mockResolvedValue({ success: true });
    const { result } = renderHook(() => useSaveTransferMutation(), { wrapper });
    await act(async () => { await result.current.mutateAsync({ code: '001', payload: { title: 'one', version: null } }); });
    expect(sent()[0]).toMatchObject({ code: '001', version: null });
  });
});
