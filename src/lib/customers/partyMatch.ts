import { formatPersianPhone } from '../../utils/cardValidation.js';
import { toLatinDigits } from '../numericInput.js';
import { phoneMatchKey } from '../search/phoneKey.js';
import { compactSearchText } from '../search/searchText.js';

/**
 * Full review fixes, package 5: one rule for «is this the same party?», shared by the server and the browser.
 *
 * A name or a phone alone is not proof of identity: an office phone is shared by several people, and two people can have
 * the same name. So:
 * - name and phone both match, or the name matches and one side has no phone to disagree with: the same party;
 * - only the phone matches (another name), the name matches with another phone, or the name differs only in its spelling
 *   (Arabic letters, spaces, half-spaces): a person decides, nothing is guessed;
 * - the name belongs to one party and the phone to another, or several parties fit: none of them, the source is corrected.
 *
 * The WooCommerce order path keeps the owner's own rule (TD-703: an order's phone names its buyer, and a namesake with
 * another phone becomes a new party with a distinct name, `namesakeCustomerName`), which a person cannot be asked about.
 */
export interface PartyIdentity {
  id: number;
  name: string;
  phone?: string | null;
  contacts?: unknown;
}

export type PartyMatch<P> =
  | { kind: 'new' }
  | { kind: 'same'; party: P; by: 'name_phone' | 'name' }
  | { kind: 'ask'; party: P; by: PartyQuestion }
  | { kind: 'conflict'; nameParty: P; phoneParty: P }
  | { kind: 'ambiguous'; parties: P[] };

/** What alone pointed to the party: its phone, its name (with another phone), or a name spelled almost the same */
export type PartyQuestion = 'phone' | 'name' | 'spelling';

/** The key of the unique index on live party names (TD-420): `lower(btrim(name))` */
export function customerNameKey(name: string | null | undefined): string {
  return String(name ?? '').trim().toLowerCase();
}

/** The distinct name of a party whose name another party already has: «name (phone)», with the first number of the field */
export function namesakeCustomerName(name: string, phone: string): string {
  const [number = phone] = phoneNumbersOf(phone);
  return `${name.trim()} (${formatPersianPhone(number) || number.trim()})`;
}

