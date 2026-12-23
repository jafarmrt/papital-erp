import type { RouteGuardRow } from '../../lib/routeGuardTable.js';

/**
 * Versions ratchet (AGENTS.md §2.7): a `PUT` or `PATCH` route refuses an edit that does not say which version of the record it was
 * made from (`version` in its `validate` schema), so a save never lands on a colleague's newer one. The routes that need none are
 * listed with the reason, and the ones still to do on their own; both lists only shrink: a new edit route without a version, a
 * listed route that asks for one (or is gone) and a longer list all turn the test red. A form saved with POST is named by hand in
 * `POST_SAVES`, because the method does not tell it from a new record.
 */
export const EDIT_ROUTES_WITHOUT_VERSION: Record<string, string> = {
  // the version is asked for by a refinement of the body, which the route table does not see; each has its own test
  'PUT /api/customers/:id': 'refined body',
  'PUT /api/documents/:id': 'refined body',
  'PUT /api/items/:id': 'refined body',
  'PUT /api/projects/:id': 'refined body',

  // one step from one state to another: the row is locked and a step from any other state is refused
  'PUT /api/accounting/cheques/:id/status': 'state step',
  'PATCH /api/accounting/cheques/:id/status': 'state step',
  'PUT /api/accounting/vouchers/:id/status': 'state step',
  'PUT /api/crm/activities/:id/complete-followup': 'state step',
  'PUT /api/crm/activities/:id/reopen-followup': 'state step',
  'PUT /api/documents/:id/finalize': 'state step',
  'PUT /api/pending-materials/:id/reject': 'state step',

  // a user's own setting, mark or profile
  'PUT /api/messenger/preferences/mine': 'own',
  'PUT /api/notifications/:id/read': 'own',
  'PUT /api/notifications/read-all': 'own',
  'PUT /api/social/birthdays/:personnelId/greeting': 'own',
  'PUT /api/social/preferences': 'own',
  'PUT /api/storefront/v1/account/reviews/:slug': 'own',
  'PUT /api/users/profile': 'own',

  // one value that is replaced whole: a switch, a link, a file or an order
  'PUT /api/accounting/treasury/:id/document': 'one value',
  'PUT /api/media/assets/:id/content': 'one value',
  'PUT /api/media/assets/:id/poster': 'one value',
  'PUT /api/media/assets/order': 'one value',
  'PUT /api/media/sections/order': 'one value',
  // only the cells the user changed are sent, one value each
  'PUT /api/projects/:id/product-progress': 'one value',
  'PUT /api/storefront/news/site': 'one value',
  'PUT /api/storefront/reviews/site': 'one value',
  'PUT /api/storefront/stock-alerts/site': 'one value',
  'PUT /api/storefront/wishlist/site': 'one value',
};

/** Forms that two people could still save over each other */
export const EDIT_ROUTES_VERSION_PENDING = new Set([
  'PUT /api/accounting/cheques/:id/allocations',
  'PUT /api/accounting/treasury/:id/allocations',
  'PUT /api/events/dlq/:id/payload',
  'PUT /api/messenger/bots/:messenger',
  'PUT /api/piecework/eidi-rates/:year',
  'PUT /api/piecework/statutory-rates/:year',
]);

/** Forms that save an existing record with POST: whether the route asks for its version */
export const POST_SAVES: Record<string, 'versioned' | 'pending'> = {
  'POST /api/transfers': 'versioned',
  'POST /api/transfers/:code': 'versioned',
  'POST /api/workflow/definitions': 'pending',
  'POST /api/workflow/positions': 'pending',
  'POST /api/settings': 'pending',
  'POST /api/accounting/mappings': 'pending',
  'POST /api/piecework/personnel-rates': 'pending',
};

/** The sizes the lists may not pass; lower them when a list gets shorter */
const WITHOUT_VERSION_MOST = 28;
const PENDING_MOST = 11;

const EDIT_METHODS = new Set(['PUT', 'PATCH']);

export function editRouteVersionViolations(rows: RouteGuardRow[]): string[] {
  const violations: string[] = [];
  const unversioned = new Set<string>();
  for (const row of rows) {
    if (!EDIT_METHODS.has(row.method) || row.requiresVersion) continue;
    const key = `${row.method} ${row.path}`;
    unversioned.add(key);
    if (!(key in EDIT_ROUTES_WITHOUT_VERSION) && !EDIT_ROUTES_VERSION_PENDING.has(key)) violations.push(`${key}: an edit without the version of its record`);
  }
  for (const key of [...Object.keys(EDIT_ROUTES_WITHOUT_VERSION), ...EDIT_ROUTES_VERSION_PENDING]) {
    if (!unversioned.has(key)) violations.push(`${key}: listed without a version but it asks for one or no longer exists; remove it from the list`);
  }
  for (const [key, state] of Object.entries(POST_SAVES)) {
    const row = rows.find(r => `${r.method} ${r.path}` === key);
    if (!row) violations.push(`${key}: listed as a save with POST but it no longer exists`);
    else if (row.requiresVersion !== (state === 'versioned')) violations.push(`${key}: listed as ${state}, but it ${row.requiresVersion ? 'asks' : 'does not ask'} for the version`);
  }
  const listed = Object.keys(EDIT_ROUTES_WITHOUT_VERSION).length;
  const pending = EDIT_ROUTES_VERSION_PENDING.size + Object.values(POST_SAVES).filter(state => state === 'pending').length;
  if (listed !== WITHOUT_VERSION_MOST) violations.push(`${listed} edit routes are listed without a version, the limit is ${WITHOUT_VERSION_MOST}`);
  if (pending !== PENDING_MOST) violations.push(`${pending} forms are still to do, the limit is ${PENDING_MOST}`);
  return violations;
}

/** The check of the case `sec_edit_routes_versioned` */
export async function checkEditRouteVersions(rows: RouteGuardRow[]): Promise<string> {
  const violations = editRouteVersionViolations(rows);
  if (violations.length > 0) throw new Error(`${violations.length} edit routes: ${violations.join(' | ')}`);
  return `${PENDING_MOST} forms still to do`;
}
