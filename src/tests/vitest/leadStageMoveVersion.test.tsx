import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { appQueryClient } from './helpers/queryWrapper';

/** AGENTS.md §2.7: a sales card moved twice in a row sends the version its first move made, not the one before it */
const server = { version: 1, stage: 'lead' };
let releaseRead: (() => void) | null = null;
let holdReads = false;
const moves: Array<{ stage: string; version: number }> = [];
const fetchJson = vi.fn(async (url: string, opts?: { method?: string; body?: string }): Promise<unknown> => {
  if (opts?.method === 'PUT') {
    const body = JSON.parse(String(opts.body)) as { stage: string; version: number };
    moves.push(body);
    server.version += 1;
    server.stage = body.stage;
    holdReads = true;
    return { id: 1 };
  }
  if (url.startsWith('/crm/leads')) {
    if (holdReads) await new Promise<void>(resolve => { releaseRead = resolve; });
    return [{ id: 1, title: 'card', stage: server.stage, status: 'active', version: server.version }];
  }
  return url.startsWith('/crm/stats') || url === '/settings' ? {} : [];
});
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (url: string, opts?: { method?: string; body?: string }) => fetchJson(url, opts), isAbortError: () => false }));
vi.mock('react-hot-toast', () => {
  const t = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { toast: t, default: t };
});
vi.mock('../../contexts/AuthContext', () => ({ useHasPermission: () => true, useHasAnyPermission: () => true }));

import { useCRMData } from '../../hooks/useCRMData';

describe('moving a sales card', () => {
  it('waits for the board before the card moves again', async () => {
    const client = appQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => useCRMData({ id: 1, username: 'u' }), { wrapper });
    await waitFor(() => expect(result.current.leads).toHaveLength(1));

    let first: Promise<void> | undefined;
    act(() => { first = result.current.handleStageChange(1, 'contacted') as Promise<void>; });
    await waitFor(() => expect(releaseRead).not.toBeNull());
    await act(async () => { await result.current.handleStageChange(1, 'proposal'); });
    expect(moves).toEqual([{ stage: 'contacted', version: 1 }]);

    holdReads = false;
    await act(async () => { releaseRead?.(); await first; });
    await waitFor(() => expect(result.current.leads[0].version).toBe(2));
    await act(async () => { await Promise.race([result.current.handleStageChange(1, 'proposal'), new Promise(r => setTimeout(r, 50))]); });
    expect(moves[1]).toEqual({ stage: 'proposal', version: 2 });
    holdReads = false;
    act(() => releaseRead?.());
  });
});
