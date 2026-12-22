import { formatPersianNumber, toPersianDigits } from '../../utils/persianNumber.js';
import { contactChannelErrors, normalizeContactChannels, type ContactChannelsInput } from './contactChannels.js';
import { phoneMatchKey } from '../search/phoneKey.js';
import { namesakeCustomerName, type PartyIdentity, type PartyIndex } from './partyMatch.js';
import type { PartyType } from './partyTypeCell.js';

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
  decision?: PartyImportDecision;
  /** the party the user saw when deciding; a decision about another party is not used */
  decisionPartyId?: number;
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
  bankInfo: Record<string, unknown>;
}

export type PartyImportPlan<P> =
  | { action: 'create'; values: PartyImportValues; note?: string }
  | { action: 'update'; party: P; by: 'id' | 'name' | 'decision'; values: PartyImportValues; changes: PartyImportChange[] }
  | { action: 'ask'; by: 'phone' | 'name'; party: P; choices: PartyImportDecision[]; message: string }
  | { action: 'error'; message: string };

const text = (value: unknown): string => String(value ?? '').trim();
const inFile = (party: PlannedParty): string => `ردیف ${formatPersianNumber(party.sheetRow ?? 0)} همین فایل`;

/** The party's values after the row: a filled cell replaces, an empty one keeps */
function updatedValues(party: PlannedParty, row: PartyImportRow, name: string): PartyImportValues {
  const channels = normalizeContactChannels(filledChannels(row));
  const cells = { ...row, ...channels, name };
  const values = Object.fromEntries(TEXT_FIELDS.map(([key]) => [key, text(cells[key]) || (party[key] ?? '')]));
  const bank = Object.fromEntries(BANK_FIELDS.flatMap(([key]) => (text(row[key]) ? [[key, text(row[key])]] : [])));
  return {
    ...values as Omit<PartyImportValues, 'partyType' | 'bankInfo'>,
    partyType: row.partyType ?? party.partyType ?? 'customer',
    bankInfo: { ...((party.bankInfo as Record<string, unknown> | null) ?? {}), ...bank },
  };
}

function newValues(row: PartyImportRow, over: { name: string; phone: string; notes: string }): PartyImportValues {
  const channels = normalizeContactChannels(filledChannels(row));
  const cells = { ...row, website: '', email: '', instagram: '', ...channels, ...over };
  return {
    ...Object.fromEntries(TEXT_FIELDS.map(([key]) => [key, text(cells[key])])) as Omit<PartyImportValues, 'partyType' | 'bankInfo'>,
    country: text(row.country) || 'ایران',
    partyType: row.partyType ?? 'customer',
    bankInfo: Object.fromEntries(BANK_FIELDS.map(([key]) => [key, text(row[key])])),
  };
}

function filledChannels(row: PartyImportRow): ContactChannelsInput {
  return Object.fromEntries((['website', 'email', 'instagram'] as const).flatMap(key => (text(row[key]) ? [[key, text(row[key])]] : [])));
}

/** «from … to …» of every field the row changes, for the preview and the audit */
function changesOf(party: PlannedParty, values: PartyImportValues): PartyImportChange[] {
  const bank = (party.bankInfo as Record<string, unknown> | null) ?? {};
  const shown = (key: string, value: string) => (DIGIT_FIELDS.has(key) ? toPersianDigits(value) : value);
  const pairs = [
    ...TEXT_FIELDS.map(([key, label]) => ({ label, from: shown(key, text(party[key])), to: shown(key, text(values[key])) })),
    { label: 'نوع', from: PARTY_TYPE_NAMES[party.partyType ?? 'customer'] ?? '', to: PARTY_TYPE_NAMES[values.partyType] ?? '' },
    ...BANK_FIELDS.map(([key, label]) => ({ label, from: shown(key, text(bank[key])), to: shown(key, text(values.bankInfo[key])) })),
  ];
  return pairs.filter(p => p.from !== p.to);
}

/** Why the row may not write this party, or null */
function updateRefusal<P extends PlannedParty>(index: PartyIndex<P>, party: P, row: PartyImportRow, byId: boolean): string | null {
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
  if (!byId) return null;
  // A row with an id may change the name and the phone, never to those of another party (TD-419, TD-420)
  const nameOwner = index.byName(row.name);
  if (nameOwner && nameOwner.id !== party.id) return `نام «${row.name}» برای طرف حساب دیگری ثبت شده است.`;
  const phoneOwner = index.byPhone(row.phone);
  if (phoneOwner && phoneOwner.id !== party.id && phoneMatchKey(party.phone) !== phoneMatchKey(row.phone)) {
    return `شماره «${toPersianDigits(row.phone)}» برای طرف حساب «${phoneOwner.name}» ثبت شده است.`;
  }
  return null;
}

