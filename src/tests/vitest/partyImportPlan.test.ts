import { describe, expect, it } from 'vitest';
import { matchParty, namesakeCustomerName, numberKey, PartyIndex, phoneNumbersOf } from '../../lib/customers/partyMatch';
import { newPartyContacts, partyContactsAfter, phoneAfterRow } from '../../lib/customers/partyContacts';
import { changedSincePreview, planPartyRow, type PartyImportRow, type PlannedParty } from '../../lib/customers/partyImportPlan';
import { isWritingRow, partyImportPayload, planPartySheet, readPartySheet } from '../../lib/customers/partyExcelRows';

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
    expect(matchParty({ name: 'X', phone: '09120000000' }, { byName: [party(3, 'X', '')], byPhone: [] }).kind).toBe('same');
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

  it('finds a party by every number of its phone field and of its contact people, but not by an extension', () => {
    const office = party(7, 'Office', '02177777777, 09123333333/12', { contacts: [{ phone: '09124444444' }] });
    const other = party(8, 'Other', '02166666666/12');
    const both = new PartyIndex([office, other]);
    for (const phone of ['02177777777', '09123333333', '09124444444', '09350000000، 09123333333']) expect(both.match({ name: 'New', phone })).toMatchObject({ kind: 'ask', by: 'phone', party: { id: 7 } });
    expect(both.match({ name: 'New', phone: '12' }).kind).toBe('new');
  });

  it('names the same party however the list was ordered', () => {
    const [first, second] = [party(1, 'Zagros', '0911'), party(2, 'Alborz', '0911')];
    for (const list of [[first, second], [second, first]]) expect(new PartyIndex(list).match({ name: 'New', phone: '0911' })).toMatchObject({ party: { id: 1 } });
  });

  it('of two parties with one name, the one that has the phone; the name alone is not enough', () => {
    const twins = new PartyIndex([party(5, 'Ali', '0911'), party(6, 'ALI', '0922')]);
    expect(twins.match({ name: 'ali', phone: '0922' })).toMatchObject({ kind: 'same', party: { id: 6 } });
    expect(twins.match({ name: 'ali', phone: '' })).toMatchObject({ kind: 'ambiguous', parties: [{ id: 5 }, { id: 6 }] });
  });

  it('a name in another spelling is a question, unless the phone agrees', () => {
    const [arabic, stored] = ['علي رضا كريمي', 'علی‌رضا کریمی'];
    const known = new PartyIndex([party(3, stored, '0911')]);
    expect(known.match({ name: arabic, phone: '' })).toMatchObject({ kind: 'ask', by: 'spelling', party: { id: 3 } });
    expect(known.match({ name: arabic, phone: '0911' })).toMatchObject({ kind: 'same', by: 'name_phone' });
  });

  it('the party «another party with this name» made is found again by that name and phone', () => {
    const made = new PartyIndex([party(1, 'Ali', '09121111111'), party(2, 'Ali (۰۹۱۲ ۲۲۲ ۲۲۲۲)', '09122222222')]);
    const name = namesakeCustomerName('Ali', '09122222222');
    made.set(party(2, name, '09122222222'));
    expect(made.match({ name: 'Ali', phone: '09122222222' })).toMatchObject({ kind: 'same', party: { id: 2 } });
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

  it('a name found without an id is never changed, a phone cell without a digit is empty, and no row takes the number of another party', () => {
    const parties = [party(1, 'reza', '0911'), party(2, 'Shop', '0922'), party(3, 'Ali', '0933', { contacts: [{ name: 'Ali', phone: '0933', isPrimary: true }, { name: 'Sara', phone: '0922' }] })];
    const [spelled, dash, taken] = plan([{ [NAME]: 'Reza', 'شهر': 'قم' }, { [NAME]: 'Shop', [PHONE]: '-', 'شهر': 'قم' }, { [NAME]: 'Ali', [PHONE]: '0922' }], parties);
    expect(spelled.plan).toMatchObject({ action: 'update', values: { name: 'reza' }, changes: [{ label: 'شهر' }] });
    expect(dash.plan).toMatchObject({ values: { phone: '0922' } });
    expect(taken.plan.action).toBe('error');
  });

  it('two live parties of one name are corrected by id, each keeping its name', () => {
    const [row] = plan([{ 'شناسه': 6, 'نسخه': 1, [NAME]: 'Ali', 'شهر': 'قم' }], [party(5, 'Ali', '0911'), party(6, 'Ali', '0922')]);
    expect(row.plan).toMatchObject({ action: 'update', party: { id: 6 } });
  });

  it('each sent row carries what its preview showed, and a plan that differs from it is told apart', () => {
    const rows = plan([{ [NAME]: 'Roma', 'شهر': 'میلان' }, { [NAME]: 'New' }], [party(1, 'Roma', '', { version: 4 })]);
    const [update, create] = partyImportPayload(rows);
    expect([update.seen, create.seen]).toEqual([{ partyId: 1, version: 4 }, null]);
    const against = (parties: PlannedParty[], row: PartyImportRow) => changedSincePreview(planPartyRow(new PartyIndex(parties), row, true), row);
    expect(against([party(1, 'Roma', '', { version: 4 })], update)).toBe(false);
    expect(against([party(1, 'Roma', '', { version: 5 })], update)).toBe(true);
    expect(against([], update)).toBe(true);
    expect(against([], create)).toBe(false);
    expect(against([party(9, 'New', '')], create)).toBe(true);
    expect(against([party(1, 'Roma', '', { version: 4 })], { ...update, seen: undefined })).toBe(true);
  });
});

