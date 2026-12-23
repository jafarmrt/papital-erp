import { toPersianDigits } from '../../utils/persianNumber.js';
import { namesakeCustomerName, partyNumbersOf, partyPhoneKeys, phoneNumbersOf } from './partyMatch.js';
import { sharedNumberKeys } from './separateParty.js';
import { compactSearchText } from '../search/searchText.js';

/**
 * Full review fixes, package 8: which party a sales file belongs to, read by the server and the browser.
 *
 * A name or a phone alone never links a sales file to a party («is this the same party?» in `partyMatch.ts`): the seller is
 * shown the parties it may be and picks one of them, or says the customer is new. The same window shows how a file differs
 * from its linked party before a proforma goes to that party's account.
 */
export const LEAD_PARTY_QUESTION_CODE = 'CRM_PARTY_DECISION_NEEDED';

/** What alone pointed to the party; `linked`: the file is already linked to it, but says something else */
export type LeadPartyReason = 'phone' | 'name' | 'spelling' | 'linked';

export interface LeadPartyCandidate {
  id: number;
  name: string;
  contactName: string;
  /** every number of the party, so the seller sees the one that matched */
  phone: string;
  by: LeadPartyReason;
}

/** `details` of the 409 answer: who the file names, and the parties it may be */
export interface LeadPartyQuestion {
  who: { name: string; phone: string };
  candidates: LeadPartyCandidate[];
}

/** The seller's answer. A new party names the parties they saw, so one that appeared meanwhile is asked about again. */
export type LeadPartyDecision = { choice: 'same'; partyId: number } | { choice: 'separate'; seenPartyIds: number[] };

export const LEAD_PARTY_REASON_LABELS: Record<LeadPartyReason, string> = {
  phone: 'همین شماره، با نام دیگر',
  name: 'همین نام، با شمارهٔ دیگر',
  spelling: 'نامی که فقط در نگارش فرق دارد',
  linked: 'طرف حساب کنونی پرونده',
};

interface LeadIdentity {
  customerName?: string | null;
  company?: string | null;
  phone?: string | null;
}

interface PartyRecord {
  name: string;
  contactName?: string | null;
  phone?: string | null;
  contacts?: unknown;
  notes?: string | null;
}

const text = (value: unknown): string => String(value ?? '').trim();

/** The company is the party's name when there is one, and the contact is its person */
export function leadPartyName(lead: LeadIdentity): string {
  return text(lead.company) || text(lead.customerName);
}

interface PartyPerson {
  name?: unknown;
  role?: unknown;
  phone?: unknown;
}

const peopleOf = (party: PartyRecord): PartyPerson[] => (Array.isArray(party.contacts) ? party.contacts as Array<PartyPerson | null> : []).flatMap(c => (c ? [c] : []));
const isNamed = (person: PartyPerson, wanted: string): boolean => [text(person.name), `${text(person.name)} (${text(person.role)})`].some(known => compactSearchText(known) === wanted);

/** Whether this is the party's name or that of one of its contact people, however it is spelled */
export function isPartyPerson(party: PartyRecord, name: string): boolean {
  const wanted = compactSearchText(name);
  return wanted !== '' && ([party.name, party.contactName].some(known => compactSearchText(known) === wanted) || peopleOf(party).some(person => isNamed(person, wanted)));
}

/** Whether a contact person of the party has this name and this phone: their own number, or one of the field that no other named person has */
export function isPartyPersonWithPhone(party: PartyRecord, name: string, phone: string): boolean {
  if (!isPartyPerson(party, name)) return false;
  const wanted = compactSearchText(name);
  const keysOf = (people: PartyPerson[]) => partyPhoneKeys({ contacts: people });
  const own = keysOf(peopleOf(party).filter(person => isNamed(person, wanted)));
  const others = keysOf(peopleOf(party).filter(person => text(person.name) && !isNamed(person, wanted)));
  const field = partyPhoneKeys({ phone: party.phone });
  return [...partyPhoneKeys({ phone })].some(key => own.has(key) || (field.has(key) && !others.has(key)));
}

export interface LeadPartyDifference {
  label: string;
  lead: string;
  party: string;
}

/** How a file differs from its party: a name the party does not have, or a phone that is none of its numbers */
export function leadPartyDifferences(lead: LeadIdentity, party: PartyRecord): LeadPartyDifference[] {
  const differences: LeadPartyDifference[] = [];
  const name = leadPartyName(lead);
  const numbers = phoneNumbersOf(lead.phone);
  // a namesake's party has the number in its name («name (phone)»), which the file does not write
  const names = [name, ...numbers.map(number => namesakeCustomerName(name, number))].map(compactSearchText);
  const known = names.includes(compactSearchText(party.name)) || (!text(lead.company) && isPartyPerson(party, name));
  if (name && !known) differences.push({ label: 'نام', lead: name, party: party.name });

  const ours = partyPhoneKeys({ phone: lead.phone });
  const theirs = new Set([...partyPhoneKeys(party), ...sharedNumberKeys(party)]);
  if (ours.size > 0 && ![...ours].some(key => theirs.has(key))) {
    differences.push({ label: 'تلفن', lead: toPersianDigits(text(lead.phone)), party: toPersianDigits(partyNumbersOf(party).join(', ')) || 'ثبت نشده' });
  }
  return differences;
}

/** The question of a refused save, or null for any other error */
export function leadPartyQuestionOf(err: unknown): LeadPartyQuestion | null {
  const { code, details } = (err ?? {}) as { code?: unknown; details?: Partial<LeadPartyQuestion> };
  if (code !== LEAD_PARTY_QUESTION_CODE || !Array.isArray(details?.candidates) || details.candidates.length === 0) return null;
  return { who: { name: text(details.who?.name), phone: text(details.who?.phone) }, candidates: details.candidates };
}
