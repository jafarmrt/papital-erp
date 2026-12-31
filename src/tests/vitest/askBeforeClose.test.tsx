/**
 * Full review, package 9: a window with a changed form asks before it closes; an untouched one closes at once. The last
 * part walks the source, so a new window with a form cannot be added without the question.
 */
import fs from 'node:fs';
import path from 'node:path';
import { useState, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmDialogHost } from '../../components/ConfirmDialogHost';
import { DialogLayer } from '../../components/common/DialogLayer';
import { CRMLeadModal } from '../../components/crm/CRMLeadModal';
import { CategoryModal } from '../../components/settings/CategoriesTab';
import { UNSAVED_FORM_CLOSE, UNSAVED_FORM_MESSAGE, UNSAVED_FORM_STAY, useAskBeforeClose, useAskBeforeLosing, useCloseOfForm } from '../../hooks/useAskBeforeClose';
import { LATE_ANSWER_AFTER_MS } from '../../hooks/useChangedByUser';
import { sameFormValues, withLateAnswers } from '../../lib/formValues';

afterEach(cleanup);

const question = () => screen.queryByText(UNSAVED_FORM_MESSAGE);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

function Form({ onClose, late = '' }: { onClose: () => void; late?: string }) {
  const [title, setTitle] = useState('');
  const close = useAskBeforeClose(onClose, { title, warehouse: late });
  return (
    <div role="dialog" aria-label="فرم">
      <DialogLayer onClose={close} />
      <label>عنوان<input value={title} onChange={e => setTitle(e.target.value)} /></label>
      <button type="button" onClick={close}>انصراف</button>
      <button type="button" onClick={onClose}>ذخیره شد</button>
      <ConfirmDialogHost />
    </div>
  );
}

