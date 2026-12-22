import { partyPhoneKeys, phoneNumbersOf } from './partyMatch.js';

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

/**
 * Full review fixes, package 5: the contact people of a party after its contact name or phone field changed. The party
 * list, the form and the call links read the contact people whenever there are any, so a new number that reached only the
 * phone field was never seen. The person who had the replaced name or number gets the new one; a number nobody had goes to
 * a person without one, else to a new line. A party without contact people keeps none: the screens then read its fields.
 */
export function partyContactsAfter(
  party: { contactName?: string | null; phone?: string | null; contacts?: unknown }, now: { contactName?: string; phone?: string },
): PartyContact[] {
  const people = (Array.isArray(party.contacts) ? party.contacts as Array<PartyContact | null> : []).flatMap(c => (c ? [{ ...c }] : []));
  if (people.length === 0) return people;
  // the primary person first, so a changed value goes to them before the others
  const inOrder = [...people].sort((a, b) => Number(b.isPrimary ?? false) - Number(a.isPrimary ?? false));
  const add = (person: PartyContact) => { people.push({ id: `excel-${people.length + 1}`, name: '', role: '', phone: '', isPrimary: false, ...person }); };

  const [nameBefore, nameNow] = [text(party.contactName), text(now.contactName)];
  if (nameNow && nameNow !== nameBefore) {
    // the form writes the primary person into the field as «name (role)»
    const holder = inOrder.find(c => text(c.name) !== '' && [text(c.name), `${text(c.name)} (${text(c.role)})`].includes(nameBefore)) ?? inOrder.find(c => !text(c.name));
    const suffix = ` (${text(holder?.role)})`;
    const name = holder && nameNow.endsWith(suffix) ? nameNow.slice(0, -suffix.length) : nameNow;
    if (holder) holder.name = name;
    else add({ name });
  }

  const [keysBefore, keysNow] = [partyPhoneKeys({ phone: party.phone }), partyPhoneKeys({ phone: now.phone })];
  const holds = (person: PartyContact, keys: Set<string>) => [...partyPhoneKeys({ phone: person.phone })].some(key => keys.has(key));
  if (text(now.phone) && text(now.phone) !== text(party.phone)) {
    const held = partyPhoneKeys({ contacts: people });
    const fresh = phoneNumbersOf(now.phone).filter(number => ![...partyPhoneKeys({ phone: number })].some(key => held.has(key)));
    const replaced = inOrder.filter(person => holds(person, keysBefore) && !holds(person, keysNow));
    for (const person of replaced) person.phone = fresh.shift() ?? '';
    for (const person of inOrder) if (!text(person.phone) && fresh.length) person.phone = fresh.shift();
    for (const phone of fresh) add({ phone });
  }
  return people;
}
