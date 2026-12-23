import { describe, expect, it } from 'vitest';
import { parsePieceworkRate } from '../../lib/piecework/pieceworkRate';
import { readTaskImportCells, replaceNeedsWholeFile, taskImportCounts, type TaskImportPlanRow } from '../../lib/piecework/taskImport';

// v9.0.279 (TD-813): a piecework base rate is a non-negative number; the Excel import uses the same rule
describe('piecework task base rate (TD-813)', () => {
  it('reads Persian digits and separators and refuses text or negative rates', () => {
    expect(parsePieceworkRate('۲۵۰٬۰۰۰', 'نرخ پایه')).toEqual({ ok: true, value: '250000' });
    expect(parsePieceworkRate(35000, 'نرخ پایه')).toEqual({ ok: true, value: '35000' });
    expect(parsePieceworkRate('', 'نرخ پایه')).toEqual({ ok: true, value: undefined });
    expect(parsePieceworkRate('-0', 'نرخ پایه')).toEqual({ ok: true, value: '0' });
    expect(parsePieceworkRate('-1000', 'نرخ پایه')).toEqual({ ok: false, message: 'نرخ پایه نمی‌تواند منفی باشد' });
    expect(parsePieceworkRate('abc', 'نرخ پایه').ok).toBe(false);
  });
});

describe('the cells of a piecework task Excel row (v12 full review, package 5)', () => {
  it('keeps an empty rate apart from a zero, and reads every header the import knows', () => {
    expect(readTaskImportCells({ 'عنوان کار': ' مونتاژ ', 'نرخ پایه': 0 })).toMatchObject({ title: 'مونتاژ', rate: 0, unit: '', category: '', isEmpty: false });
    expect(readTaskImportCells({ 'عنوان کار': 'مونتاژ', 'نرخ پایه': '  ' }).rate).toBeUndefined();
    expect(readTaskImportCells({ title: 'a', code: 'PW-1', defaultRate: '12', 'شرح': 'b\r\nc' })).toMatchObject({ title: 'a', code: 'PW-1', rate: '12', description: 'b\nc' });
    // an empty column under the first header does not hide the filled one
    expect(readTaskImportCells({ 'نرخ پایه': '', 'دستمزد': 500 }).rate).toBe(500);
    expect(readTaskImportCells({ 'عنوان کار': '', 'واحد': null }).isEmpty).toBe(true);
  });

  it('counts the plan, and a replacement with an unreadable row does not run', () => {
    const row = (over: Partial<TaskImportPlanRow>): TaskImportPlanRow => ({ row: 1, code: 'a', title: 'a', action: 'none', changes: [], notes: [], ...over });
    const rows = [row({ action: 'update', changes: [{ field: 'defaultRate', from: '1', to: '2' }] }), row({ action: 'create', changes: [{ field: 'defaultRate', from: null, to: '2' }] }), row({ action: 'refused' })];
    expect(taskImportCounts({ rows, removed: [], fingerprint: '' })).toEqual({ created: 1, updated: 1, unchanged: 0, refused: 1, rateChanged: 1, removed: 0 });
    expect([replaceNeedsWholeFile('replace', rows), replaceNeedsWholeFile('upsert', rows), replaceNeedsWholeFile('replace', rows.slice(0, 2))]).toEqual([true, false, false]);
  });
});