/** A part of a phone field with fewer digits than this is a prefix or an extension, not a number of its own */
const OWN_NUMBER_MIN_DIGITS = 7;
const digitsIn = (text: string): number => phoneMatchKey(text).length;
/** Weaker signs than a comma, strongest first: each one also stands inside one number («021-7777 7777», «0912/1111111») */
const WEAK_SEPARATORS = [/\//, /\|/, /\s+و\s+/, /\s+[-–—]\s+/, /[-–—]/, /\s+/];
const EXTENSION_WORD = /\(? ?(?:داخل[یي]|ext(?![a-z]))/i;
/** «/12», « - 12», «(12)» at the end of a number */
const EXTENSION_TAIL = /( ?[/(]| ?[-–—]) ?\d{1,6}(?: ?(?:و|,) ?\d{1,6})* ?\)?$/;
const SHORT_NUMBERS = /^\D*\d{1,6}(?:\D+\d{1,6})*\D*$/;
/** Whole with its area code: «+98 21 77777777», «021 77777777», «0912 111 1111» */
const WHOLE_IRANIAN = /^(?:0098|98|0(?!0))\d{10}$/;
/** The digits of a number, in Latin */
export const onlyDigits = (text: string): string => toLatinDigits(text).replace(/\D/g, '');

/** A number in Latin digits, and the extension written after it */
function numberParts(number: string): { main: string; extension: string } {
  const text = toLatinDigits(number).replace(/\s+/g, ' ').trim();
  const cut = (at: number) => ({ main: text.slice(0, at), extension: (text.slice(at).match(/\d+/g) ?? []).join(',') });
  const word = text.search(EXTENSION_WORD);
  if (word > 0 && digitsIn(text.slice(0, word)) >= OWN_NUMBER_MIN_DIGITS && SHORT_NUMBERS.test(text.slice(word))) return cut(word);
  // a comma after a whole number stands inside no number («021-4444-4444, 12»), and more extensions may stand before it («…-101, 102»)
  const comma = [...text.matchAll(/,/g)].map(match => match.index).find(at => digitsIn(text.slice(0, at)) > OWN_NUMBER_MIN_DIGITS);
  const afterComma = comma === undefined ? '' : text.slice(comma);
  // a word alone after the comma («021-44444444, دفتر») is a label, no part of the number
  if (comma !== undefined && (SHORT_NUMBERS.test(afterComma) || !/\d/.test(afterComma))) {
    const before = numberParts(text.slice(0, comma));
    return { main: before.main, extension: [before.extension, cut(comma).extension].filter(Boolean).join(',') };
  }
  const tail = EXTENSION_TAIL.exec(text);
  if (tail) {
    const main = text.slice(0, tail.index);
    const sign = tail[1];
    // a sign that also stands inside one number («0912/111/11/11», «0912-111-11-11») starts an extension only after a whole one
    const inside = !sign.includes('/') || main.includes('/');
    const whole = WHOLE_IRANIAN.test(onlyDigits(main))
      || (/^ [-–—]$/.test(sign) && onlyDigits(main).replace(/^0*(?:98)?/, '').length >= 10)
      || (!inside && digitsIn(main) > OWN_NUMBER_MIN_DIGITS);
    if (whole) return cut(tail.index);
  }
  return { main: text, extension: '' };
}

/** Splits at a weaker sign only when every part is a full number */
function splitWeak(text: string, separators: readonly RegExp[] = WEAK_SEPARATORS): string[] {
  const [separator, ...rest] = separators;
  if (!separator) return [text];
  const parts = text.split(separator).map(part => part.trim()).filter(Boolean);
  if (parts.length > 1 && parts.every(part => digitsIn(part) >= OWN_NUMBER_MIN_DIGITS)) return parts.flatMap(part => splitWeak(part, separators));
  return splitWeak(text, rest);
}

/**
 * The numbers a phone field holds, as written: the party form joins the numbers of its contact people («0912…, 021…»), and
 * a file may write them with «/», «-», «و» or a space. A short part is the prefix or the extension of its neighbour.
 */
export function phoneNumbersOf(phone: string | null | undefined): string[] {
  const numbers: string[] = [];
  for (const part of String(phone ?? '').split(/[,،;؛\n]+/).map(text => text.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    const last = numbers.at(-1);
    if (last !== undefined && Math.min(digitsIn(part), digitsIn(last)) < OWN_NUMBER_MIN_DIGITS) numbers[numbers.length - 1] = `${last}, ${part}`;
    else numbers.push(...splitWeak(part));
  }
  return numbers.filter(number => digitsIn(number) > 0);
}

/** The match key of one number, without its extension */
export function numberKey(number: string): string {
  return phoneMatchKey(numberParts(number).main);
}

/** The longest international number has 15 digits; more is several numbers written together, which nothing tells apart */
const NUMBER_MAX_DIGITS = 15;

const isSeveral = (main: string): boolean => onlyDigits(main).replace(/^0+/, '').length > NUMBER_MAX_DIGITS;
export const isSeveralNumbers = (number: string): boolean => isSeveral(numberParts(number).main);

/** The part of a phone field that cannot be read as one number, or null */
export function unreadableNumber(phone: string): string | null {
  return phoneNumbersOf(phone).find(isSeveralNumbers) ?? null;
}

/** One number told apart from another extension of the same line, and from several numbers written together that end in it */
export function numberIdentity(number: string): string {
  const { main, extension } = numberParts(number);
  return `${isSeveral(main) ? onlyDigits(main) : phoneMatchKey(main)}#${extension}`;
}

/**
 * Match keys of every number a party has: its phone field and its contact people. The key of the whole field, the one the
 * other phone checks compare (`phoneMatchKeySql`), is always among them.
 */
export function partyPhoneKeys(party: Pick<PartyIdentity, 'phone' | 'contacts'>): Set<string> {
  const contacts = Array.isArray(party.contacts) ? party.contacts as Array<{ phone?: unknown } | null> : [];
  const fields = [party.phone, ...contacts.map(c => c?.phone)].map(field => String(field ?? ''));
  return new Set(fields.flatMap(field => [...phoneNumbersOf(field).map(numberKey), phoneMatchKey(field)]).filter(Boolean));
}

/** Every number of a party as written, once: those of the phone field, then those only a contact person has */
export function partyNumbersOf(party: Pick<PartyIdentity, 'phone' | 'contacts'>): string[] {
  const contacts = Array.isArray(party.contacts) ? party.contacts as Array<{ phone?: unknown } | null> : [];
  const field = phoneNumbersOf(party.phone);
  const people = contacts.flatMap(c => phoneNumbersOf(String(c?.phone ?? ''))).filter(number => digitsIn(number) >= OWN_NUMBER_MIN_DIGITS);
  const seen = new Set<string>();
  return [...field, ...people].filter(number => !seen.has(numberIdentity(number)) && seen.add(numberIdentity(number)));
}

/** Two sets of numbers disagree when both have one and none is common */
function phonesDisagree(a: Set<string>, b: Set<string>): boolean {
  return a.size > 0 && b.size > 0 && ![...a].some(key => b.has(key));
}

/**
 * Which party `who` is. `found` holds the live parties with this very name, with a name spelled almost the same, and with
 * any of these numbers, each list with the lowest id first.
 */
export function matchParty<P extends PartyIdentity>(
  who: { name: string; phone?: string | null },
  found: { byName: readonly P[]; bySpelling?: readonly P[]; byPhone: readonly P[] },
): PartyMatch<P> {
  const { byName, byPhone } = found;
  const named = byName.length ? byName : found.bySpelling ?? [];
  const holdsPhone = named.filter(party => byPhone.some(holder => holder.id === party.id));
  if (holdsPhone.length === 1) return { kind: 'same', party: holdsPhone[0], by: 'name_phone' };
  if (holdsPhone.length > 1) return { kind: 'ambiguous', parties: holdsPhone };
  // the party that «another party with this name» made before: its name carries the number
  const distinctNames = new Set(phoneNumbersOf(who.phone).map(number => customerNameKey(namesakeCustomerName(who.name, number))));
  const twin = byPhone.find(party => distinctNames.has(customerNameKey(party.name)));
  if (twin) return { kind: 'same', party: twin, by: 'name_phone' };

  if (named.length && byPhone.length) return { kind: 'conflict', nameParty: named[0], phoneParty: byPhone[0] };
  if (byPhone.length) return { kind: 'ask', party: byPhone[0], by: 'phone' };
  if (byName.length > 1) return { kind: 'ambiguous', parties: [...byName] };
  if (byName.length === 1) {
    return phonesDisagree(partyPhoneKeys(who), partyPhoneKeys(byName[0])) ? { kind: 'ask', party: byName[0], by: 'name' } : { kind: 'same', party: byName[0], by: 'name' };
  }
  return named.length ? { kind: 'ask', party: named[0], by: 'spelling' } : { kind: 'new' };
}

/** Saved parties by id; then those a file is still to make, which the preview numbers below zero by their row */
const fileOrder = (a: number, b: number): number => (a > 0 && b > 0 ? a - b : a > 0 ? -1 : b > 0 ? 1 : b - a);

/**
 * Live parties by id, name and phone, kept right while rows are applied one after another: a party that takes a new name
 * or phone leaves its old keys. Every list is in id order, however the parties were read, so the window and the server
 * name the same party.
 */
export class PartyIndex<P extends PartyIdentity> {
  private readonly ids = new Map<number, P>();
  private readonly names = new Map<string, number[]>();
  private readonly spellings = new Map<string, number[]>();
  private readonly phones = new Map<string, number[]>();

  constructor(parties: readonly P[]) {
    for (const party of parties) this.set(party);
  }

  private keysOf(party: P): Array<[Map<string, number[]>, string]> {
    return [
      [this.names, customerNameKey(party.name)], [this.spellings, compactSearchText(party.name)],
      ...[...partyPhoneKeys(party)].map((key): [Map<string, number[]>, string] => [this.phones, key]),
    ];
  }

  private read(map: Map<string, number[]>, keys: Iterable<string>): P[] {
    const ids = new Set([...keys].flatMap(key => map.get(key) ?? []));
    return [...ids].flatMap(id => this.ids.get(id) ?? []);
  }

  private dropKeys(party: P): void {
    for (const [map, key] of this.keysOf(party)) {
      const rest = (map.get(key) ?? []).filter(id => id !== party.id);
      if (rest.length) map.set(key, rest);
      else map.delete(key);
    }
  }

  set(party: P): void {
    const before = this.ids.get(party.id);
    if (before) this.dropKeys(before);
    this.ids.set(party.id, party);
    for (const [map, key] of this.keysOf(party)) if (key) map.set(key, [...(map.get(key) ?? []), party.id].sort(fileOrder));
  }

  remove(id: number): void {
    const party = this.ids.get(id);
    if (!party) return;
    this.dropKeys(party);
    this.ids.delete(id);
  }

  all(): P[] {
    return [...this.ids.values()];
  }

  byId(id: number): P | undefined {
    return this.ids.get(id);
  }

  /** The parties with this name (the key of the unique index), lowest id first */
  byName(name: string): P[] {
    return this.read(this.names, [customerNameKey(name)]);
  }

  /** The parties whose name differs from this one only in its spelling, or not at all */
  bySpelling(name: string): P[] {
    return this.read(this.spellings, [compactSearchText(name)]);
  }

  /** The parties that have any number of this field, the owners of its first number first */
  byPhone(phone: string | null | undefined): P[] {
    return this.read(this.phones, partyPhoneKeys({ phone }));
  }

  match(who: { name: string; phone?: string | null }): PartyMatch<P> {
    return matchParty(who, {
      byName: this.byName(who.name), bySpelling: this.bySpelling(who.name), byPhone: this.byPhone(who.phone),
    });
  }
}
