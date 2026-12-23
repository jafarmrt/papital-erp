// A stand-in for the ERP Storefront API (`/api/storefront/v1`, phase 8.1) for development, tests and the preview.
// It answers the same read routes (and, since 8.4b, the account routes) with the same contract (`src/lib/storefront/storefrontContracts.ts`) from a fixture
// folder: `catalog.json` ({ products: StorefrontProductDetail[] with itemId }), optional `settings.json` and
// `brand.json` ({ logo, favicon } data URLs), and `media/`.
// Fixtures with real photos stay outside the repository; `mock/sample` is a small synthetic one.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const dir = path.resolve(process.env.FIXTURE_DIR ?? path.join(import.meta.dirname, 'sample'));
const port = Number(process.env.MOCK_PORT ?? 3901);
const key = process.env.MOCK_API_KEY ?? 'preview-key';
const PAGE_MAX = 60;
const SORTS = ['default', 'newest', 'price_asc', 'price_desc'];

/** STOREFRONT_QUERY_TEXT_MAX and STOREFRONT_SLUG_MAX of src/lib/storefront/storefrontRules.ts */
const TEXT_MAX = 100;
const SLUG_MAX = 120;
const { products } = JSON.parse(await readFile(path.join(dir, 'catalog.json'), 'utf8'));
// v12 phase 11b: MOCK_SALE_ENDS (a day, YYYY-MM-DD) puts every item with a price before on a timed sale to that day; the
// price before is then the sale's base price, as the ERP sends it
if (process.env.MOCK_SALE_ENDS) for (const p of products) if (p.compareAtPrice) p.saleEndsOn = process.env.MOCK_SALE_ENDS;
let pricesAsked = 0;
// v12 phase 10 (launch pack): MOCK_STOCK as JSON `{ slug: { status, quantity } }` gives those products that stock (a
// quantity: the count on the site, as an ERP whose shop shows counts)
for (const [slug, stock] of Object.entries(process.env.MOCK_STOCK ? JSON.parse(process.env.MOCK_STOCK) : {})) {
  const product = products.find(p => p.slug === slug);
  if (product) product.stock = stock;
}
const settings = await readFile(path.join(dir, 'settings.json'), 'utf8').then(JSON.parse).catch(() => ({
  currency: 'IRR',
  payment: { cardNumber: '', cardHolder: '', bankName: '', iban: '' },
  freeShippingThreshold: '',
  reservationHours: 24,
  stockDisplay: 'status',
  whatsapp: '',
  shippingMethods: [],
}));

// v11 phase 8.4b: the SMS sign-in, on unless MOCK_SMS_LOGIN=0
settings.smsLogin = process.env.MOCK_SMS_LOGIN !== '0';
// v12 phase 8e: the email codes, off unless MOCK_EMAIL_LOGIN=1 (or /__mock/email-login?on=1); the right code is 654321
settings.emailLogin = process.env.MOCK_EMAIL_LOGIN === '1';
// v11 phase 8.2: ordering (the cart and checkout), on only with MOCK_ORDERING=1; the card to pay to is a made-up one
settings.ordering = process.env.MOCK_ORDERING === '1';
// v12 phase 12c: «علاقه‌مندی‌ها روی سایت باشد», off unless MOCK_WISHLIST=1 (or `/__mock/wishlist?on=1`); each account's
// kept products in memory, the newest first; MOCK_WISHLIST_GONE (a slug) is a kept product no longer on the site
settings.wishlist = process.env.MOCK_WISHLIST === '1';
const wishlists = new Map();
const keptAt = new Map();
let keptSeq = 0;
let wishlistReads = 0;
// `/__mock/wishlist?fail=409|503` answers the next added product so (a full list, a shop that cannot answer)
let wishlistFail = 0;
// `/__mock/wishlist?failSaved=1`: the next read of the saved list is 503
let wishlistSavedFail = false;
let wishlistSavedFails = 0;
// v12 phase 12d: «خبر موجود شدن روی سایت باشد», off unless MOCK_STOCK_ALERTS=1 (or `/__mock/stock-alerts?on=1`); each
// account's requests in memory, the newest first. `/__mock/stock-alerts?channel=sms|email|none` is the way a message
// would go (sms by default); `?fail=409|503` answers the next request so (409: a full list)
settings.stockAlerts = process.env.MOCK_STOCK_ALERTS === '1';
// site review fix 2: MOCK_STOCK_ALERTS_REACHABLE=0 as «ورود و خرید بدون کد تأیید» (no code proves a phone or an email), =1
// as a shop that can prove one; unset, the key is absent, as from an ERP before the fix
if (process.env.MOCK_STOCK_ALERTS_REACHABLE) settings.stockAlertsReachable = process.env.MOCK_STOCK_ALERTS_REACHABLE === '1';
const stockAlerts = new Map();
let alertChannel = 'sms';
let alertFail = 0;
let alertSeq = 0;
// v12 phase 12e: «نظر خریداران روی سایت باشد», off unless MOCK_REVIEWS=1 (or `/__mock/reviews?on=1`). The reviews in
// memory: `/__mock/reviews?seed=<slug>&stars=4&name=…&text=…` adds an accepted one, `?eligible=<slug>` lets every account
// review that product (as a delivered order of it would), `?accept=<id>` accepts one, `?fail=503` answers the next write so
// (`?fail=409` as the shop's «فردا دوباره بنویسید»), `?before=<slug>` as an item the account's earlier holder reviewed,
// `?reset` forgets them all
settings.reviews = process.env.MOCK_REVIEWS === '1';
const reviews = [];
const reviewable = new Set();
const reviewedBefore = new Set();
let reviewSeq = 0;
let reviewFail = 0;
const shownReviews = slug => reviews.filter(r => r.slug === slug && r.status === 'accepted' && !r.removed);
const ratingOf = (slug) => {
  const shown = settings.reviews ? shownReviews(slug) : [];
  if (!shown.length) return null;
  return { average: Math.round((shown.reduce((a, r) => a + r.stars, 0) / shown.length) * 10) / 10, count: shown.length };
};
if (settings.ordering && !settings.payment.cardNumber) settings.payment = { cardNumber: '6037990000000000', cardHolder: 'فروشگاه نمونه', bankName: 'بانک نمونه', iban: 'IR000000000000000000000000' };

const brand = await readFile(path.join(dir, 'brand.json'), 'utf8').then(JSON.parse).catch(() => ({ logo: '', favicon: '' }));
// phase 8.5: the old-address redirects (`redirects.json`, a list of { from, kind, target }) and the search and statistics
// settings (`seo.json`, or MOCK_SEO as JSON for a test); both optional
// MOCK_REDIRECTS (JSON) takes the file's place, so a test brings its own list
const redirectList = process.env.MOCK_REDIRECTS ? JSON.parse(process.env.MOCK_REDIRECTS) : await readFile(path.join(dir, 'redirects.json'), 'utf8').then(JSON.parse).catch(() => []);
const seo = process.env.MOCK_SEO ? JSON.parse(process.env.MOCK_SEO) : await readFile(path.join(dir, 'seo.json'), 'utf8').then(JSON.parse).catch(() => ({
  verification: { google: '', bing: '' }, analytics: { provider: 'none', id: '', url: '' }, alternateSiteUrl: '',
}));

// phase 8.5b: «صفحه‌های ویژه» on the site now (`campaigns.json`, a list of pages whose `products` are slugs of the catalog;
// MOCK_CAMPAIGNS=0 for none)
const campaignList = process.env.MOCK_CAMPAIGNS === '0' ? [] : await readFile(path.join(dir, 'campaigns.json'), 'utf8').then(JSON.parse).catch(() => []);
// v12 phase 11c: with MOCK_SALE_ENDS a page goes with a 20% sale to that day (its percent and last day), as a page whose sale is on
const campaignSale = process.env.MOCK_SALE_ENDS ? { percent: 20, endsOn: process.env.MOCK_SALE_ENDS } : null;
// site design piece 10: with MOCK_COUNTDOWN (an ISO moment) every page counts down to it, and to MOCK_PAGE_COUNTDOWN (else
// the same moment) for a buyer not told of the sale; MOCK_CAMPAIGN_FACTS (JSON) are the «کارت خبر» of a page without its own
const countdownTo = process.env.MOCK_COUNTDOWN || null;
const pageCountdownTo = process.env.MOCK_PAGE_COUNTDOWN || countdownTo;
const campaignFacts = process.env.MOCK_CAMPAIGN_FACTS ? JSON.parse(process.env.MOCK_CAMPAIGN_FACTS) : [];
// site design piece 11: MOCK_CAMPAIGN_PARTS (JSON `{ parts, partsFirst, listTitle }`, a row of products naming catalog slugs)
// for every page; none by default, as an ERP not yet updated
const campaignParts = process.env.MOCK_CAMPAIGN_PARTS ? JSON.parse(process.env.MOCK_CAMPAIGN_PARTS) : {};
const campaignSummary = ({ slug, title, summary, hero, homeBanner, endsOn, sale }) => ({
  slug, title, summary, hero, homeBanner, endsOn, sale: sale ?? campaignSale, countdownTo, pageCountdownTo,
});
// v12 phase 10 (launch pack): pages whose days are over while they are still on (MOCK_ENDED_CAMPAIGNS as JSON, a list of
// `{ slug, title, products }` with catalog slugs); none by default, as an ERP not yet updated (it answers 404)
const endedCampaignList = process.env.MOCK_ENDED_CAMPAIGNS ? JSON.parse(process.env.MOCK_ENDED_CAMPAIGNS) : [];
// v12 phase 10a: «اطلاعات فروشگاه»; every field empty (the site keeps its own words) unless MOCK_SHOP_INFO gives the answer
// as JSON (MOCK_SHOP_INFO=fail answers 500 and MOCK_SHOP_INFO=missing 404, as an ERP not yet updated does)
const shopInfoMode = process.env.MOCK_SHOP_INFO ?? '';
let pagesMode = process.env.MOCK_PAGES ?? '';
// v12 phase 10d: «خبرهای سایت». By default the switch «خبرها روی سایت بیایند» is off (no item, as an updated ERP whose shop
// has not turned it on). MOCK_NEWS as JSON gives `{ enabled, pageSize, items }`, the items as the ERP answers one, the
// newest first; MOCK_NEWS=fail answers 500 and MOCK_NEWS=missing 404 for all three addresses (an ERP not yet updated).
const newsMode = process.env.MOCK_NEWS ?? '';
const news = newsMode.startsWith('{') ? JSON.parse(newsMode) : { enabled: false, items: [] };
/** how many times each page of the list of news was asked for (`/__mock/news-reads`), so a test can see what the site kept to itself */
const newsReads = {};
// v12 phase 10e: «کالکشن‌های سایت». MOCK_COLLECTIONS as JSON gives the list as the ERP answers it (`[{ name, intro, image,
// moreHref }]`); none by default. MOCK_COLLECTIONS=fail answers 500 and MOCK_COLLECTIONS=missing 404 (an ERP not yet updated).
const collectionsMode = process.env.MOCK_COLLECTIONS ?? '';
const collectionTexts = collectionsMode.startsWith('[') ? JSON.parse(collectionsMode) : [];
// site design piece 15: one collection's page (`GET /collections/:name`). MOCK_COLLECTION_PAGES as JSON maps a name to the
// answer (`{ name, intro, image, moreHref, headerStyle, mobileImage, gridImage, gridCaption, parts, others }`, its parts
// naming catalog slugs for their products as a page's do); a name it does not give is 404, as an ERP not yet updated, and
// a name whose answer is the word `fail` is 500
const collectionPages = (process.env.MOCK_COLLECTION_PAGES ?? '').startsWith('{') ? JSON.parse(process.env.MOCK_COLLECTION_PAGES) : {};
// v12 phase 10e: «صفحهٔ اصلی». Not published (404) unless MOCK_HOME gives the answer as JSON (`{ seoTitle, seoDescription,
// shareImage, updatedAt, sections }`, a «معرفی کالکشن» naming catalog slugs for its products; a slider as the ERP sends it,
// with its `layout`, each slide's `kicker` and its `shortcuts` since site design piece 9); MOCK_HOME=fail answers 500.
// `GET /__mock/home?mode=fail|ok|none|empty|nothing|gone` changes it while a test runs (the site must keep the copy it read last).
let homeMode = process.env.MOCK_HOME ?? '';
const homeAnswer = homeMode.startsWith('{') ? JSON.parse(homeMode) : null;
if (homeAnswer) homeMode = 'ok';
/** how many times `/home` was asked for, for a test of how often the site asks */
let homeReads = 0;
const previews = process.env.MOCK_PREVIEWS ? JSON.parse(process.env.MOCK_PREVIEWS) : {};
const previewMedia = (process.env.MOCK_PREVIEW_MEDIA ?? '').split(',').filter(Boolean);
let previewReads = 0;
let previewKeysInAddress = 0;
/**
 * A page of MOCK_PAGES or MOCK_PREVIEWS as the ERP answers it: a «ردیف محصولات» names catalog slugs, sent as their cards;
 * so does each spot of a «خرید از روی عکس» (site design piece 13), whose `product` may be a slug
 */
