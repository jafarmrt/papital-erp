import { createHash } from 'node:crypto';
import type { StorefrontGroupPrices } from '@erp/storefront/storefrontBuyerContracts';
import { accountCall, sessionOf } from './account.server';

/**
 * v12 phase 10 (launch pack): the buyer group of the signed-in buyer and the products it prices, for the product page's
 * count (`lineLimit`). The ERP builds the group's whole price list for each ask, so a session's answer is kept a minute
 * in this process (by a hash of the session, never the session itself): a buyer opening one product after another asks
 * once. A guest, a buyer of no group (the ERP answers 403) and a session that ended (401) are «no group». Any other
 * answer (too many asks, an ERP that could not answer) is no group now and is asked again next time. The cart reads the prices
 * themselves fresh, as before.
 */
export interface BuyerGroup {
  group: string;
  /** the products the group may buy at its price */
  slugs: ReadonlySet<string>;
}

const NONE: BuyerGroup = { group: '', slugs: new Set() };
const KEPT_MS = 60_000;
const KEPT_MAX = 500;
const kept = new Map<string, { at: number; value: BuyerGroup }>();

export async function buyerGroup(request: Request): Promise<BuyerGroup> {
  const session = sessionOf(request);
  if (!session) return NONE;
  const key = createHash('sha256').update(session).digest('hex');
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < KEPT_MS) return hit.value;
  const answer = await accountCall<StorefrontGroupPrices>(request, 'GET', '/account/prices');
  const value: BuyerGroup = answer.data?.group
    ? { group: answer.data.group, slugs: new Set(answer.data.prices.map(p => p.slug)) }
    : NONE;
  // only a clear answer is kept: a group (200), a buyer of none (403) or a session that ended (401); a refusal for too many
  // asks (429) or an ERP that could not answer is asked again next time
  if ([200, 401, 403].includes(answer.status)) {
    kept.delete(key);
    if (kept.size >= KEPT_MAX) kept.delete(kept.keys().next().value as string);
    kept.set(key, { at: Date.now(), value });
  }
  return value;
}
