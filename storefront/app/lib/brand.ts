// v12 phase 10a: the brand's name, motto and Instagram page were fixed here; they now come from the ERP's «اطلاعات
// فروشگاه» (`shopInfo.ts`), with the same words while a field is empty.

export const SORT_TITLES = {
  default: 'پیشنهاد ما',
  newest: 'تازه‌ترین',
  price_asc: 'ارزان‌ترین',
  price_desc: 'گران‌ترین',
} as const;

export const productPath = (slug: string) => `/p/${slug}`;
export const collectionPath = (name: string) => `/collections/${encodeURIComponent(name)}`;
/** v12 phase 12a (start plan §9.2): a category's own address; the old `/products?category=` is sent here (301) */
export const categoryPath = (name: string) => `/categories/${encodeURIComponent(name)}`;
export const mediaPath = (sha256: string, thumb = false) => `/media/${sha256}${thumb ? '-thumb' : ''}.webp`;
/** v11 phase 8.5b: a «صفحهٔ ویژه» (a campaign page); its slug is lowercase Latin, so it needs no encoding */
export const campaignPath = (slug: string) => `/campaigns/${slug}`;

/** The colours of the installed app and the browser bar: the site's page and header ground (app.css --papital-page, the brand book's page colour), as the theme-color of every page */
export const PWA_THEME = { background: '#f8fbff', theme: '#f8fbff' } as const;

/**
 * Brand redesign piece D: the social card of a page that has no image of its own (the brand book's v02 `og-image.jpg`,
 * 1200x630: the logo, the motto in Doran and the address on the mist ground; the logo sits in the middle square, so a
 * square crop in a messenger keeps it). A page's own image, set in the ERP, always comes first.
 */
export const DEFAULT_SHARE_IMAGE = { path: '/og-image.jpg', width: 1200, height: 630 } as const;

/** Site review fix 3d (ر۷): where a buyer who signed in, signed up or set a password goes when no page asked for them */
export const ACCOUNT_HOME = '/account';
