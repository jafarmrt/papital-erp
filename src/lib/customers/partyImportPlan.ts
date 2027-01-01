import { formatPersianNumber, toPersianDigits } from '../../utils/persianNumber.js';
import { toLatinDigits } from '../numericInput.js';
import { contactChannelErrors, normalizeContactChannels, type ContactChannelsInput } from './contactChannels.js';
import { phoneMatchKey } from '../search/phoneKey.js';
import { customerNameKey, numberKey, partyPhoneKeys, phoneNumbersOf, unreadableNumber, type PartyIdentity, type PartyIndex, type PartyQuestion } from './partyMatch.js';
import { newPartyContacts, partyContactsAfter, phoneAfterRow, type PartyContact } from './partyContacts.js';
import { PAYMENT_DAYS_ERROR, PAYMENT_DAYS_LABEL, readPaymentDays } from './paymentDays.js';
import type { PartyType } from './partyTypeCell.js';
import { CUSTOMER_DISCOUNT_PERCENT_LABEL, DISCOUNT_PERCENT_ERROR, readDiscountPercent } from '../transactions/discountPercent.js';
import { CUSTOMER_GROUP_LABEL, customerGroupOfCell, type CustomerGroup } from './customerGroups.js';
import { separateParty, sharedNumberLines, withoutSharedNumbers } from './separateParty.js';

/**
 * Full review fixes, package 5: what one row of the party Excel file does. The preview window and the server run this
 * same function over the rows in file order, so the window shows exactly what the server will do.
 *
 * - An empty cell changes nothing on an existing party.
 * - A name or a phone alone never decides (`matchParty`): such a row waits for the user's decision and is not written.
 * - One party is written by at most one row of a file.
 */
export type PartyImportDecision =
  /** the row is this party; its name stays */
  | 'same'
  /** the row is this party and its name changes to the file's */
  | 'rename'
  /** the row is another party: it is created */
  | 'separate';

export const PARTY_IMPORT_DECISIONS: readonly PartyImportDecision[] = ['same', 'rename', 'separate'];

export interface PartyImportRow {
  id?: number;
  /** the «نسخه» cell as the file holds it */
  version?: string | number;
  name: string;
  contactName: string;
  phone: string;
  partyType?: PartyType;
  supplierCategory: string;
  country: string;
  province: string;
  city: string;
  address: string;
  notes: string;
  bankName: string;
  accountNumber: string;
  shaba: string;
  cardNumber: string;
  website: string;
  email: string;
  instagram: string;
  /** «مهلت پرداخت (روز)» as the cell holds it */
  paymentDays?: string;
  /** «تخفیف همیشگی (درصد)» as the cell holds it */
  discountPercent?: string;
  /** «گروه مشتری» as the cell holds it: the name of a group */
  groupName?: string;
  decision?: PartyImportDecision;
  /** the party the user saw when deciding; a decision about another party is not used */
  decisionPartyId?: number;
  /** what the preview said the row writes: this party at this version, or a new one (null); absent when no preview sent it */
  seen?: { partyId: number; version: number } | null;
}

/** A live party as the plan reads it; `sheetRow` marks one that an earlier row of the file created or changed */
export interface PlannedParty extends PartyIdentity {
  version?: number | null;
  contactName?: string | null;
  country?: string | null;
  province?: string | null;
  city?: string | null;
  address?: string | null;
  notes?: string | null;
  partyType?: string | null;
  supplierCategory?: string | null;
  bankInfo?: unknown;
  website?: string | null;
  email?: string | null;
  instagram?: string | null;
  personnelId?: number | null;
  paymentDays?: number | null;
  discountPercent?: number | null;
  groupId?: number | null;
  sheetRow?: number;
}

