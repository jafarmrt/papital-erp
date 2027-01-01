import { and, eq } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { customers } from '../../db/schema.js';
import { ConflictError, ValidationError } from '../../errors/customErrors.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import {
  isPartyPersonWithPhone, LEAD_PARTY_QUESTION_CODE, leadPartyName, type LeadPartyCandidate, type LeadPartyDecision, type LeadPartyQuestion, type LeadPartyReason,
} from '../../lib/customers/leadParty.js';
import { customerNameKey, namesakeCustomerName, numberKey, partyNumbersOf, partyPhoneKeys, phoneNumbersOf, type PartyIndex } from '../../lib/customers/partyMatch.js';
import { separateParty, sharedNumberKeys, sharedNumbers, withoutSharedNumbers } from '../../lib/customers/separateParty.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { logActivity } from '../../lib/auditLogger.js';
import { findPartyCandidates, isCustomerNameUniqueViolation, lockPartyIdentity } from '../customers/customerIdentity.js';

/**
 * v9.0.5 (TD-418، تصمیم مالک محصول ت۲ الف): پرونده فروش فقط به طرف حساب پیوند می‌دهد یا طرف حساب تازه می‌سازد و هرگز
 * داده طرف حساب موجود (نام، تلفن، رابط) را عوض نمی‌کند. اختلاف پرونده با طرف حساب فقط در یادداشت پرونده ثبت می‌شود.
 * پیش‌تر ثبت و ویرایش پرونده نام و تلفن طرف حساب را بی افزایش نسخه بازنویسی می‌کرد: قفل خوش‌بینانه TD-403 دور زده
 * می‌شد و کاربری که فقط crm.manage داشت نام طرف حسابی را عوض می‌کرد که از فرم طرف حساب نمی‌توانست (۴۰۳).
 */

export interface CrmLeadPartyInput {
  customerId?: number | string | null;
  customerName?: string | null;
  phone?: string | null;
  company?: string | null;
  title?: string | null;
  /** the seller's answer to «the same party or a new one?» */
  decision?: LeadPartyDecision | null;
}

export interface CrmCustomerLink {
  customerId: number | null;
  /** اختلاف‌های پرونده با طرف حساب پیوندشده، هر کدام یک خط یادداشت */
  differences: string[];
  /** the party was made now, not found */
  created: boolean;
}

type CustomerRow = typeof customers.$inferSelect;

const keep = 'طرف حساب تغییر نکرد.';

function phoneDifference(customer: CustomerRow, leadPhone: string): string | null {
  const current = partyNumbersOf(customer).join(', ');
  // v9.0.7 (TD-419): همان شماره با نگارش دیگر اختلاف نیست؛ هر شمارهٔ طرف حساب و افراد رابطش شمارهٔ خود اوست
  const known = new Set([...partyPhoneKeys(customer), ...sharedNumberKeys(customer)]);
  const ours = [...partyPhoneKeys({ phone: leadPhone })];
  if (ours.length === 0 || ours.some(key => known.has(key))) return null;
  const theirs = current ? `تلفن طرف حساب ${toPersianDigits(current)} است` : 'طرف حساب تلفن ندارد';
  return `اختلاف با طرف حساب «${customer.name}»: تلفن پرونده ${toPersianDigits(leadPhone)} و ${theirs}. ${keep}`;
}

function nameDifference(customer: CustomerRow, leadCompany: string): string | null {
  if (!leadCompany || leadCompany === customer.name.trim()) return null;
  return `اختلاف با طرف حساب «${customer.name}»: نام شرکت در پرونده «${leadCompany}» است. ${keep}`;
}

function linkTo(customer: CustomerRow, differences: Array<string | null>): CrmCustomerLink {
  return { customerId: customer.id, differences: differences.filter((d): d is string => d !== null), created: false };
}

/** who saves the lead; the party a lead creates gets its own audit row in that name */
export interface CrmLeadActor {
  userId?: number;
  username?: string;
}

/**
 * v11 phase 6.1b (C5): the name of a party made from a lead that has only a phone: neutral and the phone's own, never the
 * lead title. Before, «Call from website about doors» became a party, and a second lead with the same title and another
 * phone was linked to it.
 */
const PHONE_ONLY_NAME = 'مشتری تلفن ';
export function phoneOnlyPartyName(phone: string): string {
  return `${PHONE_ONLY_NAME}${toPersianDigits(phone)}`;
}

/** The parties that use one of these numbers: they hold it, or their notes leave it with the party that has it */
function numberUsers(index: PartyIndex<CustomerRow>, phone: string): CustomerRow[] {
  const keys = partyPhoneKeys({ phone });
  const holders = index.byPhone(phone);
  const sharers = index.all().filter(party => !holders.includes(party) && [...sharedNumberKeys(party)].some(key => keys.has(key)));
  return [...holders, ...sharers];
}

