import { numberKey, partyPhoneKeys, phoneNumbersOf } from './partyMatch.js';

/** One contact person of a party (`customers.contacts`) */
export interface PartyContact {
  id?: string;
  name?: string;
  role?: string;
  phone?: string;
  email?: string;
  isPrimary?: boolean;
}

const text = (value: unknown): string => String(value ?? '').trim();
const keysOf = (field: string | null | undefined): string[] => phoneNumbersOf(field).map(numberKey);

/** The contact people of a party made from a file: the first number is the contact person's, each other one has a line */
export function newPartyContacts(contactName: string, phone: string): PartyContact[] {
  const [first = '', ...others] = phoneNumbersOf(phone);
  if (!contactName && !first) return [];
  return [
    { id: '1', name: contactName, role: contactName ? 'رابط اصلی' : '', phone: first, isPrimary: true },
    ...others.map((number, i) => ({ id: String(i + 2), name: '', role: '', phone: number, isPrimary: false })),
  ];
}

/**
 * The phone field after a row. A cell with fewer numbers than the field, all of them the party's own, says nothing new: a
 * file with one number per party never drops the others. Any other filled cell is taken as the file has it.
 */
export function phoneAfterRow(party: { phone?: string | null; contacts?: unknown }, cell: string): string {
  const file = keysOf(cell);
  const known = partyPhoneKeys(party);
  const nothingNew = file.length < keysOf(party.phone).length && file.every(key => known.has(key));
  return file.length === 0 || nothingNew ? text(party.phone) : text(cell);
}

/**
 * The contact people after the contact name or the phone field changed. The party list, the form and the call links read
 * the contact people whenever there are any, so a new number that reached only the phone field was never seen. The person
 * who had the replaced name or number gets the new one; what nobody had goes to one new line, and nobody loses a number.
 * A party without contact people keeps none: the screens then read its fields.
 */
export function partyContactsAfter(
  party: { contactName?: string | null; phone?: string | null; contacts?: unknown }, now: { contactName?: string; phone?: string },
): PartyContact[] {
  const people = (Array.isArray(party.contacts) ? party.contacts as Array<PartyContact | null> : []).flatMap(c => (c ? [{ ...c }] : []));
  if (people.length === 0) return people;
  // the primary person first, so a new value goes to them before the others
  const inOrder = [...people].sort((a, b) => Number(b.isPrimary ?? false) - Number(a.isPrimary ?? false));
  const line = { name: '', phone: '' };

  const [nameBefore, nameNow] = [text(party.contactName), text(now.contactName)];
  let named = inOrder.find(c => text(c.name) !== '' && [text(c.name), `${text(c.name)} (${text(c.role)})`].includes(nameBefore));
  if (nameNow && nameNow !== nameBefore) {
    named ??= inOrder.find(c => !text(c.name));
    // the form writes the primary person into the field as «name (role)»
    const role = ` (${text(named?.role)})`;
    if (named) named.name = nameNow.endsWith(role) ? nameNow.slice(0, -role.length) : nameNow;
    else line.name = nameNow;
  }

  if (text(now.phone) && text(now.phone) !== text(party.phone)) {
    const [before, after, held] = [keysOf(party.phone), keysOf(now.phone), partyPhoneKeys({ contacts: people })];
    const rewrite = (key: string, number: string) => {
      const person = inOrder.find(c => keysOf(c.phone).includes(key));
      if (person) person.phone = phoneNumbersOf(person.phone).map(old => (numberKey(old) === key ? number : old)).join(', ');
      return person !== undefined;
    };
    // the same number in another writing (its extension) reaches its person too
    for (const number of phoneNumbersOf(now.phone)) if (held.has(numberKey(number))) rewrite(numberKey(number), number);
    const added = phoneNumbersOf(now.phone).filter(number => !held.has(numberKey(number)));
    for (const gone of before.filter(key => !after.includes(key))) if (added.length && rewrite(gone, added[0])) added.shift();
    const free = named && !text(named.phone) ? named : inOrder.find(c => c.isPrimary && !text(c.phone));
    if (free && !line.name && added.length) free.phone = added.shift();
    line.phone = added.join(', ');
  }

  if (!line.name && !line.phone) return people;
  const ids = new Set(people.map(c => c.id));
  const id = Array.from({ length: people.length + 1 }, (_v, i) => `excel-${i + 1}`).find(candidate => !ids.has(candidate));
  return [...people, { id, name: line.name, role: '', phone: line.phone, isPrimary: false }];
}
