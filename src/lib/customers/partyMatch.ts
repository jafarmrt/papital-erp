import { formatPersianPhone } from '../../utils/cardValidation.js';
import { phoneMatchKey } from '../search/phoneKey.js';

/**
 * Full review fixes, package 5: one rule for «is this the same party?», shared by the server and the browser.
 *
 * A name or a phone alone is not proof of identity: an office phone is shared by several people, and two people can have
 * the same name. So:
 * - name and phone both match, or the name matches and one side has no phone to disagree with: the same party;
 * - only the phone matches (another name), or the name matches with another phone: a person decides, nothing is guessed;
 * - the name belongs to one party and the phone to another: neither, the source has to be corrected.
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
  | { kind: 'ask'; party: P; by: 'phone' | 'name' }
  | { kind: 'conflict'; nameParty: P; phoneParty: P };

/** The key of the unique index on live party names (TD-420): `lower(btrim(name))` */
export function customerNameKey(name: string | null | undefined): string {
  return String(name ?? '').trim().toLowerCase();
}

/** The distinct name of a party whose name another party already has: «name (phone)» */
export function namesakeCustomerName(name: string, phone: string): string {
  return `${name.trim()} (${formatPersianPhone(phone) || phone.trim()})`;
}

/** Match keys of every number a party has: its phone field (which may hold several numbers) and its contact people */
export function partyPhoneKeys(party: Pick<PartyIdentity, 'phone' | 'contacts'>): Set<string> {
  const contacts = Array.isArray(party.contacts) ? party.contacts as Array<{ phone?: unknown } | null> : [];
  const numbers = [...String(party.phone ?? '').split(/[,،;؛/\n]+/), ...contacts.map(c => c?.phone)];
  return new Set([phoneMatchKey(party.phone), ...numbers.map(phoneMatchKey)].filter(Boolean));
}

/** Two sets of numbers disagree when both have one and none is common */
function phonesDisagree(a: Set<string>, b: Set<string>): boolean {
  return a.size > 0 && b.size > 0 && ![...a].some(key => b.has(key));
}

export function matchParty<P extends PartyIdentity>(
  who: { name: string; phone?: string | null },
  found: { byName?: P; byPhone?: P },
): PartyMatch<P> {
  const { byName, byPhone } = found;
  // Older data may hold one number on two parties: the name then says which of them the row is
  const holdsPhone = byName !== undefined && partyPhoneKeys(byName).has(phoneMatchKey(who.phone));
  if (byName && byPhone && byName.id !== byPhone.id && !holdsPhone) return { kind: 'conflict', nameParty: byName, phoneParty: byPhone };
  if (byName) {
    if (phonesDisagree(partyPhoneKeys(who), partyPhoneKeys(byName))) return { kind: 'ask', party: byName, by: 'name' };
    return { kind: 'same', party: byName, by: holdsPhone ? 'name_phone' : 'name' };
  }
  return byPhone ? { kind: 'ask', party: byPhone, by: 'phone' } : { kind: 'new' };
}

/**
 * Live parties by id, name and phone, kept right while rows are applied one after another: a party that takes a new name
 * or phone leaves its old keys. The first party (lowest id) holds a key that two parties have.
 */
export class PartyIndex<P extends PartyIdentity> {
  private readonly ids = new Map<number, P>();
  private readonly names = new Map<string, number[]>();
  private readonly phones = new Map<string, number[]>();

  constructor(parties: readonly P[]) {
    for (const party of parties) this.set(party);
  }

  private static add(map: Map<string, number[]>, key: string, id: number): void {
    if (key) map.set(key, [...(map.get(key) ?? []), id]);
  }

  private static drop(map: Map<string, number[]>, key: string, id: number): void {
    const rest = (map.get(key) ?? []).filter(other => other !== id);
    if (rest.length) map.set(key, rest);
    else map.delete(key);
  }

  set(party: P): void {
    const before = this.ids.get(party.id);
    if (before) {
      PartyIndex.drop(this.names, customerNameKey(before.name), party.id);
      PartyIndex.drop(this.phones, phoneMatchKey(before.phone), party.id);
    }
    this.ids.set(party.id, party);
    PartyIndex.add(this.names, customerNameKey(party.name), party.id);
    PartyIndex.add(this.phones, phoneMatchKey(party.phone), party.id);
  }

  byId(id: number): P | undefined {
    return this.ids.get(id);
  }

  byName(name: string): P | undefined {
    const [id] = this.names.get(customerNameKey(name)) ?? [];
    return id === undefined ? undefined : this.ids.get(id);
  }

  byPhone(phone: string | null | undefined): P | undefined {
    const [id] = this.phones.get(phoneMatchKey(phone)) ?? [];
    return id === undefined ? undefined : this.ids.get(id);
  }

  match(who: { name: string; phone?: string | null }): PartyMatch<P> {
    return matchParty(who, { byName: this.byName(who.name), byPhone: this.byPhone(who.phone) });
  }
}
