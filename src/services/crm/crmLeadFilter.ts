import { and, eq, gte, lte, type SQL } from 'drizzle-orm';
import { crmLeads } from '../../db/schema.js';
import { BadRequestError } from '../../errors/customErrors.js';
import { foldedContains } from '../../lib/search/searchSql.js';
import { leadCustomerHasTagCondition } from '../customers/customerTags.service.js';
import { leadCustomerCondition } from './crmLeadCustomerFilter.js';

/** The search conditions as they stand in the address of `GET /crm/leads` and `GET /crm/stats` */
export type LeadFilterQuery = Readonly<Record<string, unknown>>;

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
/** «all» is the choice of nothing */
const choiceOf = (value: unknown): string => (textOf(value) === 'all' ? '' : textOf(value));

/**
 * v12 evaluation: the live sales files under the page's search conditions, one rule for the lists and for the cards above them.
 * Before, the cards read no condition: with one seller picked the table had one file and the card still counted everyone's.
 * `filtered` is false when nothing narrows the list.
 */
export async function leadFilterConditions(query: LeadFilterQuery): Promise<{ where: SQL; filtered: boolean }> {
  const { customerId, assignedPersonnelId, tagId } = query;
  const conditions: SQL[] = [];

  // v9.0.15 (TD-429): مشتری با شناسه طرف حساب؛ پرونده قدیمی بی شناسه با نام برابر (`leadCustomerCondition`)
  const customerName = textOf(query.customerName);
  if (customerId && Number(customerId) > 0) conditions.push(await leadCustomerCondition(Number(customerId)));
  else if (customerName) conditions.push(eq(crmLeads.customerName, customerName));

  // v10.1.23 (N-02 بخش ۳): پرونده‌هایی که طرف حسابشان این برچسب را دارد
  if (tagId !== undefined && tagId !== '' && tagId !== 'all') {
    const tag = Number(tagId);
    if (!Number.isInteger(tag) || tag <= 0) throw new BadRequestError('برچسب انتخاب‌شده نامعتبر است.');
    conditions.push(leadCustomerHasTagCondition(crmLeads.customerId, tag));
  }

  const stage = choiceOf(query.stage);
  if (stage) conditions.push(eq(crmLeads.stage, stage));
  const status = choiceOf(query.status);
  if (status) conditions.push(eq(crmLeads.status, status));
  const source = choiceOf(query.source);
  if (source) conditions.push(eq(crmLeads.source, source));

  // V10-4.1: فیلتر فروشنده روی id پرسنل (سازگار با snapshot متنی قدیمی)
  const assignedTo = choiceOf(query.assignedTo);
  if (assignedPersonnelId && !isNaN(Number(assignedPersonnelId))) conditions.push(eq(crmLeads.assignedPersonnelId, Number(assignedPersonnelId)));
  else if (assignedTo) conditions.push(eq(crmLeads.assignedTo, assignedTo));

  const fromDate = textOf(query.fromDate);
  if (fromDate) conditions.push(gte(crmLeads.createdAt, fromDate));
  const toDate = textOf(query.toDate);
  if (toDate) conditions.push(lte(crmLeads.createdAt, toDate.length <= 10 ? `${toDate}T23:59:59.999Z` : toDate));

  // v11 phase 6.3p (U8): one search rule (`foldedContains`)
  const searched = foldedContains([crmLeads.title, crmLeads.customerName, crmLeads.company, crmLeads.phone, crmLeads.notes], query.search);
  if (searched) conditions.push(searched);

  return { where: and(eq(crmLeads.isDeleted, 0), ...conditions) as SQL, filtered: conditions.length > 0 };
}