/** The text fields of a party a row can set, bank details aside */
const TEXT_FIELDS = [
  ['name', 'نام'], ['contactName', 'شخص رابط'], ['phone', 'شماره تماس'], ['supplierCategory', 'دسته تامین'],
  ['country', 'کشور'], ['province', 'استان'], ['city', 'شهر'], ['address', 'آدرس'],
  ['website', 'وب‌سایت'], ['email', 'ایمیل'], ['instagram', 'اینستاگرام'], ['notes', 'یادداشت'],
] as const;
const BANK_FIELDS = [
  ['bankName', 'نام بانک'], ['accountNumber', 'شماره حساب'], ['cardNumber', 'شماره کارت'], ['shaba', 'شماره شبا'],
] as const;
/** Numbers a reader sees with Persian digits; the stored value stays as it is */
const DIGIT_FIELDS: ReadonlySet<string> = new Set(['phone', 'accountNumber', 'cardNumber', 'shaba']);
const PARTY_TYPE_NAMES: Record<string, string> = { customer: 'مشتری', supplier: 'تامین‌کننده', both: 'هر دو' };

export interface PartyImportChange {
  label: string;
  from: string;
  to: string;
}

export interface PartyImportValues {
  name: string;
  contactName: string;
  phone: string;
  supplierCategory: string;
  country: string;
  province: string;
  city: string;
  address: string;
  notes: string;
  website: string;
  email: string;
  instagram: string;
  partyType: string;
  /** null for none; a supplier has none */
  paymentDays: number | null;
  discountPercent: number | null;
  groupId: number | null;
  bankInfo: Record<string, unknown>;
  contacts: PartyContact[];
}

export type PartyImportPlan<P> =
  | { action: 'create'; by: 'new' | 'decision'; values: PartyImportValues; note?: string }
  | { action: 'update'; party: P; by: 'id' | 'name' | 'decision'; values: PartyImportValues; changes: PartyImportChange[] }
  | { action: 'ask'; by: PartyQuestion; party: P; choices: PartyImportDecision[]; message: string }
  | { action: 'error'; message: string };

const text = (value: unknown): string => String(value ?? '').trim();
/** The days the row writes, null for an empty cell; the row is refused before with any other text */
const daysOf = (row: PartyImportRow): number | null => {
  const days = readPaymentDays(row.paymentDays);
  return days === 'invalid' ? null : days;
};
const percentOf = (row: PartyImportRow): number | null => {
  const percent = readDiscountPercent(row.discountPercent);
  return percent === 'invalid' ? null : percent;
};
/** The live customer groups the «گروه مشتری» cells name */
export type PartyGroups = readonly CustomerGroup[];
const groupOf = (row: PartyImportRow, groups: PartyGroups): CustomerGroup | null => (text(row.groupName) ? customerGroupOfCell(text(row.groupName), groups) : null);
const nameOfGroup = (id: number | null | undefined, groups: PartyGroups): string => groups.find(g => g.id === id)?.name ?? '';
const inFile = (party: PlannedParty): string => `ردیف ${formatPersianNumber(party.sheetRow ?? 0)} همین فایل`;

/** The party's values after the row: a filled cell replaces, an empty one keeps */
function updatedValues(party: PlannedParty, row: PartyImportRow, name: string, byId: boolean, groups: PartyGroups): PartyImportValues {
  const channels = normalizeContactChannels(filledChannels(row));
  // a file without ids cannot know the lines about shared numbers, so its notes keep them
  const kept = byId || !row.notes ? [] : sharedNumberLines(party).filter(line => !row.notes.includes(line));
  const cells = { ...row, ...channels, name, phone: phoneAfterRow(party, row.phone), notes: [row.notes, ...kept].join('\n') };
  const values = Object.fromEntries(TEXT_FIELDS.map(([key]) => [key, text(cells[key]) || (party[key] ?? '')]));
  const bank = Object.fromEntries(BANK_FIELDS.flatMap(([key]) => (text(row[key]) ? [[key, text(row[key])]] : [])));
  const partyType = row.partyType ?? party.partyType ?? 'customer';
  return {
    ...values as Omit<PartyImportValues, 'partyType' | 'paymentDays' | 'discountPercent' | 'groupId' | 'bankInfo' | 'contacts'>,
    partyType,
    paymentDays: partyType === 'supplier' ? null : daysOf(row) ?? party.paymentDays ?? null,
    discountPercent: partyType === 'supplier' ? null : percentOf(row) ?? party.discountPercent ?? null,
    groupId: partyType === 'supplier' ? null : groupOf(row, groups)?.id ?? party.groupId ?? null,
    bankInfo: { ...((party.bankInfo as Record<string, unknown> | null) ?? {}), ...bank },
    contacts: partyContactsAfter(party, { contactName: values.contactName, phone: values.phone }),
  };
}

