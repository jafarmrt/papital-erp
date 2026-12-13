import { Link } from 'react-router';
import { Instagram, Linkedin, MessageCircle, PlaySquare, Send, Youtube, type LucideIcon } from 'lucide-react';
import type { RootData } from '../root';
import { categoryPath, collectionPath } from '../lib/brand';
import { faDigits, formatPrice } from '../lib/format';
import { DEFAULT_SHOP, type SiteShop } from '../lib/shopInfo';
import { whatsappLink } from '../lib/whatsapp';
import { INFO_PAGES } from '../content/pages';
import { InstallButton } from './InstallButton';
import { outsideLink, type SiteMenuItem } from '../lib/menus';

const footerLink = 'inline-flex min-h-10 items-center hover:underline';
/** the brand and «ارسال و پرداخت» columns plus the link columns, side by side from the desktop width */
const FOOTER_GRID: Readonly<Record<number, string>> = { 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5', 6: 'lg:grid-cols-6' };

/** v12 phase 9c: a column of the ERP's «پاورقی» (a heading and its links) */
function MenuColumn({ column }: { column: SiteMenuItem }) {
  const links = column.href ? [column, ...column.children] : column.children;
  return (
    <nav aria-label={column.label}>
      <p className="font-bold">{column.label}</p>
      <ul className="mt-3 space-y-1">
        {links.map((item, i) => (
          <li key={`${i}-${item.label}`}>
            {item.external
              ? <a href={item.href} className={footerLink} {...outsideLink(item)}>{item.label}</a>
              : <Link to={item.href} className={footerLink}>{item.label}</Link>}
          </li>
        ))}
      </ul>
    </nav>
  );
}

const SOCIAL_ICONS: Readonly<Record<SiteShop['social'][number]['name'], LucideIcon>> = {
  instagram: Instagram, telegram: Send, youtube: Youtube, aparat: PlaySquare, linkedin: Linkedin,
};
const iconLink = 'flex size-11 items-center justify-center rounded-control border border-current/20';

/** v12 phase 10a: the shop's address and contact details of the ERP's «اطلاعات فروشگاه»; nothing while none is written */
function ContactLines({ contact }: { contact: SiteShop['contact'] }) {
  const { address, postalCode, phone, mobile, email, hours } = contact;
  if (!address && !postalCode && !phone && !mobile && !email && !hours) return null;
  return (
    <address className="mt-4 space-y-1 text-sm not-italic opacity-75" data-shop-contact>
      {address ? <p>{address}</p> : null}
      {postalCode ? <p>کد پستی <span dir="ltr">{faDigits(postalCode)}</span></p> : null}
      {phone ? <p>تلفن <a href={`tel:${phone}`} dir="ltr" className="hover:underline">{faDigits(phone)}</a></p> : null}
      {mobile ? <p>همراه <a href={`tel:${mobile}`} dir="ltr" className="hover:underline">{faDigits(mobile)}</a></p> : null}
      {email ? <p><a href={`mailto:${email}`} dir="ltr" className="break-all hover:underline">{email}</a></p> : null}
      {hours ? <p>{hours}</p> : null}
    </address>
  );
}

/**
 * The footer: the brand column and «ارسال و پرداخت», then the link columns «خرید», «کالکشن‌ها» and «پاپیتال», or (v12 phase
 * 9c) the columns of the ERP's «پاورقی» while it is on. v12 phase 10a: the brand's name and motto, the sentence under the
 * logo, the social pages, the contact details, the title and lines of «ارسال و پرداخت», the link to the brand's site in
 * another language, the e-namad seal and the last line are the ERP's «اطلاعات فروشگاه»; a field left empty there keeps
 * the words this footer always had.
 */
export function SiteFooter({ data }: { data: RootData | undefined }) {
  const columns = data?.menus?.footer ?? null;
  const shop = data?.shop ?? DEFAULT_SHOP;
  const alternateSiteUrl = data?.seo.alternateSiteUrl ?? '';
  // design piece 2: with no footer menu and no collection on the site, the «کالکشن‌ها» column would be an empty heading
  const collections = (data?.collections ?? []).slice(0, 12);
  const linkColumns = columns?.length ?? (collections.length ? 3 : 2);
  return (
    <footer data-tone="deep" className="mt-24 bg-primary text-primary-foreground">
      {/* حاشیهٔ کاشی (راهنمای برند ۳٫۳، بخش ۶٫۳: قاب): نوار لوزی‌های لاجوردی و فیروزه‌ای با نقطهٔ زرین، از بستهٔ قلم ۱۲ */}
      <div aria-hidden="true" className="h-[19px] border-y-4 border-background bg-background bg-[url(/brand-kit/border-band.svg)] bg-[length:44px_11px] bg-repeat-x" />
      <div className={`mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:grid-cols-2 ${FOOTER_GRID[2 + linkColumns] ?? 'lg:grid-cols-5'} lg:px-8`}>
        <div>
          {/* brand book 3.3: the ERP's one (lapis) logo, drawn milk-white on the lapis footer through a mask; a logo that
              cannot be transparent (a JPEG, an opaque PNG) would be a solid block that way, so it sits on a small
              milk-white plate as it is */}
          {data?.logoUrl && data.logoMaskable
            ? <span role="img" aria-label={shop.brand.fullName} data-footer-logo="mask" className="block aspect-[2.35/1] h-14 bg-primary-foreground" style={{ WebkitMask: `url(${data.logoUrl}) right center / contain no-repeat`, mask: `url(${data.logoUrl}) right center / contain no-repeat` }} />
            : data?.logoUrl
              ? <span className="inline-block rounded-control bg-primary-foreground px-3 py-2"><img src={data.logoUrl} alt={shop.brand.fullName} loading="lazy" data-footer-logo="plate" className="h-12 w-auto max-w-48 object-contain" /></span>
              : <p className="text-2xl font-extrabold">{shop.brand.name}</p>}
          {/* brand redesign piece D: the motto on its own line and with no full stop, as the brand book writes it */}
          <p className="mt-3 font-heading text-xl">{shop.brand.tagline}</p>
          <p className="mt-2 text-muted-foreground">{shop.footerNote}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {shop.social.map((page) => {
              const Icon = SOCIAL_ICONS[page.name];
              return (
                <a key={page.name} href={page.href} className={iconLink} aria-label={`${page.title} ${shop.brand.name}`} rel="noopener">
                  <Icon className="size-5" strokeWidth={1.75} aria-hidden />
                </a>
              );
            })}
            {data?.whatsapp ? (
              <a href={whatsappLink(data.whatsapp)} className={iconLink} aria-label="گفت‌وگو در واتس‌اپ" rel="noopener">
                <MessageCircle className="size-5" strokeWidth={1.75} aria-hidden />
              </a>
            ) : null}
          </div>
          <ContactLines contact={shop.contact} />
          {alternateSiteUrl ? (
            <p className="mt-3 text-sm"><a href={alternateSiteUrl} rel="noopener" className={footerLink}>{shop.alternateSiteLabel}</a></p>
          ) : null}
          {data?.pwa ? <InstallButton brandName={shop.brand.name} /> : null}
        </div>
        {columns ? columns.slice(0, 2).map((column, i) => <MenuColumn key={`${i}-${column.label}`} column={column} />) : null}
        {columns ? null : <nav aria-label="دسته‌ها">
          <p className="font-bold">خرید</p>
          <ul className="mt-3 space-y-1">
            <li><Link to="/products" className="inline-flex min-h-10 items-center hover:underline">همهٔ محصولات</Link></li>
            {(data?.categories ?? []).map(c => (
              <li key={c.name}><Link to={categoryPath(c.name)} className="inline-flex min-h-10 items-center hover:underline">{c.name}</Link></li>
            ))}
          </ul>
        </nav>}
        {columns || !collections.length ? null : <nav aria-label="کالکشن‌ها">
          <p className="font-bold">کالکشن‌ها</p>
          <ul className="mt-3 grid grid-cols-2 gap-x-4">
            {collections.map(c => (
              <li key={c.name}><Link to={collectionPath(c.name)} className="inline-flex min-h-10 items-center hover:underline">{c.name}</Link></li>
            ))}
          </ul>
        </nav>}
        <div>
          <p className="font-bold">{shop.shipping.title}</p>
          <ul className="mt-3 space-y-2 opacity-75">
            {/* these two always come from the live settings of the ERP, whatever the owner's own lines say */}
            {data?.shippingTitles.length ? <li>ارسال با {data.shippingTitles.join('، ')}</li> : null}
            {data?.freeShippingThreshold ? <li>ارسال رایگان برای خرید از {formatPrice(data.freeShippingThreshold)} به بالا</li> : null}
            {shop.shipping.lines.length ? shop.shipping.lines.map((line, i) => <li key={i}>{line}</li>) : (
              <>
                <li>پرداخت کارت‌به‌کارت</li>
                <li><Link to="/corporate-gift" className="inline-flex min-h-10 items-center underline-offset-4 hover:underline">هدیهٔ سازمانی</Link> با فاکتور رسمی</li>
                <li><Link to="/wholesale" className="inline-flex min-h-10 items-center underline-offset-4 hover:underline">درخواست خرید عمده</Link></li>
              </>
            )}
          </ul>
        </div>
        {columns ? columns.slice(2).map((column, i) => <MenuColumn key={`${i}-${column.label}`} column={column} />) : (
          <nav aria-label={shop.brand.name}>
            <p className="font-bold">{shop.brand.name}</p>
            <ul className="mt-3 space-y-1">
              {INFO_PAGES.map(p => (
                <li key={p.slug}><Link to={`/${p.slug}`} className={footerLink}>{p.title}</Link></li>
              ))}
            </ul>
          </nav>
        )}
      </div>
      <div className="flex flex-col items-center gap-4 border-t border-border px-4 py-5">
        {shop.enamad ? (
          // the seal's own page checks where the visitor came from, so both ask the browser to name this site
          <a href={shop.enamad.linkUrl} target="_blank" rel="noopener" referrerPolicy="origin" data-enamad>
            <img src={shop.enamad.imageUrl} alt="نماد اعتماد الکترونیکی" referrerPolicy="origin" loading="lazy" className="h-24 w-auto rounded-control bg-card" />
          </a>
        ) : null}
        <p className="text-center text-sm opacity-75">{shop.copyright}</p>
      </div>
    </footer>
  );
}
