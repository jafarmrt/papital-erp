import type { Request } from 'express';
import { eq } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { appSettings } from '../../db/schema.js';
import { logActivity } from '../../lib/auditLogger.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { STOREFRONT_REVIEW_SETTING_KEYS as KEYS } from '../../lib/storefront/storefrontReviewContracts.js';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): the switch «نظر خریداران روی سایت باشد»
 * (`sf_reviews_enabled`, off by default, `AGENTS.md` §1.9b), apart from the reviews so the catalog's public settings
 * read it without their code.
 */
/** Whether «نظر خریداران روی سایت باشد» is on */
export async function reviewsOn(executor: DbExecutor): Promise<boolean> {
  const [row] = await executor.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEYS.enabled));
  return row?.value === '1';
}

/** `PUT /api/storefront/reviews/site`: the switch takes the state it is sent; a repeat changes nothing and writes no second audit row */
export async function setReviewsOnSite(req: Request, enabled: boolean): Promise<{ enabled: boolean }> {
  await orm.transaction(async (tx) => {
    await tx.insert(appSettings).values({ key: KEYS.enabled, value: '0' }).onConflictDoNothing({ target: appSettings.key });
    const [row] = await tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEYS.enabled)).for('update');
    const before = row?.value === '1';
    if (before === enabled) return;
    await tx.update(appSettings).set({ value: enabled ? '1' : '0' }).where(eq(appSettings.key, KEYS.enabled));
    await logActivity({
      req, tx, action: 'SETTING_CHANGE', entity: 'فروشگاه سایت', entityId: 'reviews',
      description: enabled ? 'نظر خریداران روی سایت روشن شد؛ نظرهای پذیرفته روی سایت آمد' : 'نظر خریداران روی سایت خاموش شد؛ نظرها در ERP می‌مانند', details: { before: { enabled: before }, after: { enabled } },
    });
  });
  invalidateSettingsCache();
  return { enabled: await reviewsOn(orm) };
}