function candidatesOf(index: PartyIndex<CustomerRow>, who: { name: string; phone: string }): LeadPartyCandidate[] {
  const named = index.byName(who.name);
  const found: Array<[CustomerRow[], LeadPartyReason]> = [[numberUsers(index, who.phone), 'phone'], [named.length ? named : index.bySpelling(who.name), named.length ? 'name' : 'spelling']];
  const candidates = new Map<number, LeadPartyCandidate>();
  for (const [parties, by] of found) {
    for (const party of parties) {
      if (!candidates.has(party.id)) candidates.set(party.id, { id: party.id, name: party.name, contactName: party.contactName ?? '', phone: [...partyNumbersOf(party), ...sharedNumbers(party)].join(', '), by });
    }
  }
  return [...candidates.values()];
}

/** The party of a file that carries only a phone: the one made for exactly these numbers before, or the only one that uses them */
function certainPartyOfPhone(index: PartyIndex<CustomerRow>, phone: string): CustomerRow | null | undefined {
  const keys = new Set(phoneNumbersOf(phone).map(numberKey));
  const users = numberUsers(index, phone);
  const made = users.filter(party => {
    const theirs = new Set([...partyNumbersOf(party), ...sharedNumbers(party)].map(numberKey));
    return party.name.startsWith(PHONE_ONLY_NAME) && theirs.size === keys.size && [...keys].every(key => theirs.has(key));
  });
  if (made.length === 1) return made[0];
  return users.length > 1 ? null : users.at(0);
}

/**
 * The party the file says by itself: its name and phone together (`matchParty`), or a contact person of the party that has
 * the phone. Null when a person has to say, undefined when there is none. `phone` is the file's, `who.phone` leaves out the
 * numbers that the party of this name shares.
 */
function certainParty(index: PartyIndex<CustomerRow>, who: { name: string; phone: string }, input: { company: string; phone: string }): CustomerRow | null | undefined {
  const match = index.match(who);
  // the party that «a new customer» made before, named «name (phone)», though the number stayed with the party that had it
  const twinNames = new Set(phoneNumbersOf(input.phone).map(number => customerNameKey(namesakeCustomerName(who.name, number))));
  const users = numberUsers(index, input.phone);
  const twins = users.filter(party => twinNames.has(customerNameKey(party.name)));
  if (twins.length > 1) return null;
  if (twins.length === 1) return match.kind === 'same' && match.by === 'name_phone' && match.party.id !== twins[0].id ? null : twins[0];
  if (match.kind === 'new') return users.length > 0 ? null : undefined;
  if (match.kind === 'same') return match.party;
  const holders = index.byPhone(who.phone);
  const asPerson = input.company ? [] : holders.filter(party => isPartyPersonWithPhone(party, who.name, who.phone));
  return match.kind === 'ask' && match.by === 'phone' && asPerson.length === 1 && users.length === 1 ? asPerson[0] : null;
}

function askWhichParty(question: LeadPartyQuestion): ConflictError {
  const names = question.candidates.map(c => `«${c.name}»`).join('، ');
  return new ConflictError(
    `نام یا شمارهٔ این پرونده با طرف حساب ${names} یکی است، ولی نه هر دو. مشخص کنید همان مشتری است یا مشتری تازه؛ یا او را از فهرست طرف حساب‌ها انتخاب کنید.`,
    question, LEAD_PARTY_QUESTION_CODE,
  );
}

/**
 * v11 phase 6.1b (C5): the party gets its own audit row, in the savepoint of its insert.
 * v10.0.179 (OBS-R2-33): درج درون savepoint، تا درون تراکنش ویرایش یا تبدیل پرونده هم پس از تکرار نام، خواندن برنده ممکن باشد
 */
async function createLeadParty(
  db: DbExecutor, party: { name: string; contactName: string; phone: string; notes: string }, input: CrmLeadPartyInput, actor: CrmLeadActor,
): Promise<number> {
  return db.transaction(async sp => {
    const [created] = await sp.insert(customers).values({ ...party, createdAt: systemNowUtcIso(), isDeleted: 0 }).returning({ id: customers.id });
    await logActivity({
      tx: sp,
      userId: actor.userId,
      username: actor.username || 'سیستم',
      action: 'CREATE',
      entity: 'طرف حساب',
      entityId: created.id,
      description: `ثبت خودکار طرف حساب «${party.name}» از پرونده فروش «${input.title?.trim() || ''}»`,
      details: { after: { id: created.id, name: party.name, phone: party.phone }, ...(input.decision?.choice === 'separate' ? { otherThan: input.decision.seenPartyIds } : {}) },
    });
    return created.id;
  });
}