const cardOfSlug = entry => (typeof entry === 'string' ? products.find(p => p.slug === entry) && card(products.find(p => p.slug === entry)) : entry);
const withCards = page => ({
  ...page,
  sections: (page.sections ?? []).map((section) => {
    // a slug is a product of the catalog; an object is sent as it is (a test's own card, in whatever shape)
    if (section.kind === 'products') return { ...section, products: (section.products ?? []).map(cardOfSlug).filter(Boolean) };
    if (section.kind === 'shopPhoto') return { ...section, spots: (section.spots ?? []).map(spot => ({ ...spot, product: cardOfSlug(spot.product) })).filter(spot => spot.product) };
    return section;
  }),
});
/** A home page as the ERP answers it: the products of a «معرفی کالکشن», of a «ردیف محصولات» and of a photo's spots named by slug are sent as their cards */
const homeWithCards = home => ({
  ...home,
  sections: (home.sections ?? []).map((section) => {
    if (section && (section.kind === 'collectionIntro' || section.kind === 'products')) return { ...section, products: (section.products ?? []).map(cardOfSlug).filter(Boolean) };
    return section?.kind === 'shopPhoto' ? withCards({ sections: [section] }).sections[0] : section;
  }),
});
const pageList = pagesMode.startsWith('[') ? JSON.parse(pagesMode) : [];
const shopInfo = shopInfoMode && shopInfoMode !== 'fail' && shopInfoMode !== 'missing' ? JSON.parse(shopInfoMode) : {
  brand: { name: '', fullName: '', tagline: '' }, footerNote: '',
  contact: { address: '', postalCode: '', phone: '', mobile: '', email: '', hours: '' },
  social: { instagram: '', telegram: '', youtube: '', aparat: '', linkedin: '' },
  copyright: '', shipping: { title: '', lines: [] }, alternateSiteLabel: '', enamad: { linkUrl: '', imageUrl: '' }, whatsappFloat: '',
  // v12 phase 10 (launch pack): «بازگشت کالا» not said
  returns: { days: null, fees: '' },
};
// v12 phase 9c: the menus of «فهرست‌های سایت»; every place off (null) unless MOCK_MENUS names them as JSON
// (MOCK_MENUS=fail answers 500, to test the site's fallback)
const menusFail = process.env.MOCK_MENUS === 'fail';
const menuPlaces = { header: null, drawer: null, footer: null, bottom: null, ...(process.env.MOCK_MENUS && !menusFail ? JSON.parse(process.env.MOCK_MENUS) : {}) };

// v12 phase 10g, part 2: the bar and the pop-up of «اعلان‌های سایت»; none unless MOCK_NOTICES names them as JSON
// (MOCK_NOTICES=fail answers 500 and MOCK_NOTICES=missing 404, as a site switched off or an ERP not yet updated does,
// to test that the site then shows no notice and no error)
const noticesFail = process.env.MOCK_NOTICES === 'fail';
const noticesMissing = process.env.MOCK_NOTICES === 'missing';
const noticeData = { bar: null, popup: null, ...(process.env.MOCK_NOTICES && !noticesFail && !noticesMissing ? JSON.parse(process.env.MOCK_NOTICES) : {}) };
let noticeReads = 0;

const fold = s => String(s).toLowerCase().replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/[‌\s]+/g, ' ');
// v12 (package 6): the search by words, in short (the ERP's own rule is src/lib/storefront/storefrontSearch.ts)
const wordsOf = s => fold(s).split(/[\s،؟!]+/).filter(Boolean);
const searchTextOf = p => fold([p.name, p.sku, p.category, ...p.collections, p.color ?? '', p.material ?? '', p.description ?? ''].join('\n')).replace(/ /g, '');
// v12 phase 10h: «قیمت پیش از تخفیف» and its «٪», as the ERP sends them (null for an item without one)
// site design piece 7: `hover`, the item's second photo (the first of its photos that is not the cover), null with one photo
const card = ({ slug, sku, name, category, collections, retailPrice, compareAtPrice = null, discountPercent = null, saleEndsOn = null, stock, cover, images = [] }) => ({
  slug, sku, name, category, collections, retailPrice, compareAtPrice, discountPercent, saleEndsOn, stock, cover,
  hover: cover ? images.find(image => image.sha256 !== cover.sha256) ?? null : null,
  ...(ratingOf(slug) ? { rating: ratingOf(slug) } : {}),
});
// like the ERP: the transfer code links items of one design («هم‌طرح») and is never sent
// (nor is the day of the last change, which only the feed carries)
const detail = ({ itemId: _id, transferCode, updatedAt: _changed, ...rest }) => ({
  compareAtPrice: null, discountPercent: null, saleEndsOn: null,
  ...rest,
  ...(ratingOf(rest.slug) ? { rating: ratingOf(rest.slug) } : {}),
  // like the ERP since site design piece 7: the second photo, as on the cards
  hover: rest.cover ? (rest.images ?? []).find(image => image.sha256 !== rest.cover.sha256) ?? null : null,
  sameDesign: transferCode ? products.filter(p => p.transferCode === transferCode && p.slug !== rest.slug).slice(0, 12).map(card) : [],
});
const cmp = (a, b) => (BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0);
const facet = values => {
  const counts = new Map();
  for (const v of values) if (v && v.trim()) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, 'fa'));
};

// v11 phase 8.4b: buyer accounts in memory. The SMS code is always 123456; a proof is `pp_mock` + the phone; the one
// set-password link is pw_mocklink0001. `GET /__mock/last` (without the key) tells the tests what the site sent last.
const accounts = new Map();
const sessions = new Map();
let last = { clientIp: '', session: '' };
/** v12 phase 12a: the query of the last catalog read and the visitor it named (`GET /__mock/catalog-asked`) */
let lastCatalogQuery = '';
let lastCatalogVisitor = '';
/** the last order write (route, key header and body), kept apart since the page's own reads follow it */
let lastPost = null;
// v12 phase 10f: the forms of the site by key, how often one was read, and the next message's number
const mockForms = process.env.MOCK_FORMS ? JSON.parse(process.env.MOCK_FORMS) : {};
let formReads = 0;
let formSends = 0;
let formsDown = false;
let formKeyReused = false;
let nextMessage = 501;
const readBody = req => new Promise(resolve => {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => { try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); } });
});
const proofOk = (phone, proof) => typeof proof === 'string' && proof === `pp_mock${phone}`;
const emailKey = email => String(email ?? '').trim().toLowerCase();
const emailProofOk = (email, proof) => typeof proof === 'string' && proof === `ep_mock${Buffer.from(emailKey(email)).toString('hex')}`;
const view = a => ({
  name: a.name, phone: a.phone, email: a.email ?? '', city: '', kind: 'retail', application: a.application ?? 'none', companyName: a.companyName ?? '',
  phoneVerified: a.verified, emailVerified: Boolean(a.email), group: null,
});
// an account is found by its phone or its email (v12 phase 8e); the session names the key it was made by
const accountKey = a => a.phone || emailKey(a.email);
const findAccount = ({ phone, email }) => (phone ? accounts.get(phone) : [...accounts.values()].find(a => emailKey(a.email) === emailKey(email)));
const session = a => {
  const token = `bs_mock${sessions.size + 1}x${Buffer.from(accountKey(a)).toString('hex').slice(0, 40)}`;
  sessions.set(token, accountKey(a));
  return { sessionToken: token, expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(), account: view(a) };
};