describe('the numbers of one phone field', () => {
  it('splits at a comma, and at a slash, a dash, the Persian word for and or a space only between full numbers', () => {
    const two = ['02188880001', '09121110095'];
    for (const sign of [', ', '، ', '؛', '\n', ' / ', '/', ' - ', '-', ' و ', ' | ', ' ']) expect(phoneNumbersOf(two.join(sign))).toEqual(two);
    for (const one of ['021/77777777', '0912/1111111', '0912-111-1111', '021 - 77777777', '+98 912 111 1111', '0912/111/1111', '۰۹۱۲ ۱۱۱ ۱۱۱۱']) expect(phoneNumbersOf(one)).toEqual([one]);
    expect(phoneNumbersOf('021-77777777 / 0912-1111111')).toEqual(['021-77777777', '0912-1111111']);
    expect(phoneNumbersOf('021، 77777777')).toEqual(['021, 77777777']);
    expect(phoneNumbersOf('-')).toEqual([]);
  });

  it('the key of a number leaves its extension out and keeps its prefix', () => {
    for (const written of ['02177777777/12', '02177777777 داخلی ۱۲', '02177777777, 12', '021/77777777']) expect(numberKey(written)).toBe('2177777777');
    for (const written of ['+98 21 77777777 - 1234', '021 77777777 (داخلی: ۱۲)', '02177777777 داخلی 101 و 102']) expect(numberKey(written)).toBe('2177777777');
    for (const written of ['02177777777 داخلی 101، 102', '+982177777777 داخلي 1234، 1235', '+98 21 77777777-1234', '+98 21 77777777 (1234)', '021 77777777 ext.12']) {
      expect(phoneNumbersOf(written).map(numberKey)).toEqual(['2177777777']);
    }
    for (const written of ['021-4444-4444, 12', '021/4444/4444، 12 و 13', '021-44444444 (101، 102)', '02144444444-101, 102', '02144444444/101، 102', 'دفتر، 02144444444، 12', '021، 44444444، 12', '02144444444-101، دفتر', '021-44444444، دفتر']) expect(phoneNumbersOf(written).map(numberKey)).toEqual(['2144444444']);
    for (const written of ['0912/111/11/11', '+98/912/111/1111', '+98 912 111 11 - 11', '0098-912-1111-111']) expect(numberKey(written)).toBe('9121111111');
    for (const written of ['0086-138-1234-5678', '0044-7911-123-456', '0033-6-12-34-56-78', '+86 138 1234 5678']) expect(numberKey(written)).toBe(numberKey(written.replace(/[- ]/g, '')));
    for (const written of ['0912/1111111', '0912 111 - 1111', '0098-912-111-1111', '0912 - 111 - 1111']) expect(numberKey(written)).toBe('9121111111');
    expect(numberKey('0912')).toBe('0912');
  });
});