/**
 * Full review fixes, package 8: a file links to the party it names by id, or to the one its name and phone say together.
 * When only one of them points to a party the seller is asked (409 `CRM_PARTY_DECISION_NEEDED` with the parties it may
 * be) and nothing is written; `decision` carries the answer. Before, a shared phone or a namesake was linked unasked.
 * Under the lock every party save takes, so two saves at once never give one phone or one name to two parties.
 */
export async function linkCustomerForLead(input: CrmLeadPartyInput, db: DbExecutor = orm, actor: CrmLeadActor = {}): Promise<CrmCustomerLink> {
  const cName = input.customerName?.trim() || '';
  const cCompany = input.company?.trim() || '';
  const cPhone = input.phone?.trim() || '';
  const { decision } = input;
  if (!cName && !cCompany && !cPhone && !input.customerId) return { customerId: null, differences: [], created: false };

  // نام شرکت، اگر باشد، نام طرف حساب است و نام مخاطب رابط او؛ v11 phase 6.1b (C5): بی آن دو، نامی از تلفن، نه عنوان پرونده
  const named = leadPartyName({ company: cCompany, customerName: cName });
  const who = { name: named || (cPhone ? phoneOnlyPartyName(cPhone) : ''), phone: cPhone };

  const sawParty = (id: number) => decision?.choice === 'separate' && decision.seenPartyIds.includes(id);
  const explicitId = input.customerId ? Number(input.customerId) : 0;
  // an answer that names another party takes the place of the linked one, when the file says who it may be
  const answeredOther = who.name !== '' && decision?.choice === 'same' && decision.partyId !== explicitId;
  if (explicitId > 0 && !sawParty(explicitId) && !answeredOther) {
    const [byId] = await db.select().from(customers).where(and(eq(customers.id, explicitId), eq(customers.isDeleted, 0))).limit(1);
    if (byId) return linkTo(byId, [nameDifference(byId, cCompany), phoneDifference(byId, cPhone)]);
  }

  // a lead naming only a party that no longer exists makes no party (no name to give it)
  if (!who.name) return { customerId: null, differences: [], created: false };

  await lockPartyIdentity(db);
  for (let attempt = 0; ; attempt++) {
    const index = await findPartyCandidates(who, db);
    const [namesake, ...others] = index.byName(who.name);
    const phone = namesake && others.length === 0 ? withoutSharedNumbers(index, namesake, who.phone) : who.phone;
    const candidates = candidatesOf(index, who);
    const seenAll = decision?.choice === 'separate' && candidates.every(c => sawParty(c.id));
    if (!seenAll) {
      const chosen = decision?.choice === 'same' && candidates.some(c => c.id === decision.partyId) ? index.byId(decision.partyId) : undefined;
      const party = chosen ?? (named ? certainParty(index, { name: who.name, phone }, { company: cCompany, phone: cPhone }) : certainPartyOfPhone(index, cPhone));
      // never the party the seller has just said it is not
      if (party === null || (party && sawParty(party.id))) throw askWhichParty({ who: { name: named, phone: cPhone }, candidates });
      if (party) return linkTo(party, [nameDifference(party, cCompany), phoneDifference(party, cPhone)]);
    }
    const separate = separateParty(index, who);
    if (separate.takenName) {
      throw new ValidationError(`طرف حساب دیگری با نام «${separate.takenName}» هست؛ نام این مشتری را متمایز بنویسید.`, undefined, 'CRM_PARTY_NAME_TAKEN');
    }
    try {
      const id = await createLeadParty(db, {
        name: separate.name, contactName: cName, phone: separate.phone, notes: ['ثبت خودکار از پرونده فروش', ...separate.noteLines].join('\n'),
      }, input, actor);
      return { customerId: id, differences: [], created: true };
    } catch (err) {
      // the shop or the site, which do not take the lock, made this name meanwhile: matched once more, now against that party
      if (attempt === 0 && isCustomerNameUniqueViolation(err)) continue;
      throw err;
    }
  }
}

/** خط‌های اختلاف را یک بار به یادداشت پرونده می‌افزاید (ذخیره دوباره همان پرونده خط تکراری نمی‌سازد) */
export function notesWithPartyDifferences(notes: string | null | undefined, differences: string[]): string {
  const base = notes ?? '';
  const present = new Set(base.split('\n').map(l => l.trim()));
  const added = differences.filter(d => !present.has(d));
  if (added.length === 0) return base;
  return base.trim() ? `${base.trimEnd()}\n${added.join('\n')}` : added.join('\n');
}