async function auth(req, res, route) {
  const body = await readBody(req);
  // v12 phase 8e: what a sign-up or a reset sent, for the tests (codes and proofs are made-up mock values)
  if (route === '/auth/register' || route === '/auth/reset-password') lastPost = { route, orderKey: '', session: '', body };
  const phone = String(body.phone ?? '');
  const refuse = (status, code, error) => send(res, status, { error, code });
  // as the ERP: accounts are open only while the site takes orders (assertAccountsOpen)
  if (!settings.ordering && ['/auth/register', '/auth/login', '/auth/set-password'].includes(route)) return send(res, 404, { error: 'پیدا نشد' });
  if (route === '/auth/otp/request') return /^09\d{9}$/.test(phone) ? send(res, 202, { data: { resendAfter: 60, expiresIn: 180 } }) : refuse(422, 'STOREFRONT_OTP_PHONE_INVALID', 'شمارهٔ همراه را درست بنویسید.');
  if (route === '/auth/otp/verify') return body.code === '123456' ? send(res, 200, { data: { phoneProof: `pp_mock${phone}`, expiresIn: 600 } }) : refuse(422, 'STOREFRONT_OTP_INVALID', 'کد درست نیست یا مهلتش گذشته است؛ کد را دوباره بخواهید.');
  if (route === '/auth/sms-login') {
    if (!proofOk(phone, body.phoneProof)) return refuse(422, 'STOREFRONT_PHONE_PROOF_REQUIRED', 'شمارهٔ همراه را با کد پیامکی تأیید کنید.');
    const account = accounts.get(phone);
    if (!account) return refuse(404, 'STOREFRONT_ACCOUNT_NOT_FOUND', 'حسابی با این شمارهٔ همراه نیست؛ حساب تازه بسازید.');
    account.verified = true;
    return send(res, 200, { data: session(account) });
  }
  const email = String(body.email ?? '');
  // v12 phase 8e: the email codes and the email sign-in
  if (route === '/auth/email-code/request') {
    if (!settings.emailLogin) return refuse(404, 'NOT_FOUND', 'پیدا نشد');
    return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email) ? send(res, 200, { data: { resendAfter: 60, expiresIn: 600 } }) : refuse(422, 'STOREFRONT_EMAIL_INVALID', 'نشانی ایمیل را درست بنویسید.');
  }
  if (route === '/auth/email-code/verify') {
    return body.code === '654321' ? send(res, 200, { data: { emailProof: `ep_mock${Buffer.from(emailKey(email)).toString('hex')}`, expiresIn: 600 } })
      : refuse(422, 'STOREFRONT_EMAIL_CODE_INVALID', 'کد درست نیست یا مهلتش گذشته است؛ کد را دوباره بخواهید.');
  }
  if (route === '/auth/email-login') {
    if (!emailProofOk(email, body.emailProof)) return refuse(422, 'STOREFRONT_EMAIL_PROOF_REQUIRED', 'ایمیل را با کد ایمیلی تأیید کنید.');
    const account = findAccount({ email });
    if (!account) return refuse(404, 'STOREFRONT_ACCOUNT_NOT_FOUND', 'حسابی با این نشانی نیست؛ حساب تازه بسازید.');
    return send(res, 200, { data: session(account) });
  }
  if (route === '/auth/reset-password') {
    const byPhone = Boolean(body.phone);
    if (byPhone ? !proofOk(phone, body.phoneProof) : !emailProofOk(email, body.emailProof)) return refuse(422, byPhone ? 'STOREFRONT_PHONE_PROOF_REQUIRED' : 'STOREFRONT_EMAIL_PROOF_REQUIRED', 'کد را دوباره بخواهید.');
    const account = findAccount(byPhone ? { phone } : { email });
    if (!account) return refuse(404, 'STOREFRONT_ACCOUNT_NOT_FOUND', 'حسابی با این نشانی نیست؛ حساب تازه بسازید.');
    // as the ERP: a refused password names its field and leaves the proof unused
    if (String(body.password ?? '').length < 8) return send(res, 422, { error: 'رمز دست‌کم ۸ نویسه است.', code: 'STOREFRONT_ACCOUNT_FIELD_INVALID', details: { field: 'password' } });
    // the password «mock-busy» answers as an ERP that asks to wait, «mock-down» as one that cannot answer
    if (body.password === 'mock-busy') return refuse(429, 'RATE_LIMITED', 'درخواست‌ها زیاد بود؛ کمی صبر کنید.');
    if (body.password === 'mock-down') return refuse(503, 'UNAVAILABLE', 'پاسخ داده نشد.');
    account.password = String(body.password);
    for (const [token, owner] of sessions) if (owner === accountKey(account)) sessions.delete(token);
    return send(res, 200, { data: session(account) });
  }
  if (route === '/auth/register') {
    if (phone && accounts.has(phone)) return refuse(409, 'STOREFRONT_ACCOUNT_EXISTS', 'برای این شمارهٔ همراه حساب ساخته شده است؛ وارد شوید.');
    if (email && findAccount({ email })) return refuse(409, 'STOREFRONT_EMAIL_TAKEN', 'این ایمیل حساب دیگری است؛ وارد شوید.');
    if (!phone && !email) return refuse(422, 'STOREFRONT_ACCOUNT_FIELD_INVALID', 'شمارهٔ همراه یا ایمیل را بنویسید.');
    if (phone && (settings.smsLogin || body.phoneProof) && !proofOk(phone, body.phoneProof)) return refuse(422, 'STOREFRONT_PHONE_PROOF_REQUIRED', 'شمارهٔ همراه را با کد پیامکی تأیید کنید.');
    if (email && !emailProofOk(email, body.emailProof)) return refuse(422, 'STOREFRONT_EMAIL_PROOF_REQUIRED', 'ایمیل را با کد ایمیلی تأیید کنید.');
    if (String(body.password ?? '').length < 8) return refuse(422, 'STOREFRONT_ACCOUNT_FIELD_INVALID', 'رمز دست‌کم ۸ نویسه است.');
    const account = { name: String(body.name ?? ''), phone, email, password: String(body.password), verified: Boolean(body.phoneProof) };
    accounts.set(accountKey(account), account);
    return send(res, 201, { data: session(account) });
  }
  if (route === '/auth/login') {
    const account = findAccount({ phone, email });
    return account && account.password === body.password ? send(res, 200, { data: session(account) }) : refuse(401, 'STOREFRONT_SIGN_IN_FAILED', 'شمارهٔ همراه یا رمز درست نیست.');
  }
  if (route === '/auth/set-password') {
    if (body.token !== 'pw_mocklink0001') return refuse(404, 'STOREFRONT_PASSWORD_LINK_INVALID', 'این پیوند تعیین رمز دیگر کار نمی‌کند.');
    const account = { name: 'خریدار عمدهٔ نمونه', phone: '09120000001', password: String(body.password ?? ''), verified: false };
    accounts.set(account.phone, account);
    return send(res, 200, { data: session(account) });
  }
  if (route === '/auth/logout') {
    sessions.delete(String(req.headers['x-buyer-session'] ?? ''));
    return send(res, 200, { success: true });
  }
  return refuse(404, 'NOT_FOUND', 'پیدا نشد');
}

// v11 phase 8.2: orders in memory. Prices are the retail ones; the post costs 500000 rial (free over the threshold),
// the courier is paid on delivery and only in Tehran. A key is `ok_mock` + the number, padded to the ERP's length.
const orders = new Map();
const byRequestKey = new Map();
// v12 phase 8c: each account's address book, by its phone
const books = new Map();
let nextAddress = 1;
const BUYER_ADDRESSES_MAX = 10;
const bookOf = phone => books.get(phone) ?? [];
const bookView = phone => ({ data: [...bookOf(phone)].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.id - a.id), max: BUYER_ADDRESSES_MAX });
const keepAddress = (phone, to, recipientPhone) => {
  const book = bookOf(phone);
  const fields = { recipientName: to.name, recipientPhone, province: to.province, city: to.city, address: to.address, postalCode: to.postalCode };
  let row = book.find(a => Object.entries(fields).every(([k, v]) => a[k] === v));
  if (!row) {
    if (book.length >= BUYER_ADDRESSES_MAX) return;
    row = { id: nextAddress++, ...fields, isDefault: false };
    book.push(row);
  }
  for (const a of book) a.isDefault = a === row;
  books.set(phone, book);
};
let nextNumber = 100001;
let nextLead = 501;
const keyOf = number => `ok_mock${number}`.padEnd(46, 'x');
const STATUS_TITLES = { awaiting_payment: 'در انتظار پرداخت', payment_submitted: 'در انتظار تأیید پرداخت', awaiting_approval: 'در انتظار تأیید فروشگاه', delivered: 'تحویل‌شده', cancelled: 'لغوشده' };
// v12: the site's words of an order that ended by itself (the ERP's titles)
const CANCEL_TITLES = { staff: 'لغو به دست فروشگاه', expired: 'مهلت پرداخت گذشت', unanswered: 'رسید پرداخت در مهلت بررسی نشد' };
const priced = lines => {
  const out = [];
  for (const l of Array.isArray(lines) ? lines : []) {
    const p = products.find(x => x.slug === l.slug);
    if (!p || !Number.isInteger(l.quantity) || l.quantity < 1) return null;
    // v12 phase 11b: a line on sale keeps its base price as the unit (the ERP's proforma) and pays the sale's
    const base = p.saleEndsOn ? p.compareAtPrice : p.retailPrice;
    out.push({
      slug: p.slug, sku: p.sku, name: p.name, quantity: l.quantity, unitPrice: base, lineAmount: (BigInt(p.retailPrice) * BigInt(l.quantity)).toString(),
      listAmount: (BigInt(base) * BigInt(l.quantity)).toString(), saleEndsOn: p.saleEndsOn ?? null,
    });
  }
  return out.length ? out : null;
};
// v11 phase 8.2c: one mock code, YALDA (10% in whole tomans); any other code is refused on its field
const discountOf = (raw, items) => {
  const code = latin(raw).replace(/\s+/g, '').toUpperCase();
  if (!code) return null;
  if (code !== 'YALDA' || items <= 0n) return 'bad';
  const amount = (items / 10n / 10n) * 10n;
  return { code, title: 'تخفیف یلدا', amount: amount.toString(), amountToman: (amount / 10n).toString() };
};
const discountRefused = res => send(res, 422, { error: 'این کد تخفیف شناخته نیست یا دیگر کار نمی‌کند.', code: 'STOREFRONT_DISCOUNT_NOT_APPLICABLE', details: { field: 'discountCode' } });
// v12 phase 11b: a code applies to the lines without a sale only
const codeable = lines => lines.filter(l => !l.saleEndsOn).reduce((sum, l) => sum + BigInt(l.lineAmount), 0n);
const saleOff = lines => lines.reduce((sum, l) => sum + BigInt(l.listAmount) - BigInt(l.lineAmount), 0n).toString();
const quoteOf = (province, lines, discount = null) => {
  const items = lines.reduce((sum, l) => sum + BigInt(l.lineAmount), 0n);
  const free = settings.freeShippingThreshold && items - BigInt(discount?.amount ?? 0) >= BigInt(settings.freeShippingThreshold);
  const options = [{ code: 'post', title: 'پست پیشتاز', description: '', kind: 'cost', amount: free ? '0' : '500000', amountToman: free ? '0' : '50000', free: Boolean(free) }];
  if (province === 'تهران') options.push({ code: 'snapp', title: 'اسنپ باکس', description: 'فقط در تهران، همان روز.', kind: 'on_delivery', amount: '0', amountToman: '0', free: false });
  return {
    itemsAmount: items.toString(), saleAmount: saleOff(lines),
    lines: lines.map(l => ({ slug: l.slug, quantity: l.quantity, amount: l.lineAmount, listAmount: l.listAmount, saleEndsOn: l.saleEndsOn })), discount, options,
  };
};
const orderView = o => {
  // launch pack part 6: up to three waiting receipts add up; the card shows while part of the amount is still unsent
  const pending = o.receipts.filter(r => r.status === 'pending');
  const pendingAmount = pending.reduce((sum, r) => sum + BigInt(r.amount), 0n);
  const left = BigInt(o.payableAmount) - pendingAmount;
  const remaining = left > 0n ? left : 0n;
  const waiting = o.status === 'awaiting_payment' || (o.status === 'payment_submitted' && remaining > 0n && pending.length < 3);
  // v12: an order that ended by itself still takes a receipt (`late`), and names no card; `refund` is its money going back
  const late = o.status === 'cancelled' && o.late === true && !o.refund && pending.length < 3;
  return {
    number: o.number, status: o.status, statusTitle: STATUS_TITLES[o.status], createdAt: o.createdAt, payBefore: o.status === 'awaiting_payment' ? new Date(Date.parse(o.createdAt) + 24 * 3600e3).toISOString() : null,
    recipient: { ...o.recipient, phone: o.recipientPhone || o.recipient.phone }, orderedBy: { name: o.buyerName || o.recipient.name, phone: o.recipient.phone },
    gift: o.gift ? { message: o.giftMessage ?? '' } : null, note: o.note, shipping: o.shipping,
    lines: o.lines.map(({ listAmount: _list, saleEndsOn: _ends, ...line }) => line), itemsAmount: o.itemsAmount, saleAmount: o.saleAmount ?? '0', payableAmount: o.payableAmount,
    payableToman: (BigInt(o.payableAmount) / 10n).toString(), payment: waiting ? settings.payment : null, canSendReceipt: (waiting || late) && remaining > 0n,
    ...(o.oldErp ? {} : { refund: o.refund ?? null }),
    pendingAmount: pendingAmount.toString(), remainingAmount: remaining.toString(), remainingToman: (remaining / 10n).toString(), receipts: o.receipts,
    trackingCode: '', cancelReason: o.cancelReason ?? null, cancelReasonTitle: o.cancelReason ? CANCEL_TITLES[o.cancelReason] : '', paymentMethod: 'card', paymentMethodTitle: 'کارت‌به‌کارت', wholesale: false,
    discount: o.discount ?? null,
  };
};
// the ERP takes Persian and Arabic digits in every field a buyer types (start plan §9الف)
const latin = v => String(v ?? '').replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const accountOf = req => sessions.get(String(req.headers['x-buyer-session'] ?? ''));
const fieldError = (res, field, error) => send(res, 422, { error, code: 'STOREFRONT_ORDER_FIELD_INVALID', details: { field } });
// v12 phase 7 (the ERP's rules): a retail buyer orders at most 5 of an item (the mock has no buyer groups), and while the
// site signs in by SMS a guest's order presents the phone proof of its phone
const RETAIL_LINE_QUANTITY_MAX = 5;
const overRetailCap = (res, lines) => {
  const over = lines.find(l => l.quantity > RETAIL_LINE_QUANTITY_MAX);
  if (!over) return false;
  send(res, 422, { error: 'در خرید تکی از هر کالا حداکثر ۵ عدد سفارش داده می‌شود؛ برای تعداد بیشتر با فروشگاه تماس بگیرید.', code: 'STOREFRONT_RETAIL_LINE_CAP', details: { field: 'lines', slug: over.slug } });
  return true;
};

