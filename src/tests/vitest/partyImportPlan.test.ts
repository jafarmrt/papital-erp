import { describe, expect, it } from 'vitest';
import { matchParty, PartyIndex } from '../../lib/customers/partyMatch';
import type { PlannedParty } from '../../lib/customers/partyImportPlan';
import { isWritingRow, planPartySheet, readPartySheet } from '../../lib/customers/partyExcelRows';

/** Full review fixes, package 5: which party a row is, and what the preview says the row will do */
const party = (id: number, name: string, phone: string, more: Partial<PlannedParty> = {}): PlannedParty => ({ id, name, phone, version: 1, country: 'ایران', partyType: 'customer', ...more });
const plan = (rows: Array<Record<string, unknown>>, parties: PlannedParty[], decisions = {}, updateIfExists = true) => planPartySheet(readPartySheet(rows), parties, updateIfExists, decisions);
const NAME = 'نام طرف حساب';
const PHONE = 'شماره تماس';

describe('the shared «same party?» rule', () => {
  const a = party(1, 'Ali', '0912 111 1111');
  const b = party(2, 'Shop', '02188888888');
  const index = new PartyIndex([a, b]);

  it('name and phone together, or a name with no phone to disagree with, are the same party', () => {
    expect(index.match({ name: ' ali ', phone: '+989121111111' })).toEqual({ kind: 'same', party: a, by: 'name_phone' });
    expect(index.match({ name: 'Ali', phone: '' })).toEqual({ kind: 'same', party: a, by: 'name' });
    expect(matchParty({ name: 'X', phone: '09120000000' }, { byName: party(3, 'X', '') }).kind).toBe('same');
  });

  it('a phone alone, or a name with another phone, is a question', () => {
    expect(index.match({ name: 'Sara', phone: '9121111111' })).toEqual({ kind: 'ask', party: a, by: 'phone' });
    expect(index.match({ name: 'Ali', phone: '09350000000' })).toEqual({ kind: 'ask', party: a, by: 'name' });
  });

  it('a name of one party with the phone of another is a conflict, unless the named party has that phone too', () => {
    expect(index.match({ name: 'Ali', phone: '02188888888' }).kind).toBe('conflict');
    const twins = new PartyIndex([party(5, 'First', '09121'), party(6, 'Second', '09121')]);
    expect(twins.match({ name: 'Second', phone: '09121' })).toMatchObject({ kind: 'same', party: { id: 6 } });
  });

  it('a second number of the party, in its phone field or its contact people, is its number', () => {
    const many = party(7, 'Many', '02177777777, 09123333333', { contacts: [{ phone: '09124444444' }] });
    for (const phone of ['02177777777', '09123333333', '09124444444']) expect(new PartyIndex([many]).match({ name: 'Many', phone }).kind).toBe('same');
  });

  it('a renamed party leaves its old name and phone', () => {
    const moving = new PartyIndex([party(1, 'Old', '0911')]);
    moving.set(party(1, 'New', '0922'));
    expect(moving.match({ name: 'Old', phone: '0911' }).kind).toBe('new');
    expect(moving.match({ name: 'New', phone: '' }).kind).toBe('same');
  });
});

describe('the party Excel preview', () => {
  it('shows every change «from … to …», keeps empty cells and does not write an unchanged row', () => {
    const [changed, same] = plan(
      [{ [NAME]: 'Roma', 'شهر': 'میلان' }, { [NAME]: 'Shop', [PHONE]: 2188888888 }],
      [party(1, 'Roma', '0911', { country: 'ایتالیا', city: 'رم' }), party(2, 'Shop', '02188888888')],
    );
    expect(changed.plan).toMatchObject({ action: 'update', by: 'name', changes: [{ label: 'شهر', from: 'رم', to: 'میلان' }], values: { country: 'ایتالیا' } });
    expect(same.plan).toMatchObject({ action: 'update', changes: [] });
    expect([changed, same].map(isWritingRow)).toEqual([true, false]);
  });

  it('a shared phone waits for the answer, and each answer does what it says', () => {
    const rows = [{ [NAME]: 'Ali', [PHONE]: '0911', 'شهر': 'قم' }];
    const shop = party(4, 'Shop', '0911');
    const [asked] = plan(rows, [shop]);
    expect(asked.plan).toMatchObject({ action: 'ask', by: 'phone', choices: ['same', 'rename', 'separate'] });
    expect(isWritingRow(asked)).toBe(false);
    expect(plan(rows, [shop], { 2: { decision: 'same', partyId: 4 } })[0].plan).toMatchObject({ action: 'update', values: { name: 'Shop', city: 'قم' } });
    expect(plan(rows, [shop], { 2: { decision: 'rename', partyId: 4 } })[0].plan).toMatchObject({ action: 'update', values: { name: 'Ali' } });
    expect(plan(rows, [shop], { 2: { decision: 'separate', partyId: 4 } })[0].plan).toMatchObject({ action: 'create', values: { name: 'Ali', phone: '' } });
    // the question was about another party: the answer is not used
    expect(plan(rows, [shop], { 2: { decision: 'same', partyId: 9 } })[0].plan.action).toBe('ask');
    // without the update tick the only answer is «another party»
    expect(plan(rows, [shop], {}, false)[0].plan).toMatchObject({ action: 'ask', choices: ['separate'] });
  });

  it('a phone or a name repeated inside the file never merges two rows', () => {
    const twice = plan([{ [NAME]: 'A', [PHONE]: '0911' }, { [NAME]: 'B', [PHONE]: '0911' }, { [NAME]: 'A', [PHONE]: '0911' }], []);
    expect(twice.map(r => r.plan.action)).toEqual(['create', 'ask', 'error']);
    expect(twice[1].plan).toMatchObject({ choices: ['separate'] });
    const namesakes = plan([{ [NAME]: 'A', [PHONE]: '0911' }, { [NAME]: 'A', [PHONE]: '0922' }], [], { 3: { decision: 'separate', partyId: -2 } });
    expect(namesakes[1].plan).toMatchObject({ action: 'create', values: { name: 'A (۰۹۲۲)', phone: '0922' } });
  });

  it('a row that cannot be written says why and does not stand in for the rows below it', () => {
    const rows = plan(
      [{ [NAME]: '' }, { [NAME]: 'C', 'ایمیل': 'broken@' }, { [NAME]: 'D', 'شماره کارت': 6037991234567890 }, { [NAME]: 'D' }, { 'شناسه': 77, 'نسخه': 2, [NAME]: 'Gone' }, { 'شناسه': 1, [NAME]: 'Known' }],
      [party(1, 'Known', '')],
    );
    expect(rows.map(r => r.plan.action)).toEqual(['error', 'error', 'error', 'create', 'error', 'error']);
  });

  it('numbers a row as Excel does, blank rows counted', () => {
    const blankBefore = Object.defineProperty({ [NAME]: 'Z' }, '__rowNum__', { value: 4, enumerable: false });
    expect(readPartySheet([{ [NAME]: 'Y' }, blankBefore]).map(r => r.sheetRow)).toEqual([2, 5]);
  });
});