function newValues(row: PartyImportRow, over: { name: string; phone: string; notes: string }, groups: PartyGroups): PartyImportValues {
  const channels = normalizeContactChannels(filledChannels(row));
  const cells = { ...row, website: '', email: '', instagram: '', ...channels, ...over };
  return {
    ...Object.fromEntries(TEXT_FIELDS.map(([key]) => [key, text(cells[key])])) as Omit<PartyImportValues, 'partyType' | 'paymentDays' | 'discountPercent' | 'groupId' | 'bankInfo' | 'contacts'>,
    country: text(row.country) || 'ایران',
    partyType: row.partyType ?? 'customer',
    paymentDays: daysOf(row),
    discountPercent: percentOf(row),
    groupId: groupOf(row, groups)?.id ?? null,
    bankInfo: Object.fromEntries(BANK_FIELDS.map(([key]) => [key, text(row[key])])),
    contacts: newPartyContacts(text(row.contactName), over.phone),
  };
}

function filledChannels(row: PartyImportRow): ContactChannelsInput {
  return Object.fromEntries((['website', 'email', 'instagram'] as const).flatMap(key => (text(row[key]) ? [[key, text(row[key])]] : [])));
}

/** «from … to …» of every field the row changes, for the preview and the audit */
function changesOf(party: PlannedParty, values: PartyImportValues, groups: PartyGroups): PartyImportChange[] {
  const bank = (party.bankInfo as Record<string, unknown> | null) ?? {};
  const shown = (key: string, value: string) => (DIGIT_FIELDS.has(key) ? toPersianDigits(value) : value);
  const pairs = [
    ...TEXT_FIELDS.map(([key, label]) => ({ label, from: shown(key, text(party[key])), to: shown(key, text(values[key])) })),
    { label: 'نوع', from: PARTY_TYPE_NAMES[party.partyType ?? 'customer'] ?? '', to: PARTY_TYPE_NAMES[values.partyType] ?? '' },
    { label: CUSTOMER_GROUP_LABEL, from: nameOfGroup(party.groupId, groups), to: nameOfGroup(values.groupId, groups) },
    { label: PAYMENT_DAYS_LABEL, from: toPersianDigits(text(party.paymentDays)), to: toPersianDigits(text(values.paymentDays)) },
    { label: CUSTOMER_DISCOUNT_PERCENT_LABEL, from: toPersianDigits(text(party.discountPercent)), to: toPersianDigits(text(values.discountPercent)) },
    ...BANK_FIELDS.map(([key, label]) => ({ label, from: shown(key, text(bank[key])), to: shown(key, text(values.bankInfo[key])) })),
  ];
  return pairs.filter(p => p.from !== p.to);
}

/** The cells only a customer has, on the row of a supplier */
function customerCellOfSupplier(row: PartyImportRow): string | null {
  const label = daysOf(row) !== null ? PAYMENT_DAYS_LABEL : percentOf(row) !== null ? CUSTOMER_DISCOUNT_PERCENT_LABEL : text(row.groupName) ? CUSTOMER_GROUP_LABEL : null;
  return label && `«${label}» فقط برای مشتری است و این ردیف تأمین‌کننده است؛ آن خانه را خالی کنید.`;
}
/** A cell Excel formats as «5%» holds 0.05, which would be a discount of a twentieth of a percent */
const fractionCell = (row: PartyImportRow, stored: number | null | undefined): string | null => {
  const percent = percentOf(row);
  return percent !== null && percent > 0 && percent < 1 && percent !== stored
    ? `«${CUSTOMER_DISCOUNT_PERCENT_LABEL}» این ردیف ${toPersianDigits(text(percent))} خوانده شد؛ در اکسل خود عدد را بی علامت درصد بنویسید (۵ یعنی پنج درصد). درصدِ کمتر از یک را در فرم مشتری ثبت کنید.`
    : null;
};

