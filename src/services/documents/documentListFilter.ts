import { and, eq, gte, inArray, isNull, lte, sql, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { documents } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { foldedContains } from '../../lib/search/searchSql.js';
import { NO_PROJECT_FILTER } from '../../lib/transactions/documentProject.js';
import { NO_SELLER_FILTER } from '../../lib/reports/saleSeller.js';
import { SELLER_DOCUMENT_TYPES } from '../../lib/transactions/documentSeller.js';
import { overdueDocumentIds } from './documentDueDate.js';
import { documentPartyCondition } from './documentParty.js';
import { awaitingApprovalCondition } from './invoiceApproval.service.js';
import type { GetDocumentsFilter } from './types.js';

/** The rows of `documents` a filter names, whatever the page: the list and the totals above it read the same documents. */
export async function documentListWhere(filter: GetDocumentsFilter): Promise<SQL | undefined> {
  const conditions = [eq(documents.isDeleted, 0)];

  if (filter.type && filter.type !== 'all') {
    conditions.push(eq(documents.type, filter.type));
  }
  if (filter.types && filter.types.length > 0) {
    conditions.push(inArray(documents.type, filter.types));
  }
  const orAlso = (condition: SQL) => (filter.alsoIds?.length ? sql`(${condition} OR ${inArray(documents.id, filter.alsoIds)})` : condition);
  if (filter.buyerName !== undefined) {
    conditions.push(orAlso(sql`btrim(${documents.buyerName}) = ${filter.buyerName.trim()}::text`));
  }
  if (filter.party) {
    conditions.push(orAlso(documentPartyCondition(filter.party)));
  }
  if (filter.status && filter.status !== 'all') {
    conditions.push(eq(documents.status, filter.status));
  }
  // v10.0.103 (TD-1197): چند وضعیت با هم (پیش‌فاکتورها و پیش‌نویس‌های فروش جعبه «پیش فاکتورهای باز»)
  if (filter.statuses && filter.statuses.length > 0) conditions.push(inArray(documents.status, filter.statuses));
  // V3.1.46 (TD-070): فیلتر پروژه‌محور اسناد
  if (filter.projectId !== undefined && filter.projectId !== null && String(filter.projectId).trim() !== '' && String(filter.projectId) !== 'all') {
    const projId = Number(filter.projectId);
    if (String(filter.projectId) === NO_PROJECT_FILTER) conditions.push(isNull(documents.projectId));
    else if (!isNaN(projId) && projId > 0) {
      conditions.push(eq(documents.projectId, projId));
    }
  }
  if (filter.sellerId) conditions.push(filter.sellerId === NO_SELLER_FILTER ? sql`(${isNull(documents.sellerPersonnelId)} AND ${inArray(documents.type, [...SELLER_DOCUMENT_TYPES])})` : eq(documents.sellerPersonnelId, Number(filter.sellerId)));
  // one parameter for all of them: a list would be one for each, of which PostgreSQL takes 65,535
  if (filter.overdue) conditions.push(sql`${documents.id} = ANY(${`{${(await overdueDocumentIds(orm, await businessTodayIsoDate())).join(',')}}`}::int[])`);
  if (filter.awaitingApproval) conditions.push(awaitingApprovalCondition());
  if (filter.where) conditions.push(filter.where);
  if (filter.startDate) {
    conditions.push(gte(documents.date, filter.startDate));
  }
  if (filter.endDate) {
    const endCondition = filter.endDate.length <= 10 ? filter.endDate + 'T23:59:59.999Z' : filter.endDate;
    conditions.push(lte(documents.date, endCondition));
  }
  // v11 phase 6.3p (U8): one search rule (`foldedContains`), so a buyer's phone in Latin digits finds the invoice
  const searched = foldedContains([
    documents.refNumber, documents.buyerName, documents.notes, documents.user, documents.buyerPhone, documents.buyerCity, documents.paperNumber,
  ], filter.search);
  if (searched) conditions.push(searched);

  return and(...conditions);
}