function planUpdate<P extends PlannedParty>(
  index: PartyIndex<P>, party: P, row: PartyImportRow, by: 'id' | 'name' | 'decision', name: string, updateIfExists: boolean,
): PartyImportPlan<P> {
  if (party.sheetRow !== undefined) {
    return { action: 'error', message: `طرف حساب «${party.name}» در ${inFile(party)} هم آمده است؛ هر طرف حساب فقط یک ردیف داشته باشد.` };
  }
  if (!updateIfExists) {
    return { action: 'error', message: `طرف حساب «${party.name}» از قبل در سامانه وجود دارد و گزینه به‌روزرسانی غیرفعال بود.` };
  }
  const refusal = updateRefusal(index, party, row, by === 'id');
  if (refusal) return { action: 'error', message: refusal };
  const values = updatedValues(party, row, name);
  return { action: 'update', party, by, values, changes: changesOf(party, values) };
}

/** The user said the row is another party than the one its name or phone points to */
function planSeparate<P extends PlannedParty>(index: PartyIndex<P>, party: P, row: PartyImportRow, by: 'phone' | 'name'): PartyImportPlan<P> {
  if (by === 'phone') {
    // TD-419: two live parties never hold one phone, so the shared number stays with its party and is kept in the notes
    const note = `تلفن مشترک با «${party.name}»: ${toPersianDigits(row.phone)}`;
    return {
      action: 'create', note: `تلفن برای «${party.name}» می‌ماند و در یادداشت این طرف حساب نوشته می‌شود.`,
      values: newValues(row, { name: row.name, phone: '', notes: [row.notes, note].filter(Boolean).join('\n') }),
    };
  }
  const name = namesakeCustomerName(row.name, row.phone);
  if (index.byName(name)) return { action: 'error', message: `نام «${name}» هم ثبت شده است؛ نام این ردیف را در فایل متمایز کنید.` };
  return { action: 'create', note: `چون نام تکراری است، با نام «${name}» ثبت می‌شود.`, values: newValues(row, { name, phone: row.phone, notes: row.notes }) };
}

function planDecision<P extends PlannedParty>(
  index: PartyIndex<P>, party: P, row: PartyImportRow, by: 'phone' | 'name', updateIfExists: boolean,
): PartyImportPlan<P> {
  const mayUpdate = updateIfExists && party.sheetRow === undefined;
  const choices: PartyImportDecision[] = [...(mayUpdate ? (by === 'phone' ? ['same', 'rename'] as const : ['same'] as const) : []), 'separate'];
  const where = party.sheetRow === undefined ? '' : ` (${inFile(party)})`;
  const message = by === 'phone'
    ? `شماره «${toPersianDigits(row.phone)}» برای طرف حساب «${party.name}»${where} است، ولی نام این ردیف فرق دارد.`
    : `طرف حساب «${party.name}»${where} با شماره دیگری هست؛ شماره این ردیف «${toPersianDigits(row.phone)}» است.`;
  const { decision } = row;
  if (!decision || !choices.includes(decision) || (decision !== 'separate' && row.decisionPartyId !== party.id)) {
    return { action: 'ask', by, party, choices, message };
  }
  if (decision === 'separate') return planSeparate(index, party, row, by);
  return planUpdate(index, party, row, 'decision', decision === 'rename' || by === 'name' ? row.name : party.name, updateIfExists);
}

export function planPartyRow<P extends PlannedParty>(index: PartyIndex<P>, input: PartyImportRow, updateIfExists: boolean): PartyImportPlan<P> {
  const row = { ...input, name: text(input.name), phone: text(input.phone) };
  if (!row.name) return { action: 'error', message: 'نام طرف حساب مشخص نشده است.' };
  // v10.1.15 (N-02 بخش ۱): راه ارتباط نادرست کل ردیف را رد می‌کند؛ خانه خالی یعنی «بی تغییر»
  const channelErrors = Object.values(contactChannelErrors(filledChannels(row)));
  if (channelErrors.length) return { action: 'error', message: channelErrors.join(' ') };

  const party = row.id === undefined ? undefined : index.byId(row.id);
  if (party) return planUpdate(index, party, row, 'id', row.name, updateIfExists);
  if (row.id !== undefined && text(row.version) !== '') {
    return { action: 'error', message: `طرف حساب شناسه ${formatPersianNumber(row.id)} دیگر در فهرست نیست؛ اگر باید دوباره ساخته شود، خانه‌های «شناسه» و «نسخه» این ردیف را خالی کنید.` };
  }

  const match = index.match(row);
  if (match.kind === 'conflict') {
    return { action: 'error', message: `نام این ردیف برای طرف حساب «${match.nameParty.name}» و شماره «${toPersianDigits(row.phone)}» برای «${match.phoneParty.name}» است؛ ردیف را در فایل درست کنید.` };
  }
  if (match.kind === 'same') return planUpdate(index, match.party, row, 'name', row.name, updateIfExists);
  if (match.kind === 'ask') return planDecision(index, match.party, row, match.by, updateIfExists);
  return { action: 'create', values: newValues(row, { name: row.name, phone: row.phone, notes: text(row.notes) }) };
}

/** The party as it stands after the row, for the rows below it (`id` below zero before the server gives one) */
export function partyAfterPlan<P extends PlannedParty>(plan: PartyImportPlan<P>, sheetRow: number): PlannedParty | null {
  if (plan.action === 'create') return { id: -sheetRow, ...plan.values, sheetRow };
  if (plan.action === 'update') return { ...plan.party, ...plan.values, sheetRow };
  return null;
}