/** Why the row may not write this party, or null */
function updateRefusal<P extends PlannedParty>(index: PartyIndex<P>, party: P, row: PartyImportRow, byId: boolean, values: PartyImportValues): string | null {
  const misplaced = (values.partyType === 'supplier' ? customerCellOfSupplier(row) : null) ?? fractionCell(row, party.discountPercent);
  if (misplaced) return misplaced;
  const fileVersion = text(row.version) === '' ? undefined : Number(row.version);
  if (byId && fileVersion === undefined) {
    return `ردیف شناسه ${formatPersianNumber(party.id)} ستون «نسخه» ندارد؛ از فهرست خروجی تازه بگیرید و دوباره بارگذاری کنید.`;
  }
  if (fileVersion !== undefined && fileVersion !== party.version) {
    return `طرف حساب «${party.name}» پس از گرفتن این فایل ویرایش شده است (نسخه فایل ${toPersianDigits(String(row.version))}، نسخه کنونی ${formatPersianNumber(party.version)})؛ از فهرست خروجی تازه بگیرید.`;
  }
  if (row.partyType === 'supplier' && party.personnelId) {
    // v12 colleague sales (delta review of #508): as on the party form (PARTY_RUNNING_ACCOUNT_SUPPLIER)
    return `طرف حساب «${party.name}» به یک همکار یا شریک وصل است و تأمین‌کننده نمی‌شود؛ نخست پیوندش را در کارت طرف حساب بردارید.`;
  }
  // A row may give the party a new name or a new number, never those of another party (TD-419, TD-420). What it had stays
  // its own, so older data with two parties of one name or one number can still be corrected from a file.
  if (customerNameKey(values.name) !== customerNameKey(party.name) && index.byName(values.name).some(p => p.id !== party.id)) {
    return `نام «${values.name}» برای طرف حساب دیگری ثبت شده است.`;
  }
  const own = partyPhoneKeys({ phone: party.phone });
  for (const number of phoneNumbersOf(values.phone)) {
    const owner = own.has(numberKey(number)) ? undefined : index.byPhone(number).find(p => p.id !== party.id);
    if (owner) return `شماره «${toPersianDigits(number)}» برای طرف حساب «${owner.name}» ثبت شده است.`;
  }
  return null;
}

function planUpdate<P extends PlannedParty>(
  index: PartyIndex<P>, party: P, row: PartyImportRow, by: 'id' | 'name' | 'decision', name: string, updateIfExists: boolean, groups: PartyGroups,
): PartyImportPlan<P> {
  if (party.sheetRow !== undefined) {
    return { action: 'error', message: `طرف حساب «${party.name}» در ${inFile(party)} هم آمده است؛ هر طرف حساب فقط یک ردیف داشته باشد.` };
  }
  if (!updateIfExists) {
    return { action: 'error', message: `طرف حساب «${party.name}» از قبل در سامانه وجود دارد و گزینه به‌روزرسانی غیرفعال بود.` };
  }
  const values = updatedValues(party, row, name, by === 'id', groups);
  const refusal = updateRefusal(index, party, row, by === 'id', values);
  if (refusal) return { action: 'error', message: refusal };
  return { action: 'update', party, by, values, changes: changesOf(party, values, groups) };
}

/** The user said the row is another party than the one its name or phone points to */
function planSeparate<P extends PlannedParty>(index: PartyIndex<P>, row: PartyImportRow, by: PartyQuestion, groups: PartyGroups): PartyImportPlan<P> {
  const fraction = fractionCell(row, null);
  if (fraction) return { action: 'error', message: fraction };
  const separate = separateParty(index, row);
  if (separate.takenName) return { action: 'error', message: `نام «${separate.takenName}» هم ثبت شده است؛ نام این ردیف را در فایل متمایز کنید.` };
  const values = newValues(row, { name: separate.name, phone: separate.phone, notes: [row.notes, ...separate.noteLines].filter(Boolean).join('\n') }, groups);
  if (by === 'name') return { action: 'create', by: 'decision', note: `چون نام تکراری است، با نام «${separate.name}» ثبت می‌شود.`, values };
  if (separate.owners.length === 0) return { action: 'create', by: 'decision', values };
  const owners = separate.owners.map(name => `«${name}»`).join(' و ');
  return { action: 'create', by: 'decision', note: `تلفن مشترک برای ${owners} می‌ماند و در یادداشت این طرف حساب نوشته می‌شود.`, values };
}

