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

const peopleOf = (contacts: unknown): PartyContact[] => (Array.isArray(contacts) ? contacts as Array<PartyContact | null> : []).flatMap(c => (c ? [c] : []));
/** The numbers of a phone field that none of these people has */
const numbersWithoutPerson = (phone: string | null | undefined, people: readonly PartyContact[]): string[] => {
  // read apart and joined: an extension kept as a person's own phone is part of the number before it in the field
  const held = new Set([...people.flatMap(c => phoneNumbersOf(c.phone)), ...phoneNumbersOf(people.map(c => text(c.phone)).join(', '))].map(numberIdentity));
  return phoneNumbersOf(phone).filter(number => !held.has(numberIdentity(number)));
};

/**
 * Full review fixes, package 8: the contact lines the party form opens with. A number that only the phone field holds gets a
 * line of its own, and a contact name that only its field holds goes to the person without a name (the primary one first) or
 * to its own line, so the form shows all the party has and nothing is lost or kept unseen when it is saved.
 */
export function partyFormContacts(party: { contactName?: string | null; phone?: string | null; contacts?: unknown }): PartyContact[] {
  const saved = peopleOf(party.contacts);
  if (saved.length === 0) {
    const [first = '', ...others] = phoneNumbersOf(party.phone);
    return [{ id: '1', name: text(party.contactName), phone: first, isPrimary: true }, ...others.map((phone, i) => ({ id: String(i + 2), phone, isPrimary: false }))];
  }
  const ids = new Set(saved.map(c => c.id));
  const contactName = text(party.contactName);
  const isShown = contactName === '' || saved.some(c => [text(c.name), `${text(c.name)} (${text(c.role)})`.trim()].includes(contactName));
  const nameless = isShown ? undefined : saved.find(c => c.isPrimary && !text(c.name)) ?? saved.find(c => !text(c.name));
  const people = saved.map(c => (c === nameless ? { ...c, name: contactName } : c));
  if (!isShown && !nameless) people.push({ id: ids.has('contact-name') ? 'contact-name-' : 'contact-name', name: contactName, phone: '', isPrimary: false });
  return [...people, ...numbersWithoutPerson(party.phone, people).map((phone, i) => {
    let id = `phone-${i + 1}`;
    while (ids.has(id)) id = `${id}-`;
    return { id, phone, isPrimary: false };
  })];
}

const CONTACT_NAME_MAX = 100;

/**
 * The contact name and the phone field that say what the contact people say: the primary person («name (role)») and every
 * number once. A name the field already has in either form stays as written.
 */
export function partyFieldsOfContacts(contacts: unknown, currentName?: string | null): { contactName: string; phone: string } {
  const people = peopleOf(contacts);
  const primary = people.find(c => c.isPrimary && text(c.name)) ?? people.find(c => text(c.name));
  const [name, role] = [text(primary?.name), text(primary?.role)];
  const withRole = role ? `${name} (${role})` : name;
  const spellings = [name, withRole];
  const numbers = new Map<string, string>();
  for (const number of people.flatMap(c => phoneNumbersOf(c.phone))) if (!numbers.has(numberIdentity(number))) numbers.set(numberIdentity(number), number);
  return {
    contactName: name && spellings.includes(text(currentName)) ? text(currentName) : withRole.length > CONTACT_NAME_MAX ? name : withRole,
    phone: [...numbers.values()].join(', '),
  };
}

/**
 * The contact name and the phone field after an edit follow the contact people it sends: the duplicate check, the orders
 * and the sales files read the fields, the list and the call links read the people. A number that only the field had is
 * kept, because whoever sent the people alone never saw it. An edit without the people leaves them as they are (TD-975).
 */
export function partyContactFieldsAfter(
  party: { contactName?: string | null; phone?: string | null; contacts?: unknown },
  sent: { contactName?: string; phone?: string; contacts?: readonly PartyContact[] },
): { contactName: string; phone: string; contacts: PartyContact[] } {
  const now = { contactName: text(sent.contactName ?? party.contactName), phone: text(sent.phone ?? party.phone) };
  if (sent.contacts === undefined) {
    const people = peopleOf(party.contacts);
    const fields = partyFieldsOfContacts(people, party.contactName);
    // an emptied field reads the people again, who still have it
    return { contactName: now.contactName || fields.contactName, phone: now.phone || fields.phone, contacts: people };
  }

  const contacts = [...sent.contacts];
  const before = peopleOf(party.contacts);
  const fields = partyFieldsOfContacts(contacts, party.contactName);
  const unseen = numbersWithoutPerson(party.phone, [...before, ...contacts]);
  const hadName = before.some(c => text(c.name));
  return {
    contactName: sent.contactName !== undefined ? now.contactName || fields.contactName : fields.contactName || (hadName ? '' : now.contactName),
    phone: sent.phone !== undefined ? now.phone || fields.phone : [fields.phone, ...unseen].filter(Boolean).join(', ') || (before.length ? '' : now.phone),
    contacts,
  };
}
