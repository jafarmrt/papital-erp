/**
 * v12: where goods went whose purchase price was corrected after they left the stock. The outgoing row's own voucher decides
 * it: the cost of sales, a consumption without a project, waste, a stock difference, or the work in progress of one project.
 * `converted` is goods that a conversion made others of: those keep the cost they came in with, so the share stands on the stock
 * difference.
 * `donated` is the income of donated goods, which came in at the average cost of their day and follow it.
 */
export type PriceShareUse = 'sale' | 'consumption' | 'waste' | 'count' | 'converted' | 'donated' | `project:${number}`;

export const projectOfUse = (use: PriceShareUse): number | null => (use.startsWith('project:') ? Number(use.slice('project:'.length)) : null);

export const PRICE_SHARE_TITLES: Record<Exclude<PriceShareUse, `project:${number}`> | 'project', string> = {
  sale: 'بهای تمام‌شدهٔ فروش',
  consumption: 'مصرف مواد بی پروژه',
  waste: 'ضایعات',
  count: 'کسری و اضافات انبار',
  converted: 'کالای تبدیل‌شده',
  donated: 'درآمد کالای اهدایی',
  project: 'پروژهٔ تولید',
};

export const priceShareTitle = (use: PriceShareUse): string => PRICE_SHARE_TITLES[projectOfUse(use) === null ? (use as keyof typeof PRICE_SHARE_TITLES) : 'project'];