describe('closing a window with a form', () => {
  it('closes at once while nothing is changed, also after a value was typed and taken back', () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    fireEvent.click(screen.getByText('انصراف'));
    expect(onClose).toHaveBeenCalledTimes(1);
    type('عنوان', 'چرم');
    type('عنوان', '');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(question()).toBeNull();
  });

  it('asks on Esc after a change; staying keeps the text, and closing without saving closes', async () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    type('عنوان', 'چرم طبیعی');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
    expect(question()).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByText(UNSAVED_FORM_STAY)); });
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByLabelText('عنوان') as HTMLInputElement).value).toBe('چرم طبیعی');

    fireEvent.click(screen.getByText('انصراف'));
    await act(async () => { fireEvent.click(screen.getByText(UNSAVED_FORM_CLOSE)); });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('what the window fills in by itself before the first key is not a change', () => {
    const onClose = vi.fn();
    const view = render(<Form onClose={onClose} />);
    view.rerender(<Form onClose={onClose} late="انبار مرکزی" />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('an answer of the server that comes after the first press is not a change either, unless the user holds that field or picked a file', async () => {
    const lateAnswer = async (view: ReturnType<typeof render>, onClose: () => void, late: string) => {
      await act(async () => { await new Promise(resolve => { setTimeout(resolve, LATE_ANSWER_AFTER_MS + 20); }); });
      view.rerender(<Form onClose={onClose} late={late} />);
    };
    const onClose = vi.fn();
    const view = render(<Form onClose={onClose} />);
    fireEvent.click(screen.getByLabelText('عنوان'));
    await lateAnswer(view, onClose, 'انبار مرکزی');
    fireEvent.click(screen.getByText('انصراف'));
    expect(onClose).toHaveBeenCalledTimes(1);

    const picker = document.createElement('input');
    picker.type = 'file';
    document.body.append(picker);
    fireEvent.change(picker);
    picker.remove();
    await lateAnswer(view, onClose, 'عکس بارگذاری شد');
    fireEvent.click(screen.getByText('انصراف'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(question()).toBeTruthy();
  });

  it('a record of the form that is changed in place is a change too', () => {
    const onClose = vi.fn();
    function Stages() {
      const [stages, setStages] = useState([{ title: 'طراحی' }]);
      const close = useAskBeforeClose(onClose, [stages]);
      return <button type="button" onClick={close} onFocus={() => setStages(prev => { prev[0].title = 'ساخت'; return [...prev]; })}>بستن</button>;
    }
    render(<><Stages /><ConfirmDialogHost /></>);
    fireEvent.keyDown(window, { key: 'Tab' });
    fireEvent.focus(screen.getByText('بستن'));
    fireEvent.click(screen.getByText('بستن'));
    expect(onClose).not.toHaveBeenCalled();
    expect(question()).toBeTruthy();
  });

  it('a button that goes on to another window asks as well, and goes on after the yes', async () => {
    const next = vi.fn();
    function Detail() {
      const [note, setNote] = useState('');
      const askFirst = useAskBeforeLosing(note);
      return <><label>یادداشت<input value={note} onChange={e => setNote(e.target.value)} /></label><button type="button" onClick={() => askFirst(next)}>سفارش</button></>;
    }
    render(<><Detail /><ConfirmDialogHost /></>);
    fireEvent.click(screen.getByText('سفارش'));
    expect(next).toHaveBeenCalledTimes(1);
    type('یادداشت', 'فوری');
    fireEvent.click(screen.getByText('سفارش'));
    expect(next).toHaveBeenCalledTimes(1);
    await act(async () => { fireEvent.click(screen.getByText(UNSAVED_FORM_CLOSE)); });
    expect(next).toHaveBeenCalledTimes(2);
  });

  it('a sales file whose deletion is declined keeps its window and what is typed in it', async () => {
    const onClose = vi.fn();
    const onDelete = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const props = {
      isLeadModalOpen: true, onCloseLeadModal: onClose, editingLead: { id: 4, title: 'سفارش کیف' }, leadForm: { title: 'سفارش کیف' }, setLeadForm: () => undefined,
      isSavingLead: false, onSaveLead: () => undefined, onDeleteLead: onDelete, customersList: [], personnelList: [], currentPersonnelId: null, currentLoggedInUser: '',
    } as unknown as ComponentProps<typeof CRMLeadModal>;
    render(<QueryClientProvider client={new QueryClient()}><CRMLeadModal {...props} /></QueryClientProvider>);
    await act(async () => { fireEvent.click(screen.getByText('حذف پرونده')); });
    expect(onDelete).toHaveBeenCalledWith(4);
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText('حذف پرونده')); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('the question leaves the screen with its window, when a save finishes behind it', async () => {
    const onClose = vi.fn();
    const view = render(<><Form onClose={onClose} /></>);
    type('عنوان', 'چرم');
    fireEvent.click(screen.getByText('انصراف'));
    expect(question()).toBeTruthy();
    // the host stays mounted in the app
    view.rerender(<ConfirmDialogHost />);
    await act(async () => undefined);
    expect(question()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the owner closes after a save without a question', () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    type('عنوان', 'چرم');
    fireEvent.click(screen.getByText('ذخیره شد'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(question()).toBeNull();
  });

  it('a browser tab that closes asks too, only after a change', () => {
    render(<Form onClose={() => undefined} />);
    const leave = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    type('عنوان', 'چرم');
    expect(leave()).toBe(true);
  });

  it('a window whose form is its child closes through the form while the form is shown', async () => {
    const onClose = vi.fn();
    function Child({ closeRef }: { closeRef: ReturnType<typeof useCloseOfForm>['closeRef'] }) {
      const [reason, setReason] = useState('');
      useAskBeforeClose(onClose, reason, { closeRef });
      return <label>دلیل<input value={reason} onChange={e => setReason(e.target.value)} /></label>;
    }
    function Window({ ready }: { ready: boolean }) {
      const { closeRef, close } = useCloseOfForm(onClose);
      return <div><button type="button" onClick={close}>بستن</button>{ready && <Child closeRef={closeRef} />}<ConfirmDialogHost /></div>;
    }
    const view = render(<Window ready />);
    type('دلیل', 'یک صفر اضافه');
    fireEvent.click(screen.getByText('بستن'));
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByText(UNSAVED_FORM_STAY)); });
    view.rerender(<Window ready={false} />);
    fireEvent.click(screen.getByText('بستن'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a window that stays mounted compares with the values of its last opening', () => {
    const onClose = vi.fn();
    const props = (isOpen: boolean, name: string) => ({
      isOpen, onClose, isEditing: true, isSaving: false, onSubmit: () => undefined, setCatForm: () => undefined, catForm: { name },
    } as unknown as ComponentProps<typeof CategoryModal>);
    const view = render(<><CategoryModal {...props(true, 'چرم')} /><ConfirmDialogHost /></>);
    fireEvent.click(document.body);
    view.rerender(<><CategoryModal {...props(false, 'چرم')} /><ConfirmDialogHost /></>);
    view.rerender(<><CategoryModal {...props(true, 'یراق')} /><ConfirmDialogHost /></>);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(document.body);
    view.rerender(<><CategoryModal {...props(true, 'یراق طلایی')} /><ConfirmDialogHost /></>);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(question()).toBeTruthy();
  });
});

describe('form values', () => {
  it('an empty field is empty however it is held, and a number is its text', () => {
    expect(sameFormValues({ a: '', n: 5 }, { a: null, n: '5' })).toBe(true);
    expect(sameFormValues({ a: undefined }, {})).toBe(true);
    expect(sameFormValues({ on: false }, {})).toBe(false);
    expect(sameFormValues([{ q: 1 }], [{ q: 1 }, { q: 2 }])).toBe(false);
    expect(sameFormValues(new Set([1, 2]), new Set([2, 1]))).toBe(true);
    expect(sameFormValues(0, '')).toBe(false);
  });

  it('a late answer becomes the first value of an untouched field, never of a changed one or of a list that grew', () => {
    const opened = { code: '', name: '', rows: [{ place: '', count: 1 }], files: [] as string[] };
    const typed = { ...opened, name: 'چرم' };
    const now = { code: '110', name: 'چرم گاوی', rows: [{ place: 'A', count: 1 }], files: ['a.jpg'] };
    expect(withLateAnswers(opened, typed, now)).toEqual({ code: '110', name: '', rows: [{ place: 'A', count: 1 }], files: [] });
  });
});

/** windows with a `<form>` or a text box that hold nothing to lose, or save each line at once */
const NO_QUESTION: Readonly<Record<string, string>> = {
  'src/components/LockedPeriodDialogHost.tsx': 'the reason stays in the field for the next question',
  'src/components/crm/LeadPartyDialog.tsx': 'one choice between two buttons',
  'src/components/crm/LinkInvoiceDialog.tsx': 'one choice from a list, with a search bar',
  'src/components/customers/CustomerTagsWindow.tsx': 'each tag is saved on its own row',
  'src/components/storefront/StorefrontBuyerDetail.tsx': 'pickers that save at once',
  'src/components/storefront/StorefrontOrderDetail.tsx': 'a page of the order with small steps that save at once',
  'src/pages/ActivityLogsPage.tsx': 'the form is the search bar; the window only shows',
};

describe('every window with a form', () => {
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : entry.name.endsWith('.tsx') ? [full] : [];
  });

  it('asks before it closes', () => {
    const silent = [...files('src/components'), ...files('src/pages')].map(file => file.split(path.sep).join('/')).filter(file => {
      const source = fs.readFileSync(file, 'utf8');
      const isWindow = /<DialogLayer\b|<Modal\b|<WorkshopSheet\b/.test(source);
      return isWindow && /<form\b|<textarea\b|<WorkflowStepperWidget\b/.test(source) && !/\buse(AskBeforeClose|AskBeforeLosing|CloseOfForm)\(/.test(source);
    });
    expect(silent.sort(), 'close through useAskBeforeClose (src/hooks/useAskBeforeClose.ts)').toEqual(Object.keys(NO_QUESTION).sort());
  });

  it('a window around the workflow steps hears of the note typed in them', () => {
    const deaf = [...files('src/components'), ...files('src/pages')].filter(file => {
      const source = fs.readFileSync(file, 'utf8');
      return [...source.matchAll(/<WorkflowStepperWidget\b[\s\S]*?\/>/g)].some(([tag]) => !tag.includes('onNoteChange='));
    });
    expect(deaf).toEqual([]);
  });

  it('no exit of such a window goes round the question', () => {
    const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const around = [...files('src/components'), ...files('src/pages')].flatMap(file => {
      const text = fs.readFileSync(file, 'utf8');
      const asked = [...text.matchAll(/\buse(?:AskBeforeClose|CloseOfForm)\((\w+|\(\) => \w+\([^()]*\))[,)]/g)].map(([, owner]) => owner);
      // a window that asks by itself before several exits closes through a function of its own
      if (/\buseAskBeforeLosing\(/.test(text) && /<(?:DialogLayer|Modal)\b[^>]*?\bonClose=\{onClose\}|onClick=\{(?:\(\) => )?onClose\b/.test(text)) return [`${file}: onClose`];
      return asked.filter(owner => {
        const raw = `\\{(?:${escaped(owner)}|\\(\\) => (?:void )?${escaped(owner)}\\(\\))\\}`;
        // a child form gets the raw function for after its save, so only buttons and the window itself count
        return new RegExp(`onClick=${raw}`).test(text) || new RegExp(`<(?:DialogLayer|Modal|WorkshopSheet)\\b[^>]*?\\bonClose=${raw}`).test(text);
      }).map(owner => `${file}: ${owner}`);
    });
    expect(around).toEqual([]);
  });
});
