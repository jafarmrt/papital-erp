import { isSeveralNumbers, numberIdentity, numberKey, onlyDigits, partyPhoneKeys, phoneNumbersOf } from './partyMatch.js';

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
  const file = phoneNumbersOf(cell);
  const contacts = Array.isArray(party.contacts) ? party.contacts as Array<PartyContact | null> : [];
  const known = new Set([party.phone, ...contacts.map(c => c?.phone)].flatMap(field => phoneNumbersOf(field)).map(numberIdentity));
  // a number without its extension says nothing new either
  const lines = partyPhoneKeys(party);
  const isKnown = (number: string) => known.has(numberIdentity(number)) || (numberIdentity(number).endsWith('#') && lines.has(numberKey(number)));
  const nothingNew = file.length < phoneNumbersOf(party.phone).length && file.every(isKnown);
  return file.length === 0 || nothingNew ? text(party.phone) : text(cell);
}

/** Which number of the field before each new number takes the place of; the rest of `added` is new */
function replacements(gone: string[], added: string[], holderOf: (number: string) => PartyContact | undefined): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  // the same line with another extension, when only one is gone and one is new
  for (const old of gone) {
    const key = numberKey(old);
    const same = (numbers: string[]) => numbers.filter(n => numberKey(n) === key);
    if (same(gone).length === 1 && same(added).length === 1) pairs.push([old, same(added)[0]]);
  }
  const open = gone.filter(old => !pairs.some(([paired]) => paired === old));
  const free = added.filter(number => !pairs.some(([, paired]) => paired === number));
  // the others go by their order in the field: by place when as many are new as are gone, else among those a person has
  const samePlaces = open.length === free.length;
  open.filter(old => holderOf(old)).slice(0, free.length).forEach((old, i) => pairs.push([old, free[samePlaces ? open.indexOf(old) : i]]));
  return pairs;
}

/**
 * The contact people after the phone field changed: a replaced number is replaced at the person who had it, and the
 * numbers that belong to nobody are returned. A number that only left the field stays with its person.
 */
function applyPhones(people: PartyContact[], before: string, now: string): string[] {
  const [was, is] = [phoneNumbersOf(before), phoneNumbersOf(now)];
  const identities = (numbers: string[]) => new Set(numbers.map(numberIdentity));
  const holderOf = (number: string) => people.find(c => identities(phoneNumbersOf(c.phone)).has(numberIdentity(number)));
  const [wasIds, isIds] = [identities(was), identities(is)];
  const gone = was.filter(number => !isIds.has(numberIdentity(number)));
  const added = is.filter((number, i) => !wasIds.has(numberIdentity(number)) && is.findIndex(n => numberIdentity(n) === numberIdentity(number)) === i);
  const put = (old: string, numbers: string[]) => {
    const person = holderOf(old);
    if (person) person.phone = phoneNumbersOf(person.phone).flatMap(n => (numberIdentity(n) === numberIdentity(old) ? numbers : [n])).join(', ');
  };
  // the same number with other digits before it («912…» and «0912…», another country) is written anew where it was
  for (const number of is) {
    const held = phoneNumbersOf(holderOf(number)?.phone).find(n => numberIdentity(n) === numberIdentity(number));
    if (held && onlyDigits(held) !== onlyDigits(number) && was.some(old => onlyDigits(old) === onlyDigits(held))) put(held, [number]);
  }
  // several numbers written together at one person are written apart at the same person, often with another prefix
  for (const garbled of gone.filter(old => isSeveralNumbers(old) && holderOf(old))) {
    const parts = added.filter(n => !holderOf(n) && onlyDigits(garbled).includes(numberKey(n).slice(-7)));
    if (parts.length) put(garbled, parts);
  }
  for (const [old, number] of replacements(gone.filter(n => holderOf(n) || !isSeveralNumbers(n)), added.filter(n => !holderOf(n)), holderOf)) put(old, [number]);
  return is.filter(number => !holderOf(number));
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
    const nobodys = applyPhones(inOrder, text(party.phone), text(now.phone));
    const free = named && !text(named.phone) ? named : inOrder.find(c => c.isPrimary && !text(c.phone));
    if (free && !line.name && nobodys.length) free.phone = nobodys.shift();
    line.phone = nobodys.join(', ');
  }

  if (!line.name && !line.phone) return people;
  const ids = new Set(people.map(c => c.id));
  const id = Array.from({ length: people.length + 1 }, (_v, i) => `excel-${i + 1}`).find(candidate => !ids.has(candidate));
  return [...people, { id, name: line.name, role: '', phone: line.phone, isPrimary: false }];
}
