import { bankNumberCell, phoneCellText } from './customerExcelCells.js';
import { excelRowVersion } from './customerVersion.js';
import { partyAfterPlan, planPartyRow, type PartyGroups, type PartyImportDecision, type PartyImportPlan, type PartyImportRow, type PlannedParty } from './partyImportPlan.js';
import { PartyIndex, type PartyQuestion } from './partyMatch.js';
import { CUSTOMER_GROUP_LABEL } from './customerGroups.js';
import { PAYMENT_DAYS_LABEL } from './paymentDays.js';
import { CUSTOMER_DISCOUNT_PERCENT_LABEL } from '../transactions/discountPercent.js';
import { parsePartyTypeCell } from './partyTypeCell.js';

/** Full review fixes, package 5: reading the party Excel sheet and planning its rows, apart from the window */
export interface PartySheetRow {
  /** v10.1.51 (OBS-R2-25): the Excel row number, header = row 1, the number the server names in its errors */
  sheetRow: number;
  row: PartyImportRow;
  /** what is wrong with the cells themselves (a bank number that lost digits); such a row is never sent */
  cellIssues: string[];
}

const normalizeKey = (key: string): string => key.replace(/[\s_\-–—:()[\]]/g, '').toLowerCase();

/** The cell under the first of these headers, as Excel stored it (number or text) */
function rawCell(row: Record<string, unknown>, headers: readonly string[]): unknown {
  const keys = Object.keys(row);
  for (const header of headers) {
    const key = keys.find(k => normalizeKey(k) === normalizeKey(header));
    if (key !== undefined) return row[key];
  }
  return undefined;
}
const textCell = (row: Record<string, unknown>, headers: readonly string[]): string => String(rawCell(row, headers) ?? '').trim();

export function readPartySheet(rawRows: ReadonlyArray<Record<string, unknown>>): PartySheetRow[] {
  return rawRows.map((raw, i) => {
    const cell = (...headers: string[]) => textCell(raw, headers);
    const id = Number(cell('شناسه', 'کد', 'id', 'شناسه شخص') || NaN);
    // v10.0.32 (TD-974): a bank number Excel stored as a number longer than 15 digits has lost digits: row error
    const account = bankNumberCell(rawCell(raw, ['شماره حساب', 'حساب', 'accountnumber']), 'شماره حساب');
    const card = bankNumberCell(rawCell(raw, ['شماره کارت', 'کارت', 'cardnumber']), 'شماره کارت');
    const shaba = bankNumberCell(rawCell(raw, ['شماره شبا', 'شبا', 'sheba', 'shaba']), 'شماره شبا');
    return {
      // SheetJS leaves blank rows out and keeps each row's own number (counted from 0) in `__rowNum__`
      sheetRow: typeof raw.__rowNum__ === 'number' ? raw.__rowNum__ + 1 : i + 2,
      cellIssues: [account, card, shaba].flatMap(c => (c.issue ? [c.issue] : [])),
      row: {
        id: Number.isInteger(id) && id > 0 ? id : undefined,
        version: excelRowVersion(cell('نسخه', 'version')),
        name: cell('نام طرف حساب', 'نام', 'طرف حساب', 'نام مشتری', 'نام تامین کننده', 'نام شرکت', 'عنوان', 'name'),
        contactName: cell('شخص رابط', 'مدیر', 'نام رابط', 'رابط', 'contact', 'contactname'),
        // v10.0.32 (TD-974): a numeric phone cell gets its leading zero back
        phone: phoneCellText(rawCell(raw, ['شماره تماس', 'تلفن', 'موبایل', 'تلفن همراه', 'phone', 'mobile'])),
        partyType: parsePartyTypeCell(cell('نوع طرف حساب', 'نوع', 'نقش', 'نوع شخص', 'partytype', 'type')),
        supplierCategory: cell('دسته تامین', 'دسته تامین متریال', 'دسته', 'رسته', 'suppliercategory'),
        groupName: cell(CUSTOMER_GROUP_LABEL, 'گروه', 'customergroup', 'group'),
        paymentDays: cell(PAYMENT_DAYS_LABEL, 'مهلت پرداخت', 'paymentdays'),
        discountPercent: cell(CUSTOMER_DISCOUNT_PERCENT_LABEL, 'تخفیف همیشگی', 'discountpercent'),
        country: cell('کشور', 'country'),
        province: cell('استان', 'province'),
        city: cell('شهر', 'city'),
        address: cell('آدرس کامل', 'آدرس', 'نشانی', 'address'),
        bankName: cell('نام بانک', 'بانک', 'bank', 'bankname'),
        accountNumber: account.text,
        cardNumber: card.text,
        shaba: shaba.text,
        website: cell('وب‌سایت', 'وبسایت', 'سایت', 'website'),
        email: cell('ایمیل', 'پست الکترونیک', 'email'),
        instagram: cell('اینستاگرام', 'instagram'),
        notes: cell('یادداشت', 'توضیحات', 'notes', 'description'),
      },
    };
  });
}

/** What the user answered for a row, with the party the question was about */
export type PartyRowDecisions = Readonly<Record<number, { decision: PartyImportDecision; partyId: number }>>;

export interface PlannedSheetRow extends PartySheetRow {
  plan: PartyImportPlan<PlannedParty>;
  /** the row asked for a decision before the answer, so the answer stays changeable */
  question: Extract<PartyImportPlan<PlannedParty>, { action: 'ask' }> | null;
}

/** Every row's plan in file order, each after the rows above it, as the server applies them */
export function planPartySheet(
  rows: readonly PartySheetRow[], parties: readonly PlannedParty[], updateIfExists: boolean, decisions: PartyRowDecisions, groups: PartyGroups = [],
): PlannedSheetRow[] {
  const index = new PartyIndex<PlannedParty>(parties);
  return rows.map(item => {
    if (item.cellIssues.length) return { ...item, question: null, plan: { action: 'error', message: item.cellIssues.join(' | ') } };
    const asked = planPartyRow(index, item.row, updateIfExists, groups);
    const answer = decisions[item.sheetRow];
    const row = asked.action === 'ask' && answer ? { ...item.row, decision: answer.decision, decisionPartyId: answer.partyId } : item.row;
    const plan = row === item.row ? asked : planPartyRow(index, row, updateIfExists, groups);
    const after = partyAfterPlan(plan, item.sheetRow);
    if (after) index.set(after);
    return { ...item, row, plan, question: asked.action === 'ask' ? asked : null };
  });
}

/** The rows the window sends: those that create or change a party */
export const isWritingRow = (row: PlannedSheetRow): boolean =>
  row.plan.action === 'create' || (row.plan.action === 'update' && row.plan.changes.length > 0);

/** The rows as the server takes them, each with what its preview showed: the party it updates at that version, or a new one */
export function partyImportPayload(rows: readonly PlannedSheetRow[]) {
  return rows.filter(isWritingRow).map(({ sheetRow, row, plan }) => ({
    sheetRow, ...row, seen: plan.action === 'update' ? { partyId: plan.party.id, version: Number(plan.party.version) } : null,
  }));
}

/** What an answer means for a row that matched by phone alone, by name with another phone, or by a name spelled almost the same */
export function partyDecisionLabel(by: PartyQuestion, decision: PartyImportDecision): string {
  if (decision === 'separate') return 'طرف حساب دیگری است';
  if (by === 'name') return 'همان است و شماره‌اش عوض شود';
  return decision === 'same' ? 'همان است و نامش بماند' : 'همان است و نامش عوض شود';
}