function questionMessage(party: PlannedParty, row: PartyImportRow, by: PartyQuestion): string {
  const where = party.sheetRow === undefined ? '' : ` (${inFile(party)})`;
  const theirs = partyPhoneKeys(party);
  const shared = phoneNumbersOf(row.phone).find(number => theirs.has(numberKey(number)));
  if (by === 'phone') return `شماره «${toPersianDigits(shared ?? row.phone)}» برای طرف حساب «${party.name}»${where} است، ولی نام این ردیف فرق دارد.`;
  if (by === 'spelling') {
    const otherNumber = row.phone && theirs.size > 0 ? ` شماره این ردیف «${toPersianDigits(row.phone)}» و شماره آن طرف حساب «${toPersianDigits(text(party.phone))}» است.` : '';
    return `نام این ردیف با طرف حساب «${party.name}»${where} فقط در نگارش (فاصله یا حرف‌های عربی) فرق دارد.${otherNumber}`;
  }
  return `طرف حساب «${party.name}»${where} با شماره دیگری هست؛ شماره این ردیف «${toPersianDigits(row.phone)}» است.`;
}

function planDecision<P extends PlannedParty>(
  index: PartyIndex<P>, party: P, row: PartyImportRow, by: PartyQuestion, updateIfExists: boolean, groups: PartyGroups,
): PartyImportPlan<P> {
  const mayUpdate = updateIfExists && party.sheetRow === undefined;
  const choices: PartyImportDecision[] = [...(mayUpdate ? (by === 'name' ? ['same'] as const : ['same', 'rename'] as const) : []), 'separate'];
  const { decision } = row;
  // the preview numbers a party that the file is still to make by its row, below zero
  const aboutThis = row.decisionPartyId === party.id || (party.sheetRow !== undefined && row.decisionPartyId === -party.sheetRow);
  if (!decision || !choices.includes(decision) || !aboutThis) return { action: 'ask', by, party, choices, message: questionMessage(party, row, by) };
  if (decision === 'separate') return planSeparate(index, row, by, groups);
  return planUpdate(index, party, row, 'decision', decision === 'rename' ? row.name : party.name, updateIfExists, groups);
}

/** Room for a dozen numbers with their extensions; reading a much longer cell would hold the server up */
const PHONE_CELL_MAX = 500;

