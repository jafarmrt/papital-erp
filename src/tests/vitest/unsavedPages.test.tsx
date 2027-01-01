/** Full review, package 9: which receipt forms and edited proformas hold unsaved work */
import { afterEach, describe, expect, it } from 'vitest';
import { useEffect, useLayoutEffect, useState } from 'react';
import { cleanup, fireEvent, renderHook } from '@testing-library/react';
import { hasStockDocumentWork } from '../../lib/documents/stockDocumentWork';
import { useEditedRecordDirty } from '../../hooks/useEditedRecordDirty';

afterEach(cleanup);

const EMPTY = {
  docItems: [], attachments: [], notes: '', buyerName: '', receiverPersonnelId: null, selectedProjectId: '', selectedItem: '', returnInvoiceRef: '',
  dueDate: '', returnVatPercent: '' as const, currency: 'IRR',
};

describe('the stock document form', () => {
  it('an empty form has no work; a row, a note, a party or a receiver is work', () => {
    expect(hasStockDocumentWork(EMPTY)).toBe(false);
    expect(hasStockDocumentWork({ ...EMPTY, notes: '  ' })).toBe(false);
    expect(hasStockDocumentWork({ ...EMPTY, docItems: [{}] })).toBe(true);
    expect(hasStockDocumentWork({ ...EMPTY, notes: 'بار دوم' })).toBe(true);
    expect(hasStockDocumentWork({ ...EMPTY, receiverPersonnelId: 4 })).toBe(true);
    expect(hasStockDocumentWork({ ...EMPTY, currency: 'USD' })).toBe(true);
    expect(hasStockDocumentWork({ ...EMPTY, returnVatPercent: 0 })).toBe(true);
  });
});

describe('an edited record', () => {
  it('differs only after a change, is compared with itself after another one opens, and not at all while nothing is edited', () => {
    const hook = renderHook(({ id, notes }: { id: number | null; notes: string }) => useEditedRecordDirty(id === null ? null : `${id}:1`, { notes }), { initialProps: { id: null as number | null, notes: 'نوشته' } });
    expect(hook.result.current).toBe(false);
    hook.rerender({ id: null, notes: 'نوشتهٔ دیگر' });
    expect(hook.result.current).toBe(false);
    hook.rerender({ id: 7, notes: 'تحویل فوری' });
    expect(hook.result.current).toBe(false);
    // filled in by the page itself (the party's phone number), before the user's first key
    hook.rerender({ id: 7, notes: 'تحویل فوری.' });
    expect(hook.result.current).toBe(false);
    hook.rerender({ id: 7, notes: 'تحویل فوری' });
    fireEvent.click(document.body);
    hook.rerender({ id: 7, notes: 'تحویل فوری، شنبه' });
    expect(hook.result.current).toBe(true);
    hook.rerender({ id: 7, notes: 'تحویل فوری' });
    expect(hook.result.current).toBe(false);
    hook.rerender({ id: 8, notes: 'سند دیگر' });
    expect(hook.result.current).toBe(false);
  });

  // not fireEvent: its act() inside a commit drops the renders that follow
  const happens = (type: string) => { document.body.dispatchEvent(new Event(type, { bubbles: true })); };

  /** a record that opens empty and fills itself in an effect; `atPaint` runs with the paint that shows it, before that effect */
  const opened = (atPaint: () => void) => {
    const hook = renderHook(({ id, typed }: { id: number | null; typed: string }) => {
      const [filled, setFilled] = useState('');
      const dirty = useEditedRecordDirty(id === null ? null : `${id}:1`, { filled, typed });
      useLayoutEffect(() => { if (id !== null) atPaint(); }, [id]);
      useEffect(() => { if (id !== null) setFilled('تحویل فوری'); }, [id]);
      return dirty;
    }, { initialProps: { id: null as number | null, typed: '' } });
    hook.rerender({ id: 7, typed: '' });
    return hook;
  };

  it('an edit made the moment the record is on the screen counts as the user\'s', () => {
    const hook = opened(() => happens('input'));
    hook.rerender({ id: 7, typed: 'شنبه' });
    expect(hook.result.current).toBe(true);
  });

  it('a press at that moment leaves what the record then fills in by itself as unchanged', () => {
    const hook = opened(() => { happens('pointerdown'); happens('click'); happens('keydown'); });
    expect(hook.result.current).toBe(false);
  });

  it('nor does a press at the moment another record takes its place', () => {
    const hook = opened(() => happens('pointerdown'));
    hook.rerender({ id: 8, typed: 'سند دو' });
    hook.rerender({ id: 8, typed: 'سند سه' });
    expect(hook.result.current).toBe(false);
  });

  it('an edit at that moment is compared with the record on the screen, not with the one before it', () => {
    const hook = renderHook(({ id, notes }: { id: number; notes: string }) => {
      const dirty = useEditedRecordDirty(`${id}:1`, { notes });
      useLayoutEffect(() => { happens('input'); }, [id]);
      return dirty;
    }, { initialProps: { id: 7, notes: 'سند یک' } });
    hook.rerender({ id: 8, notes: 'سند دو' });
    expect(hook.result.current).toBe(false);
  });
});
