import { compactSearchText } from '../search/searchText.js';

/**
 * v12: the group of a customer («گروه مشتری», `customers.group_id`): shops, end customers, companies, buyers of the site. Unlike
 * tags, of which a party may have many, a customer is in at most one group, so the sales and the receivables of the groups add up
 * to the whole. Reports read the group a customer is in today, also for past sales. Rules shared by the server and the forms.
 */
export const CUSTOMER_GROUP_LABEL = 'گروه مشتری';
export const NO_CUSTOMER_GROUP_LABEL = 'بی گروه';
/** The filter value for the customers in no group */
export const NO_CUSTOMER_GROUP_FILTER = 'none';
/** `groupId` of a list or a report: a group id, or the customers in no group */
export type CustomerGroupFilter = number | typeof NO_CUSTOMER_GROUP_FILTER;

export const CUSTOMER_GROUP_NAME_MAX = 40;
/** How many customers one «گذاشتن در گروه» takes */
export const CUSTOMER_GROUP_ASSIGN_MAX = 200;

export interface CustomerGroup {
  id: number;
  name: string;
}

/** A row of `GET /customers/groups` */
export interface CustomerGroupRow extends CustomerGroup {
  version: number;
  /** the customers an order of the site makes go in this group; at most one group has it */
  isSiteDefault: boolean;
  /** live parties in the group */
  customerCount: number;
}

/** What is wrong with a group's name, or null */
export function customerGroupNameError(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'نام گروه را بنویسید.';
  if (trimmed.length > CUSTOMER_GROUP_NAME_MAX) return `نام گروه حداکثر ${CUSTOMER_GROUP_NAME_MAX.toLocaleString('fa-IR')} نویسه است.`;
  if (trimmed === NO_CUSTOMER_GROUP_LABEL) return `«${NO_CUSTOMER_GROUP_LABEL}» نام مشتری‌های بی گروه در گزارش‌هاست؛ نام دیگری بنویسید.`;
  return null;
}

/** The filter as a query or a select says it: a group id, «بی گروه», or null for every customer (and for anything else) */
export function readCustomerGroupFilter(raw: unknown): CustomerGroupFilter | null {
  if (raw === NO_CUSTOMER_GROUP_FILTER) return NO_CUSTOMER_GROUP_FILTER;
  const id = typeof raw === 'number' || (typeof raw === 'string' && /^\d{1,10}$/.test(raw)) ? Number(raw) : 0;
  return Number.isSafeInteger(id) && id > 0 && id <= 2147483647 ? id : null;
}

/** The group an Excel cell names: the same name, else one that differs only in spacing or letters; null when there is none */
export function customerGroupOfCell<G extends CustomerGroup>(cell: string, groups: readonly G[]): G | null {
  const name = cell.trim().toLowerCase();
  const spelling = compactSearchText(cell);
  return groups.find(g => g.name.trim().toLowerCase() === name) ?? groups.find(g => compactSearchText(g.name) === spelling) ?? null;
}
