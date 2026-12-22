import { formatPersianPhone } from '../../utils/cardValidation.js';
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

/** A part of a phone field with fewer digits than this is an extension, not a number of its own */
const OWN_NUMBER_MIN_DIGITS = 7;

/** The numbers a phone field holds, as written («0912…, 021…»: the party form joins the numbers of its contact people) */
export function phoneNumbersOf(phone: string | null | undefined): string[] {
  const parts = String(phone ?? '').split(/[,،;؛/\n]+/).map(part => part.trim()).filter(Boolean);
  const numbers = parts.filter(part => phoneMatchKey(part).length >= OWN_NUMBER_MIN_DIGITS);
  return numbers.length ? numbers : parts.slice(0, 1).filter(part => phoneMatchKey(part) !== '');
}

/**
 * Match keys of every number a party has: its phone field and its contact people. The key of the whole field, the one the
 * other phone checks compare (`phoneMatchKeySql`), is always among them.
 */
export function partyPhoneKeys(party: Pick<PartyIdentity, 'phone' | 'contacts'>): Set<string> {
  const contacts = Array.isArray(party.contacts) ? party.contacts as Array<{ phone?: unknown } | null> : [];
  const numbers = [party.phone, ...contacts.map(c => c?.phone)].flatMap(field => [...phoneNumbersOf(String(field ?? '')), field]);
  return new Set(numbers.map(phoneMatchKey).filter(Boolean));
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

  set(party: P): void {
    const before = this.ids.get(party.id);
    for (const [map, key] of before ? this.keysOf(before) : []) {
      const rest = (map.get(key) ?? []).filter(id => id !== party.id);
      if (rest.length) map.set(key, rest);
      else map.delete(key);
    }
    this.ids.set(party.id, party);
    for (const [map, key] of this.keysOf(party)) if (key) map.set(key, [...(map.get(key) ?? []), party.id].sort(fileOrder));
  }

  byId(id: number): P | undefined {
    return this.ids.get(id);
  }

  /** The parties with this name (the key of the unique index), lowest id first */
  byName(name: string): P[] {
    return this.read(this.names, [customerNameKey(name)]);
  }

  /** The parties that have any number of this field, the owners of its first number first */
  byPhone(phone: string | null | undefined): P[] {
    return this.read(this.phones, partyPhoneKeys({ phone }));
  }

  match(who: { name: string; phone?: string | null }): PartyMatch<P> {
    return matchParty(who, {
      byName: this.byName(who.name), bySpelling: this.read(this.spellings, [compactSearchText(who.name)]), byPhone: this.byPhone(who.phone),
    });
  }
}
