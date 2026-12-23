import { toPersianDigits } from '../../utils/persianNumber.js';
import { namesakeCustomerName, numberKey, phoneNumbersOf, type PartyIdentity, type PartyIndex } from './partyMatch.js';

/** The line a new party's notes get for a number that stays with another party (TD-419) */
export const SHARED_NUMBER_NOTE = 'تلفن مشترک با ';

export const sharedNumberLines = (party: { notes?: string | null }): string[] =>
  String(party.notes ?? '').trim().split('\n').filter(line => line.startsWith(SHARED_NUMBER_NOTE));

/** The numbers this party uses but another one holds, by its own notes, and their match keys */
export const sharedNumbers = (party: { notes?: string | null }): string[] =>
  sharedNumberLines(party).map(line => line.slice(line.lastIndexOf(':') + 1).trim());
export const sharedNumberKeys = (party: { notes?: string | null }): Set<string> => new Set(sharedNumbers(party).map(numberKey));

/**
 * The phone field without the numbers that this party's own notes leave with another party, so the row or the sales file
 * that made it as a separate party finds it again.
 */
export function withoutSharedNumbers<P extends PartyIdentity & { notes?: string | null }>(index: PartyIndex<P>, party: P, phone: string): string {
  const shared = sharedNumberKeys(party);
  if (shared.size === 0) return phone;
  const numbers = phoneNumbersOf(phone);
  const own = numbers.filter(number => !shared.has(numberKey(number)) || !index.byPhone(number).some(p => p.id !== party.id));
  return own.length === numbers.length ? phone : own.join(', ');
}

export interface SeparateParty {
  name: string;
  phone: string;
  /** one line for each number that stays with its party */
  noteLines: string[];
  /** the parties that keep a number */
  owners: string[];
  /** the name is taken and cannot be told apart, so the user writes another */
  takenName?: string;
}

/**
 * A person said this is another party than the one its name or phone points to: a taken name gets the phone beside it, and a
 * number that another party holds stays there and goes to the notes (two live parties never hold one phone or one name).
 */
export function separateParty<P extends PartyIdentity>(index: PartyIndex<P>, who: { name: string; phone: string }): SeparateParty {
  const namesake = index.byName(who.name).length > 0;
  const name = namesake && phoneNumbersOf(who.phone).length ? namesakeCustomerName(who.name, who.phone) : who.name;
  const numbers = phoneNumbersOf(who.phone).map(number => ({ number, owner: index.byPhone(number).at(0) }));
  const shared = numbers.flatMap(({ number, owner }) => (owner ? [{ number, owner }] : []));
  return {
    name,
    phone: shared.length ? numbers.filter(({ owner }) => !owner).map(({ number }) => number).join(', ') : who.phone,
    noteLines: shared.map(({ number, owner }) => `${SHARED_NUMBER_NOTE}«${owner.name}»: ${toPersianDigits(number)}`),
    owners: [...new Set(shared.map(({ owner }) => owner.name))],
    ...(index.byName(name).length ? { takenName: name } : {}),
  };
}