describe('the phone field and the contact people after a row', () => {
  const people = [{ id: '1', name: 'Ali', role: 'مدیر', phone: '09121111111', isPrimary: true, email: 'a@b.ir' }, { id: 'excel-2', name: 'Sara', role: '', phone: '02122222222', isPrimary: false }];
  const before = { contactName: 'Ali (مدیر)', phone: '09121111111, 02122222222', contacts: people };
  const after = (now: { contactName?: string; phone?: string }, party = before) => partyContactsAfter(party, { contactName: party.contactName, phone: party.phone, ...now }).map(c => [c.name, c.phone]);

  it('a cell with only some of the numbers changes nothing; new and replaced numbers are taken', () => {
    expect(phoneAfterRow(before, '09121111111')).toBe(before.phone);
    expect(phoneAfterRow(before, '')).toBe(before.phone);
    expect(phoneAfterRow({ phone: '9121111111' }, '09121111111')).toBe('09121111111');
    expect(phoneAfterRow(before, '09121111111, 09123333333')).toBe('09121111111, 09123333333');
    const [row] = plan([{ [NAME]: 'Two', [PHONE]: '09121111111', 'شهر': 'قم' }], [party(1, 'Two', before.phone, { contacts: people })]);
    expect(row.plan).toMatchObject({ changes: [{ label: 'شهر' }], values: { phone: before.phone, contacts: people } });
  });

  it('a field that kept a replaced number takes the one the contact person has', () => {
    const stale = { phone: '09120000000', contacts: [{ id: '1', name: 'Ali', phone: '09121111111', isPrimary: true }] };
    expect(phoneAfterRow(stale, '09121111111')).toBe('09121111111');
  });

  it('several numbers written together are an error, and an unchanged stored cell is not', () => {
    const together = '0912 111 1111 0935 222 2222';
    for (const cell of [together, 'تلفن: 02177777777 همراه: 09121111111', '021 77777777 88888888']) expect(plan([{ [NAME]: 'X', [PHONE]: cell }], [])[0].plan.action).toBe('error');
    for (const cell of ['0098 912 111 1111', '+49 30 12345678 ext 123', '(021) 77777777 داخلی ۱۲', '+98 21 77777777 - 1234', '+982177777777 (داخلی 1234)', '+98 21 77777777 داخلی: 1234', '02177777777 داخلی 101 و 102']) expect(plan([{ [NAME]: 'X', [PHONE]: cell }], [])[0].plan.action).toBe('create');
    // stored with Persian digits, read from the file with Latin ones
    expect(plan([{ [NAME]: 'X', [PHONE]: together, 'شهر': 'قم' }], [party(1, 'X', '۰۹۱۲ ۱۱۱ ۱۱۱۱ ۰۹۳۵ ۲۲۲ ۲۲۲۲')])[0].plan.action).not.toBe('error');
    expect(plan([{ 'شناسه': 1, 'نسخه': 1, [NAME]: 'X', [PHONE]: together, 'شهر': 'قم' }], [party(1, 'X', together)])[0].plan).toMatchObject({ changes: [{ label: 'شهر' }] });
    expect(plan([{ [NAME]: 'X', [PHONE]: together, 'شهر': 'قم' }], [party(1, 'X', together)])[0].plan).toMatchObject({ changes: [{ label: 'شهر' }] });
  });

  it('a very long phone cell is read at once', () => {
    const started = performance.now();
    for (const cell of [`${'1'.repeat(2000)}${' '.repeat(2000)}x`, '1 '.repeat(2500), '1,'.repeat(2500), '/1'.repeat(2500), `02177777777${',12'.repeat(20000)}`]) expect(plan([{ [NAME]: 'X', [PHONE]: cell }], [])[0].plan.action).toBe('error');
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('a changed extension reaches the person who has the number', () => {
    const desk = { ...before, phone: '02144444444 داخلی 5', contacts: [{ ...people[0], phone: '02144444444 داخلی 5' }] };
    expect(after({ phone: '02144444444 داخلی 6' }, desk)).toEqual([['Ali', '02144444444 داخلی 6']]);
    // two people on one line each keep their own extension
    const [five, six] = ['02144444444 داخلی 5', '02144444444 داخلی 6'];
    const line = { ...before, phone: `${five}، ${six}`, contacts: [{ ...people[0], phone: five }, { ...people[1], phone: six }] };
    expect(after({ phone: `${five}, ${six}, 09123333333` }, line)).toEqual([['Ali', five], ['Sara', six], ['', '09123333333']]);
    expect(after({ phone: `${five}, 02144444444 داخلی 7` }, line)).toEqual([['Ali', five], ['Sara', '02144444444 داخلی 7']]);
  });

  it('numbers written together and then apart stay with their person', () => {
    const together = '0912 111 1111 0935 222 2222';
    const one = { ...before, phone: together, contacts: [{ ...people[0], phone: together }] };
    expect(after({ phone: '0912 111 1111, 0935 222 2222' }, one)).toEqual([['Ali', '0912 111 1111, 0935 222 2222']]);
    // the other numbers of that person stay, and a new contact name takes none of them
    const more = { ...one, contacts: [{ ...people[0], phone: `${together}, 02144444444` }] };
    for (const phone of [together, `${together}, 02144444444`]) {
      expect(after({ phone: `0912 111 1111, 0935 222 2222${phone === together ? '' : ', 02144444444'}` }, { ...more, phone })).toEqual([['Ali', '0912 111 1111, 0935 222 2222, 02144444444']]);
    }
    expect(partyContactsAfter({ ...one, contactName: 'Old' }, { contactName: 'Hasan', phone: '0912 111 1111, 0935 222 2222' }).map(c => [c.name, c.phone]))
      .toEqual([['Ali', '0912 111 1111, 0935 222 2222'], ['Hasan', '']]);
  });

  it('of several numbers written together each person gets only their own parts', () => {
    const [together, desk, newDesk] = ['0912 111 1111 0935 222 2222', '02144444444', '02199999999'];
    const two = { ...before, phone: `${together}, ${desk}`, contacts: [{ ...people[0], phone: together }, { ...people[1], phone: desk }] };
    expect(after({ phone: `0912 111 1111, 0935 222 2222, ${newDesk}` }, two)).toEqual([['Ali', '0912 111 1111, 0935 222 2222'], ['Sara', newDesk]]);
    // the parts may come back with another prefix
    for (const [run, parts] of [['+98 912 111 1111 +98 935 222 2222', '09121111111, 09352222222'], ['021 77777777 88888888', '02177777777, 02188888888']]) {
      expect(after({ phone: `${parts}, ${newDesk}` }, { ...two, phone: `${run}, ${desk}`, contacts: [{ ...people[0], phone: run }, two.contacts[1]] })).toEqual([['Ali', parts], ['Sara', newDesk]]);
    }
  });

  it('a number written with other digits before it is written anew at its person', () => {
    for (const [old, now] of [['9121111111', '09121111111'], ['30 12345678', '+49 30 12345678'], ['+86 238 1234 5678', '+86 138 1234 5678']]) {
      expect(after({ phone: now }, { ...before, phone: old, contacts: [{ ...people[0], phone: old }] })).toEqual([['Ali', now]]);
    }
    expect(after({ phone: '02144444444 داخلی 5 و 6' }, { ...before, phone: '02144444444 داخلی 56', contacts: [{ ...people[0], phone: '02144444444 داخلی 56' }] }))
      .toEqual([['Ali', '02144444444 داخلی 5 و 6']]);
  });

  it('extensions of one line are numbers of their own', () => {
    const [five, six, seven, eight] = [5, 6, 7, 8].map(n => `02144444444 داخلی ${n}`);
    const mobile = '09121111111';
    const party = (phone: string, ...phones: string[]) => ({ ...before, phone, contacts: phones.map((p, i) => ({ ...people[i], phone: p })) });
    expect(after({ phone: `${five}, ${six}` }, party(`${five}, ${mobile}`, five, mobile))).toEqual([['Ali', five], ['Sara', six]]);
    expect(after({ phone: `${five}, 09123333333` }, party(`${five}, ${six}`, five))).toEqual([['Ali', five], ['', '09123333333']]);
    expect(after({ phone: `${mobile}, ${seven}, ${eight}` }, party(`${mobile}, ${five}, ${six}`, mobile, `${five}, ${six}`))).toEqual([['Ali', mobile], ['Sara', `${seven}, ${eight}`]]);
    // the same two extensions in the other order change nobody
    expect(after({ phone: `${six}, ${five}` }, party(`${five}, ${six}`, five, six))).toEqual([['Ali', five], ['Sara', six]]);
    expect(phoneAfterRow({ phone: `${five}, ${six}` }, seven)).toBe(seven);
    expect(phoneAfterRow({ phone: `${five}, ${mobile}` }, '02144444444')).toBe(`${five}, ${mobile}`);
  });

  it('the person who had the old value gets the new one, and nobody loses a number', () => {
    expect(after({ phone: '09123333333, 02122222222' })).toEqual([['Ali', '09123333333'], ['Sara', '02122222222']]);
    expect(after({ contactName: 'Reza (مدیر)' })).toEqual([['Reza', '09121111111'], ['Sara', '02122222222']]);
    expect(after({ phone: '09123333333' })).toEqual([['Ali', '09123333333'], ['Sara', '02122222222']]);
    expect(after({ phone: `${before.phone}, 09124444444` })).toEqual([['Ali', '09121111111'], ['Sara', '02122222222'], ['', '09124444444']]);
    expect(after({})).toEqual([['Ali', '09121111111'], ['Sara', '02122222222']]);
  });

  it('one of several numbers on one line is replaced in its place', () => {
    const one = { contactName: 'Ali', phone: '09121111111، 02122222222', contacts: [{ id: '1', name: 'Ali', role: '', phone: '09121111111، 02122222222', isPrimary: true }] };
    expect(after({ phone: '09121111111, 02133333333' }, one as typeof before)).toEqual([['Ali', '09121111111, 02133333333']]);
  });

  it('what no contact person had goes to one new line with an id of its own', () => {
    const moved = { ...before, contactName: 'Old', phone: '09125555555' };
    const lines = partyContactsAfter(moved, { contactName: 'Hasan', phone: '09126666666' });
    expect(lines.map(c => [c.name, c.phone])).toEqual([['Ali', '09121111111'], ['Sara', '02122222222'], ['Hasan', '09126666666']]);
    expect(new Set(lines.map(c => c.id)).size).toBe(3);
  });

  it('a new party gets one line per number, a party without contact people keeps none, and the stored people are not touched', () => {
    expect(newPartyContacts('Ali', '09121111111، 02122222222').map(c => [c.name, c.phone, c.isPrimary])).toEqual([['Ali', '09121111111', true], ['', '02122222222', false]]);
    expect(newPartyContacts('', '')).toEqual([]);
    expect(partyContactsAfter({ contactName: 'A', phone: '0911', contacts: [] }, { contactName: 'B', phone: '0922' })).toEqual([]);
    expect(people[0].phone).toBe('09121111111');
  });
});

describe('a file that comes back after «another party»', () => {
  const PERSON = [{ [NAME]: 'Person', [PHONE]: '09121111111', 'یادداشت': 'VIP' }];
  const shop = party(4, 'Shop', '09121111111');
  it('finds the party again without its shared number, keeps the line about it, and asks nothing', () => {
    const [made] = plan(PERSON, [shop], { 2: { decision: 'separate', partyId: 4 } });
    const saved = party(9, 'Person', '', made.plan.action === 'create' ? made.plan.values : {});
    expect(plan(PERSON, [shop, saved])[0].plan).toMatchObject({ action: 'update', party: { id: 9 }, changes: [] });
    expect(plan([{ ...PERSON[0], 'شهر': 'قم' }], [shop, saved])[0].plan).toMatchObject({ changes: [{ label: 'شهر' }] });
    // once the other party gives the number up, it is this row's own
    expect(plan(PERSON, [party(4, 'Shop', ''), saved])[0].plan).toMatchObject({ values: { phone: '09121111111' } });
  });

  it('a name in another spelling with another number says both', () => {
    const [row] = plan([{ [NAME]: 'علي كريمي', [PHONE]: '09350000000' }], [party(1, 'علی کریمی', '09121111111')]);
    expect(row.plan).toMatchObject({ action: 'ask', by: 'spelling' });
    expect(row.plan.action === 'ask' && row.plan.message).toContain('۰۹۱۲۱۱۱۱۱۱۱');
  });
});
