/**
 * v12: where goods went whose purchase price was corrected after they left the stock. The outgoing row's own voucher decides
 * it: the cost of sales, a consumption without a project, waste, a stock difference, or the work in progress of one project.
 */
export type PriceShareUse = 'sale' | 'consumption' | 'waste' | 'count' | `project:${number}`;

export const projectOfUse = (use: PriceShareUse): number | null => (use.startsWith('project:') ? Number(use.slice('project:'.length)) : null);

export const PRICE_SHARE_TITLES: Record<Exclude<PriceShareUse, `project:${number}`> | 'project', string> = {
  sale: 'بهای تمام‌شدهٔ فروش',
  consumption: 'مصرف مواد بی پروژه',
  waste: 'ضایعات',
  count: 'کسری و اضافات انبار',
  project: 'پروژهٔ تولید',
};

export const priceShareTitle = (use: PriceShareUse): string => PRICE_SHARE_TITLES[projectOfUse(use) === null ? (use as keyof typeof PRICE_SHARE_TITLES) : 'project'];
