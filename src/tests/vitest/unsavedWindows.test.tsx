/** Full review, package 9: windows whose fields sit in a child file, which the source guard of askBeforeClose.test.tsx does not see */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { renderWithQuery } from './helpers/queryWrapper';

const fetchJson = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));

import { ConfirmDialogHost } from '../../components/ConfirmDialogHost';
import { MediaSectionsModal } from '../../components/media/MediaSectionsModal';
import { WorkshopReportSheet } from '../../components/workshop/WorkshopReportSheet';
import { UNSAVED_FORM_STAY } from '../../hooks/useAskBeforeClose';
import { UNSAVED_CHANGES_STAY } from '../../hooks/useUnsavedChangesGuard';
import WorkflowManagementPage from '../../pages/WorkflowManagementPage';
import type { MediaSection } from '../../lib/media/mediaSectionsApi';
import type { ComponentProps } from 'react';

afterEach(() => { cleanup(); fetchJson.mockReset(); });

const escape = () => fireEvent.keyDown(window, { key: 'Escape' });
const stay = async () => {
  fireEvent.click(await screen.findByText(UNSAVED_FORM_STAY));
  await waitFor(() => expect(screen.queryByText(UNSAVED_FORM_STAY)).toBeNull());
};

describe('windows with their fields in a child', () => {
  it('the sections of the media library: a new section and an edited one are asked about until they are taken back', async () => {
    const onClose = vi.fn();
    const section = { id: 3, kind: 'custom', title: 'کیف', description: '', version: 1, assetCount: 0 } as unknown as MediaSection;
    renderWithQuery(<><MediaSectionsModal sections={[section]} onClose={onClose} onReplace={() => undefined} onReload={() => undefined} /><ConfirmDialogHost /></>);
    const titles = () => screen.getAllByLabelText('عنوان بخش');
    fireEvent.change(titles()[0], { target: { value: 'کمربند' } });
    escape();
    await stay();
    fireEvent.change(titles()[0], { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('ویرایش کیف'));
    fireEvent.change(titles()[0], { target: { value: 'کیف دستی' } });
    escape();
    await stay();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('انصراف'));
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the end-of-work report of the workshop asks once a note is typed', async () => {
    const onClose = vi.fn();
    const task = { projectId: 1, stageId: 2, productId: 3, rowId: 4, quantity: 5, unit: 'عدد', projectTitle: 'الف', stageTitle: 'ب', productName: 'پ', taskTitle: 'ت', daysLeft: 1, report: null };
    renderWithQuery(<><WorkshopReportSheet {...{ task, onClose } as unknown as ComponentProps<typeof WorkshopReportSheet>} /><ConfirmDialogHost /></>);
    fireEvent.change(screen.getByLabelText('توضیح (اختیاری)'), { target: { value: 'دو عدد دوباره‌کاری شد' } });
    fireEvent.click(screen.getByText('انصراف'));
    await stay();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('توضیح (اختیاری)'), { target: { value: '' } });
    fireEvent.click(screen.getByText('انصراف'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the workflow designer keeps an unsaved design when the definition is read again, and asks before another tab takes it away', async () => {
    const definition = { id: 7, code: 'DOC', title: 'تأیید سند', entityType: 'document', version: 1, isActive: 1, status: 'PUBLISHED' };
    const states = [{ id: 1, stateKey: 'draft', title: 'پیش‌نویس', stateType: 'initial', color: 'gray', stepOrder: 1, positionX: 50, positionY: 50 }];
    let started = 0;
    fetchJson.mockImplementation((url: string) => Promise.resolve(
      url === '/workflow/definitions' ? [definition]
        : url.startsWith('/workflow/definitions/7') ? { definition, states, transitions: [], startedInstanceCount: started } : []));
    const reads = () => fetchJson.mock.calls.filter(([url]) => String(url).startsWith('/workflow/definitions/7')).length;
    renderWithQuery(<MemoryRouter><WorkflowManagementPage /><ConfirmDialogHost /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /ویرایش|طراحی/ }));
    const title = await screen.findByDisplayValue('تأیید سند');
    fireEvent.change(title, { target: { value: 'تأیید سند فروش' } });

    // a step is pressed and let go: its place is saved, and the definition is read again with one more record started
    started = 1;
    const before = reads();
    const step = screen.getAllByText('پیش‌نویس')[0];
    fireEvent.mouseDown(step);
    fireEvent.mouseUp(step);
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    await act(async () => { await new Promise(resolve => { setTimeout(resolve, 20); }); });
    expect(screen.getByDisplayValue('تأیید سند فروش')).toBeTruthy();

    fireEvent.click(screen.getByLabelText('بازگشت'));
    fireEvent.click(await screen.findByText(UNSAVED_CHANGES_STAY));
    expect(screen.getByDisplayValue('تأیید سند فروش')).toBeTruthy();
  });

  it('a design that was just saved is left without a question, also when it can not be read again', async () => {
    const definition = { id: 7, code: 'DOC', title: 'تأیید سند', entityType: 'document', version: 1, isActive: 1, status: 'PUBLISHED' };
    const states = [
      { id: 1, stateKey: 'draft', title: 'پیش‌نویس', stateType: 'initial', color: 'gray', stepOrder: 1 },
      { id: 2, stateKey: 'done', title: 'تمام', stateType: 'terminal', color: 'emerald', stepOrder: 2 },
    ];
    const transitions = [{ id: 5, fromStateId: 1, toStateId: 2, actionKey: 'approve', title: 'تأیید', approvalRuleType: 'SINGLE' }];
    let saved = false;
    fetchJson.mockImplementation((url: string, init?: { method?: string }) => {
      if (init?.method === 'POST') { saved = true; return Promise.resolve({ id: 7 }); }
      if (url === '/workflow/definitions') return Promise.resolve([definition]);
      if (!url.startsWith('/workflow/definitions/7')) return Promise.resolve([]);
      return saved ? Promise.reject(new Error('offline')) : Promise.resolve({ definition, states, transitions });
    });
    renderWithQuery(<MemoryRouter><WorkflowManagementPage /><ConfirmDialogHost /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /ویرایش|طراحی/ }));
    fireEvent.change(await screen.findByDisplayValue('تأیید سند'), { target: { value: 'تأیید سند فروش' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /ذخیره/ })); });
    await waitFor(() => expect(saved).toBe(true));
    await act(async () => undefined);
    fireEvent.click(screen.getByLabelText('بازگشت'));
    await waitFor(() => expect(screen.queryByLabelText('بازگشت')).toBeNull());
    expect(screen.queryByText(UNSAVED_CHANGES_STAY)).toBeNull();
  });

  describe('a change made in the designer while a save is on its way', () => {
    let answers: ((value: unknown) => void)[] = [];
    let read = 0;
    let stored = 'تأیید سند';
    let holdReads = false;
    let releaseReads: (() => void)[] = [];

    const openDesigner = async () => {
      answers = []; read = 0; stored = 'تأیید سند'; holdReads = false; releaseReads = [];
      const definition = () => ({ id: 7, code: 'DOC', title: stored, entityType: 'document', version: 1, isActive: 1, status: 'PUBLISHED' });
      // as the server does, every save gives the steps new ids
      const detail = () => {
        const base = answers.length * 10 + (read += 1) * 100;
        return {
          definition: definition(),
          states: [
            { id: base + 1, stateKey: 'draft', title: 'پیش‌نویس', stateType: 'initial', color: 'gray', stepOrder: 1 },
            { id: base + 2, stateKey: 'done', title: 'تمام', stateType: 'terminal', color: 'emerald', stepOrder: 2 },
          ],
          transitions: [{ id: base + 5, fromStateId: base + 1, toStateId: base + 2, actionKey: 'approve', title: 'تأیید', approvalRuleType: 'SINGLE' }],
        };
      };
      fetchJson.mockImplementation((url: string, init?: { method?: string; body?: string }) => {
        if (init?.method === 'POST') {
          return new Promise(resolve => { answers.push(resolve); });
        }
        if (url === '/workflow/definitions') return Promise.resolve([definition()]);
        if (!url.startsWith('/workflow/definitions/7')) return Promise.resolve([]);
        if (!holdReads) return Promise.resolve(detail());
        return new Promise(resolve => { releaseReads.push(() => resolve(detail())); });
      });
      renderWithQuery(<MemoryRouter><WorkflowManagementPage /><ConfirmDialogHost /></MemoryRouter>);
      fireEvent.click(await screen.findByRole('button', { name: /ویرایش|طراحی/ }));
      return screen.findByDisplayValue('تأیید سند');
    };
    const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
    const settle = () => act(async () => { await new Promise(resolve => { setTimeout(resolve, 30); }); });
    const save = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: /ذخیره/ })); });
    const saved = async (index: number, title: string) => {
      stored = title;
      await act(async () => { answers[index]({ id: 7 }); });
      await settle();
    };
    const leave = () => fireEvent.click(screen.getByLabelText('بازگشت'));
    const asksBeforeLeaving = async () => {
      leave();
      const stay = await screen.findByText(UNSAVED_CHANGES_STAY);
      await act(async () => { fireEvent.click(stay); });
    };

    it('stays on the screen and is asked about', async () => {
      const title = await openDesigner();
      type(title, 'تأیید فروش');
      await save();
      type(title, 'تأیید فروش و خرید');
      await saved(0, 'تأیید فروش');
      expect(screen.getByDisplayValue('تأیید فروش و خرید')).toBeTruthy();
      await asksBeforeLeaving();
    });

    it('is asked about too when it takes the saved change back', async () => {
      const title = await openDesigner();
      type(title, 'تأیید فروش');
      await save();
      type(title, 'تأیید سند');
      await saved(0, 'تأیید فروش');
      expect(screen.getByDisplayValue('تأیید سند')).toBeTruthy();
      await asksBeforeLeaving();
    });

    it('is asked about when the first text is typed back after the save', async () => {
      const title = await openDesigner();
      type(title, 'تأیید فروش');
      await save();
      type(title, 'تأیید فروش و خرید');
      await saved(0, 'تأیید فروش');
      type(title, 'تأیید سند');
      await settle();
      await asksBeforeLeaving();
    });

    it('is saved by a second save, also when the new ids of the first one arrive during it', async () => {
      const title = await openDesigner();
      type(title, 'تأیید فروش');
      await save();
      type(title, 'تأیید فروش و خرید');
      holdReads = true;
      await saved(0, 'تأیید فروش');
      await save();
      holdReads = false;
      await act(async () => { releaseReads.forEach(release => release()); });
      await settle();
      await saved(1, 'تأیید فروش و خرید');
      leave();
      await settle();
      expect(screen.queryByText(UNSAVED_CHANGES_STAY)).toBeNull();
      expect(screen.queryByDisplayValue('تأیید فروش و خرید')).toBeNull();
    });

    it('an unchanged design saved twice in a row is left without a question', async () => {
      const title = await openDesigner();
      type(title, 'تأیید فروش');
      await save();
      holdReads = true;
      await saved(0, 'تأیید فروش');
      await save();
      holdReads = false;
      await act(async () => { releaseReads.forEach(release => release()); });
      await settle();
      await saved(1, 'تأیید فروش');
      leave();
      await settle();
      expect(screen.queryByText(UNSAVED_CHANGES_STAY)).toBeNull();
      expect(screen.queryByDisplayValue('تأیید فروش')).toBeNull();
    });
  });
});