export function planPartyRow<P extends PlannedParty>(index: PartyIndex<P>, input: PartyImportRow, updateIfExists: boolean, groups: PartyGroups = []): PartyImportPlan<P> {
  // a phone cell without a digit («-») is an empty cell
  const row = { ...input, name: text(input.name), phone: phoneMatchKey(input.phone) ? text(input.phone) : '', notes: text(input.notes) };
  if (!row.name) return { action: 'error', message: 'نام طرف حساب مشخص نشده است.' };
  // v10.1.15 (N-02 بخش ۱): راه ارتباط نادرست کل ردیف را رد می‌کند؛ خانه خالی یعنی «بی تغییر»
  const channelErrors = Object.values(contactChannelErrors(filledChannels(row)));
  if (channelErrors.length) return { action: 'error', message: channelErrors.join(' ') };

  if (readPaymentDays(row.paymentDays) === 'invalid') return { action: 'error', message: PAYMENT_DAYS_ERROR };
  if (readDiscountPercent(row.discountPercent) === 'invalid') return { action: 'error', message: DISCOUNT_PERCENT_ERROR };
  if (text(row.groupName) && !groupOf(row, groups)) {
    return { action: 'error', message: `گروه «${text(row.groupName)}» در گروه‌های مشتری نیست؛ نام یکی از گروه‌ها را بنویسید یا نخست آن را در پنجره «گروه‌ها» بسازید.` };
  }
  const misplaced = row.partyType === 'supplier' ? customerCellOfSupplier(row) : null;
  if (misplaced) return { action: 'error', message: misplaced };

  if (row.phone.length > PHONE_CELL_MAX) return { action: 'error', message: `خانه تلفن بیش از ${formatPersianNumber(PHONE_CELL_MAX)} نویسه دارد؛ فقط شماره‌ها را در آن بنویسید.` };

  const party = row.id === undefined ? undefined : index.byId(row.id);
  const [namesake, ...others] = index.byName(row.name);
  const only = others.length === 0 ? namesake : undefined;
  const unreadable = toLatinDigits(row.phone) === toLatinDigits(text((party ?? only)?.phone)) ? null : unreadableNumber(row.phone);
  if (unreadable) return { action: 'error', message: `شماره «${toPersianDigits(unreadable)}» بیش از یک شماره است؛ شماره‌ها را با ویرگول از هم جدا کنید.` };
  if (party) return planUpdate(index, party, row, 'id', row.name, updateIfExists, groups);
  if (row.id !== undefined && text(row.version) !== '') {
    return { action: 'error', message: `طرف حساب شناسه ${formatPersianNumber(row.id)} دیگر در فهرست نیست؛ اگر باید دوباره ساخته شود، خانه‌های «شناسه» و «نسخه» این ردیف را خالی کنید.` };
  }

  if (only) row.phone = withoutSharedNumbers(index, only, row.phone);
  const match = index.match(row);
  if (match.kind === 'conflict') {
    return { action: 'error', message: `نام این ردیف برای طرف حساب «${match.nameParty.name}» و شماره «${toPersianDigits(row.phone)}» برای «${match.phoneParty.name}» است. اگر ردیف همان «${match.nameParty.name}» است، خانه شماره را خالی کنید؛ وگرنه نام یا شماره را درست کنید.` };
  }
  if (match.kind === 'ambiguous') {
    return { action: 'error', message: `${formatPersianNumber(match.parties.length)} طرف حساب با نام «${row.name}» هست (شناسه ${match.parties.filter(p => p.id > 0).map(p => formatPersianNumber(p.id)).join('، ')})؛ از فهرست خروجی بگیرید و همان فایل را که شناسه دارد ویرایش کنید.` };
  }
  // a row without an id is found by its name, so the name itself changes only by the user's decision
  if (match.kind === 'same') return planUpdate(index, match.party, row, 'name', match.party.name, updateIfExists, groups);
  if (match.kind === 'ask') return planDecision(index, match.party, row, match.by, updateIfExists, groups);
  const fraction = fractionCell(row, null);
  if (fraction) return { action: 'error', message: fraction };
  return { action: 'create', by: 'new', values: newValues(row, { name: row.name, phone: row.phone, notes: row.notes }, groups) };
}

/**
 * The row would now write something else than its preview showed: another party, a party edited since, or a new party
 * where the preview showed an existing one (or the other way round). An update always needs a version, the preview's or
 * the file's own (AGENTS.md, optimistic version on every edit).
 */
export function changedSincePreview<P extends PlannedParty>(plan: PartyImportPlan<P>, row: PartyImportRow): boolean {
  if (plan.action === 'create') return Boolean(row.seen) || (row.decision !== undefined && plan.by !== 'decision');
  if (plan.action !== 'update') return false;
  if (row.seen === undefined) return text(row.version) === '';
  return row.seen === null || row.seen.partyId !== plan.party.id || row.seen.version !== plan.party.version;
}

/** The party as it stands after the row, for the rows below it (`id` below zero before the server gives one) */
export function partyAfterPlan<P extends PlannedParty>(plan: PartyImportPlan<P>, sheetRow: number): PlannedParty | null {
  if (plan.action === 'create') return { id: -sheetRow, ...plan.values, sheetRow };
  if (plan.action === 'update') return { ...plan.party, ...plan.values, sheetRow };
  return null;
}
