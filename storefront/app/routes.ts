import { type RouteConfig, index, route } from '@react-router/dev/routes';

export default [
  index('routes/home.tsx'),
  route('products', 'routes/products.tsx', { id: 'products' }),
  route('collections/:name', 'routes/products.tsx', { id: 'collection' }),
  route('p/:slug', 'routes/product.tsx'),
  route('media/:file', 'routes/media.ts'),
  // site design piece 17: the video of a «فیلم کوتاه» part (its `Range` answered by the ERP)
  route('media/video/:file', 'routes/mediaVideo.ts'),
  route('brand/:kind', 'routes/brandImage.ts'),
  // brand redesign: the Doran display face, read from a folder on the server (never in this public repository)
  route('brand-fonts/:file', 'routes/brandFont.ts'),
  route('healthz', 'routes/healthz.ts'),
  route('robots.txt', 'routes/robots.ts'),
  route('sitemap.xml', 'routes/sitemap.ts'),
  // v11 phase 8.5b: the product feed (Google's format)
  route('feeds/google.xml', 'routes/feedGoogle.ts'),
  route('manifest.webmanifest', 'routes/manifest.ts'),
  route('sw.js', 'routes/serviceWorker.ts'),
  ...(['about', 'contact', 'shipping', 'terms', 'privacy'] as const).map(slug => route(slug, 'routes/info.tsx', { id: `info-${slug}` })),
  // v12 phase 10c: a page the shop made in the ERP's «صفحه‌های سایت» (the five base pages keep the addresses above)
  route('pages/:slug', 'routes/page.tsx'),
  // v12 phase 10d: the news of the ERP's «خبرهای سایت»: the list, a page at a time, and one item
  route('news', 'routes/news.tsx'),
  route('news/:slug', 'routes/newsItem.tsx'),
  // v12 phase 10c: «پیش‌نمایش»: a colleague's one-hour link to a page's draft, and the draft's images under the same key
  route('preview/:token', 'routes/pagePreview.tsx'),
  route('preview/:token/media/:file', 'routes/pagePreviewMedia.ts'),
  route('preview/:token/video/:file', 'routes/pagePreviewVideo.ts'),
  // v11 phase 8.4b: sign-in, sign-up, the set-password link and sign-out (the /account area itself is 8.2b's)
  route('account/sign-in', 'routes/accountSignIn.tsx'),
  route('account/sign-up', 'routes/accountSignUp.tsx'),
  route('account/set-password', 'routes/accountSetPassword.tsx'),
  route('account/forgot-password', 'routes/accountForgotPassword.tsx'),
  route('account/contact', 'routes/accountContact.tsx'),
  route('account/sign-out', 'routes/accountSignOut.ts'),
  // v11 phase 8.2: the cart, the checkout, an order's page and the account's own orders
  route('account', 'routes/account.tsx'),
  // v12 phase 12c: «علاقه‌مندی‌های من» (where every heart is sent), and the kept products for a page's hearts
  route('account/wishlist', 'routes/accountWishlist.tsx'),
  route('account/wishlist/saved', 'routes/accountWishlistSaved.ts'),
  // v12 phase 12d: «منتظر موجود شدن», and where every «موجود شد خبرم کن» is sent
  route('account/stock-alerts', 'routes/accountStockAlerts.tsx'),
  // v12 phase 12e: «نظرهای من», and where every review form of the site is sent
  route('account/reviews', 'routes/accountReviews.tsx'),
  route('cart', 'routes/cart.tsx'),
  route('checkout', 'routes/checkout.tsx'),
  route('orders/track', 'routes/orderTrack.tsx'),
  route('orders/:number', 'routes/order.tsx'),
  // v11 phase 8.2c: the corporate gift form (a CRM lead in the ERP)
  route('corporate-gift', 'routes/corporateGift.tsx'),
  // v12 phase 10f: where a form of «فرم‌های سایت» is sent, and the form on its own
  route('forms/:key', 'routes/formPage.tsx'),
  // v11 phase 8.5b: «صفحه‌های ویژه», the campaign and occasion pages (Yalda first)
  route('campaigns/:slug', 'routes/campaign.tsx'),
  // v12 phase 8a: the phone's bottom bar (دسته‌ها، جست‌وجو) and «درخواست خرید عمده» (site review 2.3)
  route('categories', 'routes/categories.tsx'),
  // v12 phase 12a: one category's list at its own address (the same page as «همهٔ محصولات»)
  route('categories/:category', 'routes/products.tsx', { id: 'category' }),
  route('search', 'routes/search.tsx'),
  route('wholesale', 'routes/wholesale.tsx'),
  route('*', 'routes/notFound.tsx'),
] satisfies RouteConfig;
