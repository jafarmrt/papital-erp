import { describe, expect, it } from 'vitest';
import { SITE_ORDER_OPEN_STATUSES } from '../../services/documents/siteOrderLock';
import { OPEN_ORDER_STATUSES } from '../../lib/storefront/storefrontOrderRules';
import { TREASURY_SITE_ORDER_OPEN_STATUSES } from '../../services/accounting/treasury/siteOrderSettlement';

describe('open site order guard of the documents package (v12 phase 7)', () => {
  it('guards exactly the storefront open statuses, so a new open status cannot slip past the guard', () => {
    expect([...SITE_ORDER_OPEN_STATUSES].sort()).toEqual([...OPEN_ORDER_STATUSES].sort());
  });

  it('the treasury guard (v12 phase 10, TD-1393) guards the same statuses', () => {
    expect([...TREASURY_SITE_ORDER_OPEN_STATUSES].sort()).toEqual([...OPEN_ORDER_STATUSES].sort());
  });
});