async function ordering(req, res, route) {
  // as the ERP (site review 1.5): an account's own orders stay open while ordering is off
  // (reading them and sending a receipt; claiming a guest order still needs ordering on)
  if (!settings.ordering && (!route.startsWith('/account/orders') || route === '/account/orders/claim')) return send(res, 404, { error: 'پیدا نشد' });
  const body = req.method === 'POST' ? await readBody(req) : {};
  if (req.method === 'POST') lastPost = { route, orderKey: String(req.headers['x-order-key'] ?? ''), session: String(req.headers['x-buyer-session'] ?? ''), body };
  const presentedKey = String(req.headers['x-order-key'] ?? '');
  if (route === '/shipping/quote') {
    if (!body.province) return fieldError(res, 'province', 'استان را از فهرست انتخاب کنید.');
    const lines = priced(body.lines);
    if (!lines) return fieldError(res, 'lines', 'این کالا روی سایت فروخته نمی‌شود.');
    if (overRetailCap(res, lines)) return undefined;
    const discount = discountOf(body.discountCode, codeable(lines));
    return discount === 'bad' ? discountRefused(res) : send(res, 200, { data: quoteOf(body.province, lines, discount) });
  }
  if (route === '/orders' && req.method === 'POST') {
    const again = byRequestKey.get(body.requestKey);
    if (again) return send(res, 201, { data: { order: orderView(again), accessKey: keyOf(again.number) } });
    if (String(body.recipientName ?? '').trim().length < 2) return fieldError(res, 'recipientName', 'نام و نام خانوادگی گیرنده را بنویسید.');
    if (!/^09\d{9}$/.test(latin(body.phone))) return fieldError(res, 'phone', 'شمارهٔ همراه باید ۱۱ رقم و با ۰۹ آغاز شود.');
    if (!/^\d{10}$/.test(latin(body.postalCode))) return fieldError(res, 'postalCode', 'کد پستی باید ۱۰ رقم باشد.');
    if (body.paymentMethod === 'on_account') return fieldError(res, 'paymentMethod', 'پرداخت «به حساب» برای این حساب باز نیست.');
    const lines = priced(body.lines);
    if (!lines) return fieldError(res, 'lines', 'این کالا روی سایت فروخته نمی‌شود.');
    if (overRetailCap(res, lines)) return undefined;
    // v12 phase 8e: a guest's email proof while the texts cannot prove a phone, and an account with nothing proven
    const signedAccount = accountOf(req) && accounts.get(accountOf(req));
    const unproven = !signedAccount || (!signedAccount.verified && !signedAccount.email);
    if (unproven && !settings.smsLogin && settings.emailLogin && !emailProofOk(body.email, body.emailProof)) {
      return send(res, 422, { error: 'نشانی ایمیل را با کدی که به آن فرستاده می‌شود تأیید کنید.', code: 'STOREFRONT_EMAIL_PROOF_REQUIRED', details: { field: 'email' } });
    }
    if (settings.smsLogin && !accountOf(req) && !body.emailProof && !proofOk(latin(body.phone), body.phoneProof)) {
      return send(res, 422, { error: 'شمارهٔ همراه را با کد پیامکی تأیید کنید؛ اگر کد گرفته‌اید و مهلتش گذشته، کد تازه بخواهید.', code: 'STOREFRONT_PHONE_PROOF_REQUIRED', details: { field: 'phoneProof' } });
    }
    const discount = discountOf(body.discountCode, codeable(lines));
    if (discount === 'bad') return discountRefused(res);
    const quote = quoteOf(body.province, lines, discount);
    const option = quote.options.find(o => o.code === body.shippingMethod);
    if (!option) return fieldError(res, 'shippingMethod', 'این روش ارسال برای این سبد و استان در دسترس نیست؛ روش دیگری انتخاب کنید.');
    const number = String(nextNumber++);
    const order = {
      number, status: 'awaiting_payment', createdAt: new Date().toISOString(), account: accountOf(req) ?? null, email: body.emailProof ? emailKey(body.email) : '',
      recipient: { name: body.recipientName, phone: body.phone, province: body.province, city: body.city, address: body.address, postalCode: body.postalCode },
      note: body.note ?? '', shipping: { code: option.code, title: option.title, kind: option.kind, amount: option.amount }, lines,
      // v12 phase 8c: the buyer apart from the recipient, and a gift
      buyerName: String(body.buyerName ?? ''), recipientPhone: String(body.recipientPhone ?? ''), gift: body.gift === true, giftMessage: body.gift === true ? String(body.giftMessage ?? '') : '',
      itemsAmount: quote.itemsAmount, saleAmount: quote.saleAmount, payableAmount: (BigInt(quote.itemsAmount) - BigInt(discount?.amount ?? 0) + BigInt(option.amount)).toString(), receipts: [], discount,
    };
    orders.set(number, order);
    byRequestKey.set(body.requestKey, order);
    // v12 phase 8c: a signed-in buyer keeps the address as the default (the same one again is only made the default)
    if (body.saveAddress === true && accountOf(req)) keepAddress(accountOf(req), order.recipient, String(body.recipientPhone ?? ''));
    return send(res, 201, { data: { order: orderView(order), accessKey: keyOf(number) } });
  }
  const receipt = (order) => {
    if (!orderView(order).canSendReceipt) return send(res, 409, { error: 'برای این سفارش اکنون رسید پذیرفته نمی‌شود.', code: 'STOREFRONT_RECEIPT_NOT_EXPECTED' });
    const sheba = body.transferKind === 'sheba';
    if (!sheba && !/^\d{4}$/.test(latin(body.cardLast4))) return send(res, 422, { error: 'چهار رقم آخر کارتی را که با آن پرداخت کردید بنویسید.', code: 'STOREFRONT_RECEIPT_FIELD_INVALID', details: { field: 'cardLast4' } });
    if (!/^[A-Za-z0-9]{4,40}$/.test(String(body.reference ?? ''))) return send(res, 422, { error: 'شمارهٔ پیگیری یا ارجاع واریز را درست بنویسید (۴ تا ۴۰ رقم یا حرف لاتین).', code: 'STOREFRONT_RECEIPT_FIELD_INVALID', details: { field: 'reference' } });
    if (order.status !== 'cancelled') order.status = 'payment_submitted';
    order.receipts.push({
      reference: body.reference, paidAt: body.paidAt, transferKind: sheba ? 'sheba' : 'card', transferKindTitle: sheba ? 'پایا یا ساتنا (شبا)' : 'کارت‌به‌کارت',
      cardLast4: sheba ? '' : latin(body.cardLast4), amount: body.amount, status: 'pending', statusTitle: 'در انتظار بررسی', rejectReason: '', createdAt: new Date().toISOString(),
    });
    return send(res, 201, { data: orderView(order) });
  };
  // v12 phase 8d: a guest order opened with its buyer's phone and that phone's proof; any wrong pair is the same 404
  const access = /^\/orders\/(\d+)\/access$/.exec(route);
  if (access && req.method === 'POST') {
    const order = orders.get(access[1]);
    const phone = latin(body.phone ?? '').replace(/\s+/g, '');
    const byEmail = body.email !== undefined;
    const right = byEmail ? order && order.email && order.email === emailKey(body.email) && emailProofOk(body.email, body.emailProof)
      : order && latin(order.recipient.phone) === phone && proofOk(phone, body.phoneProof);
    if (!right) {
      return send(res, 404, { error: 'سفارشی با این شماره برای این شمارهٔ همراه پیدا نشد.', code: 'STOREFRONT_ORDER_NOT_FOUND' });
    }
    return send(res, 200, { data: { accessKey: keyOf(order.number) } });
  }
  const keyed = /^\/orders\/(\d+)(\/receipts)?$/.exec(route);
  if (keyed) {
    const order = orders.get(keyed[1]);
    if (!order || presentedKey !== keyOf(order.number)) return send(res, 404, { error: 'سفارش پیدا نشد.', code: 'STOREFRONT_ORDER_NOT_FOUND' });
    return keyed[2] ? receipt(order) : send(res, 200, { data: orderView(order) });
  }
  const phone = accountOf(req);
  if (!phone) return send(res, 401, { error: 'برای این کار وارد حساب خود شوید.', code: 'STOREFRONT_SESSION_REQUIRED' });
  if (route === '/account/orders/claim') {
    const order = orders.get(String(body.number ?? ''));
    if (!order || body.accessKey !== keyOf(order.number)) return send(res, 404, { error: 'سفارش پیدا نشد.', code: 'STOREFRONT_ORDER_NOT_FOUND' });
    if (order.account && order.account !== phone) return send(res, 409, { error: 'این سفارش به حساب دیگری وصل است.', code: 'STOREFRONT_ORDER_CLAIMED' });
    order.account = phone;
    return send(res, 200, { data: orderView(order) });
  }
  if (route === '/account/orders') {
    const mine = [...orders.values()].filter(o => o.account === phone).reverse();
    const data = mine.map(o => ({ number: o.number, createdAt: o.createdAt, status: o.status, statusTitle: STATUS_TITLES[o.status], payableAmount: o.payableAmount, payableToman: (BigInt(o.payableAmount) / 10n).toString(), paymentMethod: 'card', itemCount: o.lines.length }));
    return send(res, 200, { data: { data, total: data.length, page: 1, limit: 20 } });
  }
  const own = /^\/account\/orders\/(\d+)(\/receipts)?$/.exec(route);
  if (own) {
    const order = orders.get(own[1]);
    if (!order || order.account !== phone) return send(res, 404, { error: 'سفارش پیدا نشد.', code: 'STOREFRONT_ORDER_NOT_FOUND' });
    return own[2] ? receipt(order) : send(res, 200, { data: orderView(order) });
  }
  return send(res, 404, { error: 'پیدا نشد' });
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://mock');
  const route = url.pathname.replace(/^\/api\/storefront\/v1/, '');
  if (url.pathname === '/__mock/last') return send(res, 200, { ...last, post: lastPost });
  if (url.pathname === '/__mock/catalog-asked') return send(res, 200, { query: lastCatalogQuery, visitor: lastCatalogVisitor });
  // v12 phase 10 (launch pack): how many times the buyer's group prices were asked for
  if (url.pathname === '/__mock/prices-asked') return send(res, 200, { count: pricesAsked });
  if (url.pathname === '/__mock/stock-alerts') {
    if (url.searchParams.has('on')) settings.stockAlerts = url.searchParams.get('on') === '1';
    if (url.searchParams.has('channel')) alertChannel = url.searchParams.get('channel') === 'none' ? '' : String(url.searchParams.get('channel'));
    if (url.searchParams.has('fail')) alertFail = Number(url.searchParams.get('fail')) || 0;
    return send(res, 200, { on: settings.stockAlerts, channel: alertChannel, lists: Object.fromEntries(stockAlerts) });
  }
  if (url.pathname === '/__mock/reviews') {
    const q = name => url.searchParams.get(name);
    if (url.searchParams.has('on')) settings.reviews = q('on') === '1';
    if (q('eligible')) reviewable.add(q('eligible'));
    if (q('before')) reviewedBefore.add(q('before'));
    if (q('seed')) {
      reviews.push({ id: ++reviewSeq, owner: '', slug: q('seed'), name: q('seed'), stars: Number(q('stars') ?? 5), text: q('text') ?? '', status: 'accepted',
        reply: q('reply') ?? '', displayName: q('name') ?? 'خریدار', day: `2026-11-${String(10 + (reviewSeq % 18)).padStart(2, '0')}`, removed: false });
    }
    if (q('accept')) { const r = reviews.find(x => x.id === Number(q('accept'))); if (r) r.status = 'accepted'; }
    if (url.searchParams.has('fail')) reviewFail = Number(q('fail')) || 0;
    if (url.searchParams.has('reset')) { reviews.length = 0; reviewable.clear(); reviewedBefore.clear(); }
    return send(res, 200, { on: settings.reviews, reviews });
  }
  if (url.pathname === '/__mock/wishlist') {
    if (url.searchParams.has('on')) settings.wishlist = url.searchParams.get('on') === '1';
    if (url.searchParams.has('fail')) wishlistFail = Number(url.searchParams.get('fail')) || 0;
    if (url.searchParams.has('failSaved')) wishlistSavedFail = url.searchParams.get('failSaved') === '1';
    return send(res, 200, { on: settings.wishlist, reads: wishlistReads, savedFails: wishlistSavedFails, lists: Object.fromEntries(wishlists) });
  }
  if (url.pathname === '/__mock/form') {
    const key = url.searchParams.get('key') ?? '';
    if (url.searchParams.has('stamp') && mockForms[key]) mockForms[key] = { ...mockForms[key], stamp: url.searchParams.get('stamp'), ...(url.searchParams.has('title') ? { title: url.searchParams.get('title') } : {}) };
    // `fields` (JSON) gives the form other fields; `down=1` makes every read and send of a form fail as an ERP that is
    // away does (`down=0` ends it); `reused=1` answers the next send «this request key was used for another message»
    if (url.searchParams.has('fields') && mockForms[key]) mockForms[key] = { ...mockForms[key], fields: JSON.parse(url.searchParams.get('fields')) };
    if (url.searchParams.has('down')) formsDown = url.searchParams.get('down') === '1';
    if (url.searchParams.get('reused') === '1') formKeyReused = true;
    if (url.searchParams.get('remove') === '1') delete mockForms[key];
    return send(res, 200, { reads: formReads, sends: formSends });
  }
  // v12 phase 7: the tests turn the SMS sign-in on and off while the mock runs (the guest's phone proof at the checkout)
  if (url.pathname === '/__mock/email-login') {
    settings.emailLogin = url.searchParams.get('on') === '1';
    return send(res, 200, { emailLogin: settings.emailLogin });
  }
  // v12 phase 10c: the tests make the page routes fail (`fail`), vanish (`missing`), answer something that is no page
  // (`html`, `empty`, `null`) or answer again (`ok`) while the mock runs
  // how many requests came under a preview key, pages and images (the site must read each time, keep none, and send no key of another shape)
  if (url.pathname === '/__mock/news-reads') return send(res, 200, newsReads);
  if (url.pathname === '/__mock/notice-reads') return send(res, 200, { reads: noticeReads });
  if (url.pathname === '/__mock/home') {
    if (url.searchParams.has('mode')) homeMode = url.searchParams.get('mode') ?? '';
    return send(res, 200, { mode: homeMode, reads: homeReads });
  }
  if (url.pathname === '/__mock/preview-reads') return send(res, 200, { reads: previewReads, keysInAddress: previewKeysInAddress });
  if (url.pathname === '/__mock/pages') {
    pagesMode = url.searchParams.get('mode') ?? 'ok';
    return send(res, 200, { pages: pagesMode });
  }
  // site review fix 2: `/__mock/order-status?number=…&status=delivered` moves an order on, as the ERP would;
  // v12: `status=cancelled&reason=expired|unanswered|staff&late=1` ends it, still taking a late receipt; `refund=owed|returned`
  // is its money going back; `old=1` answers as an older ERP does (no `refund` at all)
  if (url.pathname === '/__mock/order-status') {
    const found = orders.get(url.searchParams.get('number') ?? '');
    if (found) {
      const refund = url.searchParams.get('refund');
      Object.assign(found, {
        status: String(url.searchParams.get('status')), cancelReason: url.searchParams.get('reason'), late: url.searchParams.get('late') === '1', oldErp: url.searchParams.get('old') === '1',
        refund: refund ? { amount: found.payableAmount, returned: refund === 'returned' } : null,
      });
      if (refund) for (const r of found.receipts) Object.assign(r, { status: 'accepted', statusTitle: 'تأییدشده' });
    }
    return send(res, found ? 200 : 404, { status: found?.status ?? '' });
  }
  if (url.pathname === '/__mock/ordering') {
    settings.ordering = url.searchParams.get('on') === '1';
    return send(res, 200, { ordering: settings.ordering });
  }
  if (url.pathname === '/__mock/sms-login') {
    settings.smsLogin = url.searchParams.get('on') === '1';
    return send(res, 200, { smsLogin: settings.smsLogin });
  }
  if (req.headers.authorization !== `Bearer ${key}`) return send(res, 401, { error: 'کلید برنامه سایت پذیرفته نشد.' });
  last = { clientIp: String(req.headers['x-storefront-client-ip'] ?? ''), session: String(req.headers['x-buyer-session'] ?? '') };
  if (req.method === 'POST' && route.startsWith('/auth/')) return auth(req, res, route);
  if (route === '/shipping/quote' || route.startsWith('/orders') || route.startsWith('/account/orders')) return ordering(req, res, route);
  // v11 phase 8.2c: the corporate gift form makes a CRM lead in the ERP; here a number, or a refusal on the phone field
  if (route === '/inquiries/corporate-gift' && req.method === 'POST') {
    const body = await readBody(req);
    lastPost = { route, orderKey: '', session: '', body };
    if (String(body.organization ?? '').trim().length < 2) return fieldError(res, 'organization', 'نام سازمان یا شرکت را بنویسید.');
    if (!/^\+?\d{8,15}$/.test(latin(body.phone).replace(/[\s()-]/g, ''))) return fieldError(res, 'phone', 'شمارهٔ تماس را با پیش‌شماره بنویسید (۸ تا ۱۵ رقم).');
    return send(res, 201, { data: { reference: String(nextLead++) } });
  }
  // v12 phase 10f: the forms of «فرم‌های سایت». MOCK_FORMS (JSON) maps a key to a form as the ERP answers it; any other key
  // is 404. A send is checked as the ERP would in the ways the site must show: the form's stamp (another one = «the
  // form has changed»; `GET /__mock/form?key=…&stamp=…` moves it), a required field left empty, and a mobile number.
  const formRoute = /^\/forms\/([^/]+)(\/submit)?$/.exec(route);
  if (formRoute) {
    if (formsDown) return send(res, 503, { error: 'unavailable' });
    const found = Object.prototype.hasOwnProperty.call(mockForms, formRoute[1]) ? mockForms[formRoute[1]] : null;
    if (!found) return send(res, 404, { error: 'این فرم پیدا نشد.', code: 'STOREFRONT_FORM_NOT_FOUND' });
    if (!formRoute[2] && req.method === 'GET') { formReads += 1; return send(res, 200, { data: found }); }
    if (formRoute[2] && req.method === 'POST') {
      const body = await readBody(req);
      lastPost = { route, orderKey: '', session: '', body, visitor: String(req.headers['x-storefront-client-ip'] ?? '') };
      formSends += 1;
      if (formKeyReused) { formKeyReused = false; return send(res, 422, { error: 'این شناسهٔ درخواست پیش‌تر برای پیام دیگری به کار رفته است.', code: 'STOREFRONT_REQUEST_KEY_REUSED' }); }
      if (body.formStamp !== found.stamp) return send(res, 422, { error: 'این فرم عوض شده است؛ صفحه را دوباره باز کنید و فرم را از نو پر کنید.', code: 'STOREFRONT_MESSAGE_FORM_CHANGED' });
      for (const field of found.fields ?? []) {
        const given = (body.answers ?? {})[field.id];
        const empty = given === undefined || given === '' || given === false || (Array.isArray(given) && given.length === 0);
        if (field.required && empty) return send(res, 422, { error: `«${field.label}» را پر کنید.`, code: 'STOREFRONT_MESSAGE_FIELD_REQUIRED', details: { field: field.id } });
        if (field.kind === 'mobile' && !empty && !/^09\d{9}$/.test(latin(given))) return send(res, 422, { error: `«${field.label}» را مانند ۰۹۱۲۳۴۵۶۷۸۹ بنویسید.`, code: 'STOREFRONT_MESSAGE_FIELD_INVALID', details: { field: field.id } });
      }
      return send(res, 201, { data: { reference: String(nextMessage++) } });
    }
  }
  // v12 phase 8a: the wholesale request (the ERP's rules in storefrontWholesaleApply.service.ts): a guest's request makes a
  // pending account for its phone, so it needs the phone's proof while SMS is on and refuses a phone with an account
  if (route === '/wholesale/apply' && req.method === 'POST') {
    const body = await readBody(req);
    lastPost = { route, orderKey: '', session: String(req.headers['x-buyer-session'] ?? ''), body };
    const signed = accountOf(req);
    const phone = signed ?? latin(body.phone);
    if (String(body.companyName ?? '').trim().length < 2) return send(res, 422, { error: 'نام فروشگاه یا شرکت را بنویسید.', code: 'STOREFRONT_ACCOUNT_FIELD_INVALID', details: { field: 'companyName' } });
    if (!signed && settings.smsLogin && !proofOk(phone, body.phoneProof)) return send(res, 422, { error: 'شمارهٔ همراه را با کد پیامکی تأیید کنید.', code: 'STOREFRONT_PHONE_PROOF_REQUIRED' });
    const existing = accounts.get(phone);
    if (!signed && existing) return send(res, 409, { error: 'برای این شمارهٔ همراه حساب ساخته شده است؛ وارد شوید.', code: 'STOREFRONT_ACCOUNT_EXISTS' });
    const account = existing ?? { name: String(body.name ?? ''), phone, password: '', verified: Boolean(body.phoneProof) };
    Object.assign(account, { application: 'pending', companyName: String(body.companyName) });
    accounts.set(phone, account);
    return send(res, 201, { data: view(account) });
  }
  // v12 phase 12c: as the ERP: 404 while the switch (or ordering) is off, 401 without a session, a product added only while on the site
  if (route === '/account/wishlist' || route.startsWith('/account/wishlist/')) {
    if (!settings.wishlist || !settings.ordering) return send(res, 404, { error: 'پیدا نشد' });
    const owner = accountOf(req);
    if (!owner) return send(res, 401, { error: 'برای این کار وارد حساب خود شوید.', code: 'STOREFRONT_SESSION_REQUIRED' });
    const kept = wishlists.get(owner) ?? [];
    wishlists.set(owner, kept);
    const saved = () => ({ slugs: [...kept], max: 200 });
    if (route === '/account/wishlist' && req.method === 'GET') {
      wishlistReads += 1;
      return send(res, 200, { data: { max: 200, data: kept.map((slug) => {
        const found = products.find(p => p.slug === slug && slug !== process.env.MOCK_WISHLIST_GONE);
        return { slug, name: found?.name ?? `محصول ${slug}`, card: found ? card(found) : null, keptAt: keptAt.get(`${owner}:${slug}`) ?? '' };
      }) } });
    }
    if (route === '/account/wishlist/saved' && req.method === 'GET') {
      wishlistReads += 1;
      if (wishlistSavedFail) { wishlistSavedFail = false; wishlistSavedFails += 1; return send(res, 503, { error: 'در دسترس نیست' }); }
      return send(res, 200, { data: saved() });
    }
    const one = /^\/account\/wishlist\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(route);
    if (!one) return send(res, 404, { error: 'پیدا نشد' });
    lastPost = { route, orderKey: '', session: String(req.headers['x-buyer-session'] ?? ''), body: { method: req.method, kept: url.searchParams.get('kept') } };
    if (req.method === 'POST') {
      if (!products.some(p => p.slug === one[1])) return send(res, 404, { error: 'این محصول روی سایت نیست.', code: 'STOREFRONT_WISHLIST_PRODUCT_NOT_FOUND' });
      if (wishlistFail === 409) { wishlistFail = 0; return send(res, 409, { error: 'در علاقه‌مندی‌ها حداکثر ۲۰۰ محصول می‌ماند؛ یکی را بردارید و دوباره امتحان کنید.', code: 'STOREFRONT_WISHLIST_FULL' }); }
      if (wishlistFail) { const status = wishlistFail; wishlistFail = 0; return send(res, status, { error: status === 400 ? 'درخواست نادرست است.' : 'در دسترس نیست' }); }
      if (!kept.includes(one[1])) {
        kept.unshift(one[1]);
        // as the ERP says the time a row was made (UTC, no offset, microseconds)
        keptAt.set(`${owner}:${one[1]}`, `2026-12-01 10:00:00.${String(100000 + ++keptSeq).padStart(6, '0')}`);
      }
      return send(res, 200, { data: saved() });
    }
    if (req.method === 'DELETE') {
      // as the ERP: with `kept`, only a product gone from the site; without it, only one on the site
      const gone = one[1] === process.env.MOCK_WISHLIST_GONE || !products.some(p => p.slug === one[1]);
      if (kept.includes(one[1]) && gone === url.searchParams.has('kept')) {
        kept.splice(kept.indexOf(one[1]), 1);
        keptAt.delete(`${owner}:${one[1]}`);
      }
      return send(res, 200, { data: saved() });
    }
    return send(res, 404, { error: 'پیدا نشد' });
  }
  // v12 phase 12d: as the ERP: 404 while the switch (or ordering) is off, 401 without a session, a request only for a
  // product on the site that is out of stock, and only while a message can reach the account
  if (route === '/account/stock-alerts' || route.startsWith('/account/stock-alerts/')) {
    if (!settings.stockAlerts || !settings.ordering) return send(res, 404, { error: 'پیدا نشد' });
    const owner = accountOf(req);
    if (!owner) return send(res, 401, { error: 'برای این کار وارد حساب خود شوید.', code: 'STOREFRONT_SESSION_REQUIRED' });
    const asked = stockAlerts.get(owner) ?? [];
    stockAlerts.set(owner, asked);
    const waiting = () => ({ slugs: asked.filter(a => a.status === 'waiting' && products.some(p => p.slug === a.slug)).map(a => a.slug), channel: alertChannel });
    if (route === '/account/stock-alerts' && req.method === 'GET') {
      return send(res, 200, { data: { max: 20, channel: alertChannel, data: asked.filter(a => a.status !== 'cancelled').map(a => ({
        slug: a.slug, name: a.name, status: a.status, askedAt: a.askedAt, onSite: products.some(p => p.slug === a.slug),
      })) } });
    }
    if (route === '/account/stock-alerts/waiting' && req.method === 'GET') return send(res, 200, { data: waiting() });
    const one = /^\/account\/stock-alerts\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(route);
    if (!one) return send(res, 404, { error: 'پیدا نشد' });
    lastPost = { route, orderKey: '', session: String(req.headers['x-buyer-session'] ?? ''), body: { method: req.method, asked: url.searchParams.get('asked') } };
    if (req.method === 'POST') {
      const product = products.find(p => p.slug === one[1]);
      if (!product) return send(res, 404, { error: 'این محصول روی سایت نیست.', code: 'STOREFRONT_STOCK_ALERT_PRODUCT_NOT_FOUND' });
      if (alertFail === 409) { alertFail = 0; return send(res, 409, { error: 'حداکثر ۲۰ درخواست «موجود شد خبرم کن» می‌ماند؛ یکی را در «حساب من» لغو کنید و دوباره امتحان کنید.', code: 'STOREFRONT_STOCK_ALERTS_FULL' }); }
      if (alertFail) { const status = alertFail; alertFail = 0; return send(res, status, { error: 'در دسترس نیست' }); }
      if (!alertChannel) return send(res, 409, { error: 'اکنون راهی برای فرستادن خبر به شما نیست؛ شمارهٔ همراه یا ایمیل خود را در «حساب من» تأیید کنید.', code: 'STOREFRONT_STOCK_ALERT_NO_CHANNEL' });
      if (product.stock.status !== 'out') return send(res, 409, { error: 'این محصول اکنون موجود است و می‌توانید آن را بخرید.', code: 'STOREFRONT_STOCK_ALERT_IN_STOCK' });
      if (!asked.some(a => a.slug === one[1] && a.status === 'waiting')) {
        asked.unshift({ slug: one[1], name: product.name, status: 'waiting', askedAt: `2026-12-01 11:00:00.${String(100000 + ++alertSeq).padStart(6, '0')}` });
      }
      return send(res, 200, { data: waiting() });
    }
    if (req.method === 'DELETE') {
      const onSite = products.some(p => p.slug === one[1]);
      const row = url.searchParams.has('asked')
        ? asked.find(a => !onSite && a.slug === one[1] && a.status === 'waiting' && a.askedAt === url.searchParams.get('asked'))
        : asked.find(a => onSite && a.slug === one[1] && a.status === 'waiting');
      if (row) row.status = 'cancelled';
      return send(res, 200, { data: waiting() });
    }
    return send(res, 404, { error: 'پیدا نشد' });
  }
  // v12 phase 12e: as the ERP: a product's accepted reviews, ten a page, while the switch is on
  const reviewsOfProduct = /^\/products\/([a-z0-9]+(?:-[a-z0-9]+)*)\/reviews$/.exec(route);
  if (reviewsOfProduct) {
    const product = products.find(p => p.slug === reviewsOfProduct[1]);
    if (!settings.reviews || !product) return send(res, 404, { error: 'پیدا نشد' });
    const page = Number(url.searchParams.get('page') ?? 1);
    const shown = shownReviews(product.slug).slice().reverse();
    const stars = [1, 2, 3, 4, 5].map(n => shown.filter(r => r.stars === n).length);
    return send(res, 200, { data: {
      average: ratingOf(product.slug)?.average ?? 0, count: shown.length, stars, page, pageSize: 10,
      data: shown.slice((page - 1) * 10, page * 10).map(r => ({ name: r.displayName, stars: r.stars, text: r.text, day: r.day, reply: r.reply })),
    } });
  }
  // and the account's own: 404 while the switch (or ordering) is off, 401 without a session; only for a product it may review
  if (route === '/account/reviews' || route.startsWith('/account/reviews/')) {
    if (!settings.reviews || !settings.ordering) return send(res, 404, { error: 'پیدا نشد' });
    const owner = accountOf(req);
    if (!owner) return send(res, 401, { error: 'برای این کار وارد حساب خود شوید.', code: 'STOREFRONT_SESSION_REQUIRED' });
    const shownAs = String(accounts.get(owner)?.name ?? '').trim().split(/\s+/u)[0] || 'خریدار';
    const live = () => reviews.filter(r => r.owner === owner && !r.removed);
    const mineView = r => ({ id: r.id, slug: r.slug, name: r.name, onSite: products.some(p => p.slug === r.slug), stars: r.stars, text: r.text, status: r.status, reply: r.reply, writtenAt: '2026-12-01T08:00:00.000Z' });
    if (route === '/account/reviews' && req.method === 'GET') {
      return send(res, 200, { data: { data: live().map(mineView), shownAs, toReview: [...reviewable].filter(slug => !live().some(r => r.slug === slug)).map(slug => ({ slug, name: products.find(p => p.slug === slug)?.name ?? slug })) } });
    }
    const state = /^\/account\/reviews\/product\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(route);
    if (state && req.method === 'GET') {
      if (!products.some(p => p.slug === state[1])) return send(res, 404, { error: 'این محصول روی سایت نیست.', code: 'STOREFRONT_PRODUCT_NOT_FOUND' });
      const mine = live().find(r => r.slug === state[1]);
      const before = !mine && reviewedBefore.has(state[1]);
      return send(res, 200, { data: { eligible: !before && reviewable.has(state[1]), shownAs, mine: mine ? mineView(mine) : null, ...(before ? { reason: 'reviewed-before' } : {}) } });
    }
    const write = /^\/account\/reviews\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(route);
    if (write && req.method === 'PUT') {
      const body = await readBody(req);
      lastPost = { route, orderKey: '', session: String(req.headers['x-buyer-session'] ?? ''), body };
      if (reviewFail === 409) { reviewFail = 0; return send(res, 409, { error: 'امروز چند بار نظرتان را دربارهٔ این کالا پاک کرده‌اید؛ فردا دوباره بنویسید.', code: 'STOREFRONT_REVIEW_TOO_MANY' }); }
      if (reviewFail) { const status = reviewFail; reviewFail = 0; return send(res, status, { error: 'در دسترس نیست' }); }
      const product = products.find(p => p.slug === write[1]);
      if (!product) return send(res, 404, { error: 'این محصول روی سایت نیست.', code: 'STOREFRONT_PRODUCT_NOT_FOUND' });
      if (reviewedBefore.has(product.slug) && !live().some(r => r.slug === product.slug)) {
        return send(res, 403, { error: 'این قطعه پیش‌تر با همین حساب نظر گرفته است؛ از هر حساب برای هر قطعه یک نظر روی سایت می‌آید.', code: 'STOREFRONT_REVIEW_REVIEWED_BEFORE' });
      }
      if (!reviewable.has(product.slug)) return send(res, 403, { error: 'فقط پس از رسیدن سفارشی که این کالا را داشته می‌توانید برای آن نظر بنویسید.', code: 'STOREFRONT_REVIEW_NOT_ELIGIBLE' });
      if (!Number.isInteger(body.stars) || body.stars < 1 || body.stars > 5) return send(res, 400, { error: 'درخواست نادرست' });
      const text = String(body.text ?? '').replace(/\r\n?/g, '\n').trim();
      if ([...text].length > 1000) return send(res, 422, { error: 'متن نظر حداکثر ۱٬۰۰۰ نویسه است.', code: 'STOREFRONT_REVIEW_FIELD_INVALID', details: { field: 'text' } });
      let mine = live().find(r => r.slug === product.slug);
      const changed = !mine || mine.stars !== body.stars || mine.text !== text;
      if (!mine) {
        mine = { id: ++reviewSeq, owner, slug: product.slug, name: product.name, stars: 0, text: '', status: 'pending', reply: '', displayName: shownAs, day: '2026-12-01', removed: false };
        reviews.push(mine);
      }
      if (mine.stars !== body.stars || mine.text !== text) Object.assign(mine, { stars: body.stars, text, status: 'pending', reply: '' });
      return send(res, 200, { data: { eligible: true, shownAs, mine: mineView(mine), changed } });
    }
    const remove = /^\/account\/reviews\/(\d+)$/.exec(route);
    if (remove && req.method === 'DELETE') {
      lastPost = { route, orderKey: '', session: String(req.headers['x-buyer-session'] ?? ''), body: { method: 'DELETE' } };
      const mine = live().find(r => r.id === Number(remove[1]));
      if (!mine) return send(res, 404, { error: 'این نظر پیدا نشد.', code: 'STOREFRONT_REVIEW_NOT_FOUND' });
      mine.removed = true;
      return send(res, 200, { data: { removed: true } });
    }
    return send(res, 404, { error: 'پیدا نشد' });
  }
  if (route === '/account/addresses' || route.startsWith('/account/addresses/')) {
    const phone = accountOf(req);
    if (!phone) return send(res, 401, { error: 'برای این کار وارد حساب خود شوید.', code: 'STOREFRONT_SESSION_REQUIRED' });
    if (route === '/account/addresses' && req.method === 'GET') return send(res, 200, { data: bookView(phone) });
    const one = /^\/account\/addresses\/(\d+)(\/default)?$/.exec(route);
    const book = bookOf(phone);
    const row = one ? book.find(a => a.id === Number(one[1])) : null;
    if (!row) return send(res, 404, { error: 'این نشانی پیدا نشد.', code: 'STOREFRONT_ADDRESS_NOT_FOUND' });
    lastPost = { route, orderKey: '', session: String(req.headers['x-buyer-session'] ?? ''), body: { method: req.method } };
    if (one[2] && req.method === 'POST') { for (const a of book) a.isDefault = a === row; return send(res, 200, { data: bookView(phone) }); }
    if (!one[2] && req.method === 'DELETE') {
      book.splice(book.indexOf(row), 1);
      if (row.isDefault && book.length) [...book].sort((a, b) => b.id - a.id)[0].isDefault = true;
      return send(res, 200, { data: bookView(phone) });
    }
    return send(res, 404, { error: 'پیدا نشد' });
  }
  // v12 phase 10 (launch pack): MOCK_GROUP as JSON `{ session, group, slugs }` (11d: and `title`, `prices`) makes that session a buyer of the group,
  // pricing those products; the session `expired-session` is 401 and any other a retail buyer (403), as the ERP answers
  if (route === '/account/prices') {
    pricesAsked += 1;
    const session = String(req.headers['x-buyer-session'] ?? '');
    // 11d: or a list of such groups, each with a session of its own
    const groups = process.env.MOCK_GROUP ? [JSON.parse(process.env.MOCK_GROUP)].flat() : [];
    const group = groups.find(g => g.session === session) ?? groups[0] ?? null;
    if (group && session === group.session) {
      // v12 phase 11d: with the group's title, and `prices` (by slug) for a group price or a group's own sale
      const priced = slug => ({ slug, price: products.find(p => p.slug === slug)?.retailPrice ?? '0', compareAtPrice: null, discountPercent: null, saleEndsOn: null, ...(group.prices?.[slug] ?? {}) });
      return send(res, 200, { data: { group: group.group, title: group.title ?? '', prices: group.slugs.map(priced) } });
    }
    // site review fix 3c review: the ERP down for this read
    if (session === 'prices-down-session') return send(res, 503, { error: 'down' });
    if (session === 'expired-session') return send(res, 401, { error: 'دوباره وارد شوید.', code: 'STOREFRONT_SESSION_REQUIRED' });
    if (group || session) return send(res, 403, { error: 'گروه خرید ندارید.', code: 'STOREFRONT_NO_GROUP' });
    return send(res, 200, { data: { group: '', prices: [] } });
  }
  // v12 phase 8e: a proven email or phone on the signed-in account; replacing one needs the password
  if ((route === '/account/email' || route === '/account/phone') && req.method === 'POST') {
    const body = await readBody(req);
    lastPost = { route, orderKey: '', session: String(req.headers['x-buyer-session'] ?? ''), body };
    const owner = sessions.get(String(req.headers['x-buyer-session'] ?? ''));
    const account = owner && accounts.get(owner);
    if (!account) return send(res, 401, { error: 'برای این کار وارد حساب خود شوید.', code: 'STOREFRONT_SESSION_REQUIRED' });
    const byEmail = route === '/account/email';
    if (byEmail ? !emailProofOk(body.email, body.emailProof) : !proofOk(latin(body.phone), body.phoneProof)) return send(res, 422, { error: 'کد را دوباره بخواهید.', code: 'STOREFRONT_EMAIL_PROOF_REQUIRED' });
    const replacing = byEmail ? Boolean(account.email) && emailKey(account.email) !== emailKey(body.email) : Boolean(account.phone) && account.phone !== latin(body.phone);
    if (replacing && body.password !== account.password) return send(res, 422, { error: 'رمز حساب درست نیست.', code: 'STOREFRONT_ACCOUNT_FIELD_INVALID', details: { field: 'password' } });
    if (byEmail) account.email = String(body.email); else { account.phone = latin(body.phone); account.verified = true; }
    return send(res, 200, { data: view(account) });
  }
  if (route === '/account') {
    const owner = sessions.get(String(req.headers['x-buyer-session'] ?? ''));
    return owner ? send(res, 200, { data: view(accounts.get(owner)) }) : send(res, 401, { error: 'برای این کار وارد حساب خود شوید.', code: 'STOREFRONT_SESSION_REQUIRED' });
  }
  if (route === '/settings') return send(res, 200, { data: settings });
  if (route === '/brand') return send(res, 200, { data: brand });
  if (route === '/menus') return menusFail ? send(res, 500, { error: 'down' }) : send(res, 200, { data: menuPlaces });
  if (route === '/notices') {
    noticeReads++;
    if (noticesMissing) return send(res, 404, { error: 'پیدا نشد', code: 'NOT_FOUND' });
    return noticesFail ? send(res, 500, { error: 'down' }) : send(res, 200, { data: noticeData });
  }
  if (route === '/seo') return send(res, 200, { data: seo });
  if (route === '/shop-info') {
    if (shopInfoMode === 'fail') return send(res, 500, { error: 'down' });
    if (shopInfoMode === 'missing') return send(res, 404, { error: 'not found' });
    return send(res, 200, { data: shopInfo });
  }
  if (route === '/redirects') return send(res, 200, { data: redirectList });
  // phase 8.5b: the product feed, the same fields as the ERP's (storefrontFeed.service.ts)
  if (route === '/feed') {
    return send(res, 200, {
      data: products.map(p => ({
        slug: p.slug, sku: p.sku, name: p.name, category: p.category, collections: p.collections, retailPrice: p.retailPrice,
        compareAtPrice: p.compareAtPrice ?? null, discountPercent: p.discountPercent ?? null, saleEndsOn: p.saleEndsOn ?? null,
        description: (p.seoDescription || p.description || '').slice(0, 5000), material: p.material ?? '', color: p.color ?? '',
        inStock: p.stock.status !== 'out', images: (p.images.length ? p.images : p.cover ? [p.cover] : []).slice(0, 10),
        // v12 phase 10c: the day the product's page last changed; a product of the sample without one has none ('')
        updatedAt: p.updatedAt ?? '',
      })),
    });
  }
  if (route === '/campaigns') return send(res, 200, { data: campaignList.map(campaignSummary) });
  const endedSlug = /^\/campaigns\/([^/]+)\/ended$/.exec(route);
  if (endedSlug) {
    let wanted = '';
    try { wanted = decodeURIComponent(endedSlug[1]); } catch { return send(res, 400, { error: 'درخواست نادرست' }); }
    const page = endedCampaignList.find(c => c.slug === wanted);
    if (!page) return send(res, 404, { error: 'این صفحه پیدا نشد.', code: 'STOREFRONT_CAMPAIGN_NOT_FOUND' });
    const items = page.products.map(slug => products.find(p => p.slug === slug)).filter(Boolean).map(card);
    return send(res, 200, { data: { slug: page.slug, title: page.title, products: items } });
  }
  const campaignSlug = /^\/campaigns\/([^/]+)$/.exec(route);
  if (campaignSlug) {
    let wanted = '';
    try { wanted = decodeURIComponent(campaignSlug[1]); } catch { return send(res, 400, { error: 'درخواست نادرست' }); }
    const page = campaignList.find(c => c.slug === wanted);
    if (!page) return send(res, 404, { error: 'این صفحه پیدا نشد.', code: 'STOREFRONT_CAMPAIGN_NOT_FOUND' });
    const items = page.products.map(slug => products.find(p => p.slug === slug)).filter(Boolean).map(card);
    return send(res, 200, { data: { ...campaignSummary(page), body: page.body, discountCode: page.discountCode, products: items, facts: page.facts ?? campaignFacts,
      ...(campaignParts.parts ? { ...campaignParts, parts: withCards({ sections: campaignParts.parts }).sections } : {}) } });
  }
  // v12 phase 10c: «صفحه‌های سایت»: the published pages MOCK_PAGES gives as JSON (a list of pages as the ERP answers them,
  // where a «ردیف محصولات» section names catalog slugs in `products`); none by default, as an ERP with nothing published.
  // MOCK_PAGES=fail answers 500 and MOCK_PAGES=missing 404 for the list too, as an ERP not yet updated does.
  if (route === '/pages' || route.startsWith('/pages/')) {
    if (pagesMode === 'fail') return send(res, 500, { error: 'mock failure' });
    if (pagesMode === 'missing') return send(res, 404, { error: 'not found' });
    // a 200 that is no page: a proxy's own page (`html`), an empty answer (`empty`) and a bare `null` (`null`)
    if (pagesMode === 'html') return send(res, 200, Buffer.from('<html><body>gateway</body></html>'), { 'Content-Type': 'text/html' });
    if (pagesMode === 'empty') return send(res, 200, {});
    if (pagesMode === 'null') return send(res, 200, null);
    if (route === '/pages') {
      // as the ERP: the words of a fixed page (kind 'fixed') are read by name and are not in the list of pages
      return send(res, 200, { data: pageList.filter(p => p.kind !== 'fixed').map(({ slug, kind, title, noindex, updatedAt }) => ({ slug, kind, title, noindex, updatedAt })) });
    }
    const found = pageList.find(p => p.slug === route.slice('/pages/'.length));
    if (!found) return send(res, 404, { error: 'صفحه پیدا نشد.', code: 'STOREFRONT_PAGE_NOT_FOUND' });
    return send(res, 200, { data: withCards(found) });
  }
  // a look at the site with real pictures: MOCK_MEDIA_DIR names a folder of `<sha256>.webp` files to answer `/media/<file>` from
  // (nothing is answered without it, as before)
  if (route.startsWith('/media/') && process.env.MOCK_MEDIA_DIR && /^\/media\/[0-9a-f]{64}(-thumb)?\.webp$/.test(route)) {
    const bytes = await readFile(path.join(process.env.MOCK_MEDIA_DIR, route.slice('/media/'.length))).catch(() => null);
    if (bytes) return send(res, 200, bytes, { 'Content-Type': 'image/webp' });
  }
  if (route === '/home') {
    homeReads += 1;
    if (homeMode === 'fail') return send(res, 500, { error: 'mock failure' });
    // a 404 that is not the ERP's (a web server in front of it): a failed read too, not «not published»
    if (homeMode === 'gone') return send(res, 404, Buffer.from('<html><body>404 Not Found</body></html>'), { 'Content-Type': 'text/html' });
    // a 200 that is no home page (an empty answer, one with nothing to draw) is a failed read for the site, not «not published»
    if (homeMode === 'empty') return send(res, 200, {});
    if (homeMode === 'nothing') return send(res, 200, { data: { ...homeAnswer, sections: [{ kind: 'unknown-part' }] } });
    if (homeMode !== 'ok' || !homeAnswer) return send(res, 404, { error: 'صفحهٔ اصلی هنوز منتشر نشده است.', code: 'STOREFRONT_HOME_NOT_PUBLISHED' });
    return send(res, 200, { data: homeWithCards(homeAnswer) });
  }
  if (route.startsWith('/collections/')) {
    const found = collectionPages[decodeURIComponent(route.slice('/collections/'.length))];
    if (!found) return send(res, 404, { error: 'کالکشن پیدا نشد.', code: 'STOREFRONT_COLLECTION_NOT_FOUND' });
    if (found === 'fail') return send(res, 500, { error: 'mock failure' });
    return send(res, 200, { data: { ...found, parts: withCards({ sections: found.parts ?? [] }).sections } });
  }
  if (route === '/collections') {
    if (collectionsMode === 'fail') return send(res, 500, { error: 'mock failure' });
    if (collectionsMode === 'missing') return send(res, 404, { error: 'not found' });
    return send(res, 200, { data: collectionTexts });
  }
  if (route === '/news' || route === '/news-index' || route.startsWith('/news/')) {
    if (newsMode === 'fail') return send(res, 500, { error: 'mock failure' });
    if (newsMode === 'missing') return send(res, 404, { error: 'not found' });
    const items = news.enabled ? (news.items ?? []) : [];
    if (route === '/news-index') return send(res, 200, { data: items.map(({ slug, date, updatedAt }) => ({ slug, date, updatedAt })) });
    if (route === '/news') {
      const pageSize = news.pageSize ?? 12;
      const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
      newsReads[page] = (newsReads[page] ?? 0) + 1;
      // as the ERP: a page past 9999 is refused
      if (page > 9999) return send(res, 400, { error: 'validation', code: 'VALIDATION_ERROR' });
      const data = items.slice((page - 1) * pageSize, page * pageSize).map(({ slug, title, summary, date, cover }) => ({ slug, title, summary, date, cover: cover ?? null }));
      return send(res, 200, { enabled: Boolean(news.enabled), data, total: items.length, page: news.enabled ? page : 1, pageSize });
    }
    const found = items.find(item => item.slug === route.slice('/news/'.length));
    if (!found) return send(res, 404, { error: 'خبر پیدا نشد.', code: 'STOREFRONT_NEWS_NOT_FOUND' });
    return send(res, 200, { data: found });
  }
  // v12 phase 10c: «پیش‌نمایش»: MOCK_PREVIEWS (JSON) maps a key (sent in `X-Preview-Key`) to a page as the ERP answers it (with
  // `expiresAt`); any other key is 404, as an unknown or ended link is. An image under a key answers a few bytes for a file named in MOCK_PREVIEW_MEDIA.
  if (route === '/page-preview' || route.startsWith('/page-preview/media/')) {
    // every request counts, whatever its key: a test then sees that a key in another shape was never sent here
    previewReads += 1;
    const presented = String(req.headers['x-preview-key'] ?? '');
    // the key belongs in the header alone: an address (or its query) that carries it would put it in the ERP's log
    if (url.search !== '' || (presented !== '' && String(req.url).includes(presented))) previewKeysInAddress += 1;
    const found = previews[presented];
    // a key given as "fail" answers 500, as an ERP in trouble does for a link that is still good
    if (found === 'fail') return send(res, 500, { error: 'خطای سرور' });
    if (!found) return send(res, 404, { error: 'پیش‌نمایش پیدا نشد یا زمانش گذشته است.', code: 'STOREFRONT_PAGE_PREVIEW_NOT_FOUND' });
    if (route === '/page-preview') return send(res, 200, { data: found.home ? { ...withCards(found), home: homeWithCards(found.home) } : withCards(found) });
    const file = route.slice('/page-preview/media/'.length);
    if (previewMedia.includes(file)) return send(res, 200, Buffer.from(`preview-image-${file}`), { 'Content-Type': 'image/webp' });
    return send(res, 404, { error: 'not found' });
  }
  if (route === '/facets') {
    return send(res, 200, { data: { collections: facet(products.flatMap(p => p.collections)), categories: facet(products.map(p => p.category)) } });
  }
  if (route === '/products') {
    const words = wordsOf(url.searchParams.get('q') ?? '');
    const collection = url.searchParams.get('collection') ?? '';
    const category = url.searchParams.get('category') ?? '';
    const sort = url.searchParams.get('sort') ?? 'default';
    const page = Number(url.searchParams.get('page') ?? 1);
    const limit = Math.min(PAGE_MAX, Number(url.searchParams.get('limit') ?? 24));
    // the ERP's own limits (src/routes/storefrontApi.routes.ts): a longer text is a 400 there too
    // v12 phase 12a: the filters, read as the ERP reads them (src/lib/storefront/storefrontCatalogFilters.ts)
    const p12 = name => url.searchParams.get(name);
    const color = p12('color') ?? '';
    const material = p12('material') ?? '';
    const tooLong = [url.searchParams.get('q'), collection, category, color, material].some(t => (t ?? '').length > TEXT_MAX);
    const badFilter = ['min_price', 'max_price'].some(k => p12(k) !== null && !/^\d{1,15}$/.test(p12(k)))
      || ['in_stock', 'on_sale', 'facets'].some(k => p12(k) !== null && p12(k) !== '1');
    if (tooLong || badFilter || !SORTS.includes(sort) || !(page >= 1) || !(limit >= 1)) return send(res, 400, { error: 'درخواست نادرست' });
    lastCatalogQuery = url.search;
    lastCatalogVisitor = String(req.headers['x-storefront-client-ip'] ?? '');
    let min = p12('min_price') === null ? null : BigInt(p12('min_price'));
    let max = p12('max_price') === null ? null : BigInt(p12('max_price'));
    if (min !== null && max !== null && min > max) [min, max] = [max, min];
    const inStockOf = p => p.stock?.status !== 'out';
    const passes = (p, skip) => (!collection || skip === 'collection' || p.collections.includes(collection))
      && (!category || skip === 'category' || p.category === category)
      && (skip === 'search' || words.every(word => searchTextOf(p).includes(word)))
      && (!color || skip === 'color' || (p.color ?? '') === color)
      && (!material || skip === 'material' || (p.material ?? '') === material)
      && (p12('in_stock') !== '1' || skip === 'inStock' || inStockOf(p))
      && (p12('on_sale') !== '1' || skip === 'onSale' || Boolean(p.saleEndsOn))
      && (skip === 'price' || ((min === null || BigInt(p.retailPrice) >= min) && (max === null || BigInt(p.retailPrice) <= max)));
    let list = products.filter(p => passes(p, null));
    // the ERP sorts «تازه‌ترین» by when the site row was first saved (site review fix 4a); the mock has no such time, so by number
    if (sort === 'newest') list = [...list].sort((a, b) => b.itemId - a.itemId);
    if (sort === 'price_asc') list = [...list].sort((a, b) => cmp(a.retailPrice, b.retailPrice) || a.itemId - b.itemId);
    if (sort === 'price_desc') list = [...list].sort((a, b) => cmp(b.retailPrice, a.retailPrice) || a.itemId - b.itemId);
    // site design piece 7: as the ERP, «پیشنهاد ما» (no sort) puts the items out of stock after the rest, each part in its order
    if (!['newest', 'price_asc', 'price_desc'].includes(sort)) list = [...list.filter(inStockOf), ...list.filter(p => !inStockOf(p))];
    const nearest = words.length && !list.length
      ? products.filter(p => passes(p, 'search') && words.some(word => searchTextOf(p).includes(word))).slice(0, 8).map(card) : [];
    const under = skip => products.filter(p => passes(p, skip));
    const prices = under('price').map(p => BigInt(p.retailPrice));
    const filters = p12('facets') === '1' ? {
      collections: facet(under('collection').flatMap(p => p.collections)), categories: facet(under('category').map(p => p.category)),
      colors: facet(under('color').map(p => p.color ?? '')), materials: facet(under('material').map(p => p.material ?? '')),
      inStock: under('inStock').filter(inStockOf).length, onSale: under('onSale').filter(p => Boolean(p.saleEndsOn)).length,
      price: prices.length ? { min: prices.reduce((a, b) => (b < a ? b : a)).toString(), max: prices.reduce((a, b) => (b > a ? b : a)).toString() } : null,
    } : undefined;
    return send(res, 200, { data: list.slice((page - 1) * limit, page * limit).map(card), total: list.length, page, limit, ...(filters ? { filters } : {}), ...(nearest.length ? { nearest } : {}) });
  }
  const slug = /^\/products\/([^/]+)$/.exec(route);
  if (slug) {
    if (decodeURIComponent(slug[1]).length > SLUG_MAX) return send(res, 400, { error: 'درخواست نادرست' });
    const found = products.find(p => p.slug === decodeURIComponent(slug[1]));
    return found ? send(res, 200, { data: detail(found) }) : send(res, 404, { error: 'محصول پیدا نشد.' });
  }
  // site design piece 17: the video of a «فیلم کوتاه» part, `<sha256>.mp4` in the fixture's `media/` (or MOCK_MEDIA_DIR),
  // answering one `Range` of bytes as the ERP's sendFile does; the preview's under any key it knows
  const video = /^\/(?:page-preview\/)?videos\/([0-9a-f]{64}\.mp4)$/.exec(route);
  if (video) {
    const previewKey = String(req.headers['x-preview-key'] ?? '');
    if (route.startsWith('/page-preview/') && (typeof previews[previewKey] !== 'object' || String(req.url).includes(previewKey))) return send(res, 404, { error: 'پیدا نشد' });
    const bytes = await readFile(path.join(process.env.MOCK_MEDIA_DIR ?? path.join(dir, 'media'), video[1])).catch(() => null);
    if (!bytes) return send(res, 404, { error: 'پیدا نشد' });
    const head = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=31536000, immutable' };
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (!range || (!range[1] && !range[2])) return send(res, 200, bytes, { ...head, 'Content-Length': String(bytes.length) });
    const start = range[1] ? Number(range[1]) : Math.max(0, bytes.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
    if (start > end || start >= bytes.length) return send(res, 416, Buffer.alloc(0), { ...head, 'Content-Range': `bytes */${bytes.length}` });
    return send(res, 206, bytes.subarray(start, end + 1), { ...head, 'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': String(end - start + 1) });
  }
  const media = /^\/media\/([0-9a-f]{64}(-thumb)?\.webp)$/.exec(route);
  if (media) {
    try {
      const file = await readFile(path.join(dir, 'media', media[1]));
      return send(res, 200, file, { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable' });
    } catch {
      return send(res, 404, { error: 'پیدا نشد' });
    }
  }
  return send(res, 404, { error: 'پیدا نشد' });
}).listen(port, '127.0.0.1', () => console.log(`mock storefront api on http://127.0.0.1:${port}/api/storefront/v1 (fixture ${dir})`));
