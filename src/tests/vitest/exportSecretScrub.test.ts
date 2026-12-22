import { describe, expect, it } from 'vitest';
import { scrubExportRow } from '../../lib/system/exportSecretScrub';
import { money } from '../../lib/money';

// TD-1251: every exported row is masked before it is written (export review of 2026-10-12)
describe('scrubExportRow (TD-1251)', () => {
  it('masks a webhook rule token and header values and keeps the address', () => {
    const row = { id: 7, actionConfigJson: { url: 'https://partner.invalid/hook', secretToken: 'abc', headers: { 'X-Partner': 'k1' } } };
    expect(scrubExportRow(row)).toEqual({
      id: 7, actionConfigJson: { url: 'https://partner.invalid/hook', secretToken: '********', headers: { 'X-Partner': '********' } },
    });
  });

  it('masks secret-like keys at any depth and in arrays, in any spelling', () => {
    const row = { meta: [{ api_key: 'x', nested: { clientSecret: 'y', 'auth-token': 'z', password: '' } }], customHeaders: { A: 'b' } };
    expect(scrubExportRow(row)).toEqual({
      meta: [{ api_key: '********', nested: { clientSecret: '********', 'auth-token': '********', password: '' } }],
      customHeaders: { A: '********' },
    });
  });

  it('masks a list and an object under such a key as well', () => {
    expect(scrubExportRow({ tokens: ['a', 'b'], secret: { value: 'c', days: 3 } })).toEqual({ tokens: ['********', '********'], secret: { value: '********', days: 3 } });
  });

  it('leaves numbers, flags and ordinary text unchanged', () => {
    const row = { tokenVersion: 3, mustResetPassword: 0, name: 'قانون', notes: 'secret meeting', hasSecret: true };
    expect(scrubExportRow(row)).toEqual(row);
  });

  // full review fixes, package 5: a value that writes itself to JSON (Money, Date) keeps its own form in the file
  it('writes a money value as its number and a date as its text, at any depth', () => {
    const row = { id: 1, amount: money('1250000.5'), at: new Date('2026-12-22T10:00:00.000Z'), lines: [{ unitPrice: money('9000000000') }] };
    expect(JSON.parse(JSON.stringify(scrubExportRow(row)))).toEqual({
      id: 1, amount: 1250000.5, at: '2026-12-22T10:00:00.000Z', lines: [{ unitPrice: 9000000000 }],
    });
  });
});
