/** Full review, package 9: which receipt forms and edited proformas hold unsaved work */
import { afterEach, describe, expect, it } from 'vitest';
import { useLayoutEffect } from 'react';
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

  it('a change made the moment the record is on the screen counts as the user\'s', () => {
    const hook = renderHook(({ id, notes }: { id: number | null; notes: string }) => {
      const dirty = useEditedRecordDirty(id === null ? null : `${id}:1`, { notes });
      // runs with the paint that shows the record, before the effects that wait for it
      useLayoutEffect(() => { if (id !== null) fireEvent.input(document.body); }, [id]);
      return dirty;
    }, { initialProps: { id: null as number | null, notes: '' } });
    hook.rerender({ id: 7, notes: 'تحویل فوری' });
    expect(hook.result.current).toBe(false);
    hook.rerender({ id: 7, notes: 'تحویل فوری، شنبه' });
    expect(hook.result.current).toBe(true);
  });
});
