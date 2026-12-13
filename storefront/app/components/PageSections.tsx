import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { MapPin } from 'lucide-react';
import type { SectionBackground } from '@erp/storefront/storefrontPageParts';
import { PAGE_ICON_SHAPES } from './pageIcons';
import { FaqList } from './FaqList';
import { collectionPath } from '../lib/brand';
import { formatPrice } from '../lib/format';
import { docIsBlank, isBlank, type SitePageSection } from '../lib/pages';
import { ProductGrid } from './ProductCard';
import { PageButton, PageImg, Title } from './PagePieces';
import { StepsPart, TilesPart } from './PageCards';
import { ShopPhotoPart } from './ShopPhotoPart';
import { VideoPart } from './VideoPart';
import { ReviewsPart } from './ReviewsPart';
import { RichText } from './RichText';
import { SiteFormBlock } from './SiteFormBlock';

/**
 * v12 phase 10c: the sections of a page of the ERP's «صفحه‌های سایت», each kind drawn by the site itself. A section is
 * a band as wide as the window with its content in the site's column; nothing in it is wider than a 360 px phone (an
 * image shrinks, a long word breaks, a table scrolls inside its own box). A section left with nothing to show (its
 * image left the library, none of its products is on the site now) is not drawn at all.
 */
export interface ShippingView {
  methods: Array<{ title: string; description: string; cost: string; free: boolean }>;
  freeShippingThreshold: string;
}

/**
 * The four grounds of a section. The ERP keeps the names it was first given (`cream`, `brand`); `ui` titles there say what
 * the site draws. Brand book 3.3: `white` is the milk-white page, `cream` tile-white, and the old `brand` ground is drawn
 * solid lapis like `dark` (the ERP shows both as «لاجوردی»).
 */
const GROUNDS: Readonly<Record<SectionBackground, string>> = {
  white: 'bg-background text-foreground',
  cream: 'bg-brand-soft text-foreground',
  brand: 'bg-primary text-primary-foreground',
  dark: 'bg-primary text-primary-foreground',
};
const isDeep = (background: SectionBackground) => background === 'brand' || background === 'dark';

const ICONS = PAGE_ICON_SHAPES;
const CARD_COLUMNS: Readonly<Record<number, string>> = { 1: '', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' };

/** `listClassName`: the list is a white card, so on a deep ground it is given the dark text of a card */
/** the list is a tile-white card, so on a lapis section it says it is light again (its words and lines turn dark) */
export function ShippingMethodsList({ shipping, listClassName = '' }: { shipping: ShippingView; listClassName?: string }) {
  const free = shipping.methods.filter(m => m.free);
  return (
    <>
      {shipping.methods.length ? (
        <ul data-tone="light" className={`divide-y divide-border rounded-surface border border-border bg-card${listClassName ? ` ${listClassName}` : ''}`}>
          {shipping.methods.map(m => (
            <li key={m.title} className="space-y-1 px-4 py-4">
              <p className="font-bold text-foreground">{m.title}</p>
              {m.description ? <p className="text-muted-foreground">{m.description}</p> : null}
              {m.cost ? <p>{m.cost}</p> : null}
            </li>
          ))}
        </ul>
      ) : <p>روش‌های ارسال به‌زودی همین‌جا نوشته می‌شوند.</p>}
      {/^[1-9]\d*$/.test(shipping.freeShippingThreshold) && free.length ? (
        <p>برای خرید از {formatPrice(shipping.freeShippingThreshold)} به بالا، ارسال با {free.map(m => m.title).join('، ')} رایگان است.</p>
      ) : null}
    </>
  );
}

/** What a section holds, or null when it has nothing to show */
function body(section: SitePageSection, lead: boolean, shipping: ShippingView | null): ReactNode {
  const deep = isDeep(section.background);
  switch (section.kind) {
    case 'hero': {
      if (isBlank(section.title) && isBlank(section.text) && !section.image) return null;
      return (
        <div className={section.image ? 'grid items-center gap-8 lg:grid-cols-2 lg:gap-12' : 'max-w-3xl'}>
          <div className="min-w-0 space-y-4">
            <Title lead={lead}>{section.title}</Title>
            {!isBlank(section.text) ? <p className="text-lg leading-9 break-words whitespace-pre-line opacity-90">{section.text}</p> : null}
            <PageButton label={section.buttonLabel} href={section.buttonHref} deep={deep} />
          </div>
          {section.image ? <PageImg image={section.image} eager={lead} sizes="(min-width: 1024px) 480px, 100vw" className="w-full rounded-surface object-cover" /> : null}
        </div>
      );
    }
    case 'text':
      return docIsBlank(section.doc) ? null : <RichText doc={section.doc} className="max-w-3xl" />;
    case 'textImage': {
      if (isBlank(section.title) && docIsBlank(section.doc) && !section.image) return null;
      return (
        <div className={section.image ? 'grid items-center gap-8 lg:grid-cols-2 lg:gap-12' : 'max-w-3xl'}>
          {/* the page is right-to-left: the first column is the right one */}
          {section.image ? <PageImg image={section.image} sizes="(min-width: 1024px) 480px, 100vw" className={`w-full rounded-surface object-cover ${section.imageSide === 'left' ? 'lg:order-last' : ''}`} /> : null}
          <div className="min-w-0 space-y-4">
            <Title lead={lead}>{section.title}</Title>
            <RichText doc={section.doc} />
            <PageButton label={section.buttonLabel} href={section.buttonHref} deep={deep} />
          </div>
        </div>
      );
    }
    case 'iconCards': {
      if (section.cards.length === 0) return null;
      return (
        <div className="space-y-6">
          <Title lead={lead}>{section.title}</Title>
          <ul className={`grid gap-4 ${CARD_COLUMNS[Math.min(section.cards.length, 4)]}`}>
            {section.cards.map((card, i) => {
              const Icon = ICONS[card.icon];
              return (
                <li key={i} className={`min-w-0 space-y-2 rounded-surface border p-5 ${deep ? 'border-current/20' : 'border-border bg-card'}`}>
                  <Icon className={`size-8 ${deep ? '' : 'text-brand'}`} strokeWidth={1.5} aria-hidden />
                  {!isBlank(card.title) ? <h3 className="font-bold break-words">{card.title}</h3> : null}
                  {!isBlank(card.text) ? <p className="text-sm leading-7 break-words opacity-85">{card.text}</p> : null}
                </li>
              );
            })}
          </ul>
        </div>
      );
    }
    case 'gallery': {
      if (section.images.length === 0) return null;
      // site design piece 14: «یک ردیف», six square photos in a row on a computer and a row to slide on a phone, and a
      // button beside the title (an Instagram page, say)
      const strip = section.layout === 'strip';
      const button = !isBlank(section.buttonLabel) && section.buttonHref !== '';
      return (
        <div className="space-y-6">
          {button ? (
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              {/* a title of one long word breaks rather than pushing the page wider on a phone */}
              <div className="min-w-0 max-w-full"><Title lead={lead}>{section.title}</Title></div>
              <PageButton label={section.buttonLabel} href={section.buttonHref} deep={deep} />
            </div>
          ) : <Title lead={lead}>{section.title}</Title>}
          {strip ? (
            // a row that slides is reached by the keyboard too (it holds nothing else that takes the focus)
            <ul tabIndex={0} aria-label={isBlank(section.title) ? 'گالری عکس' : section.title}
              className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2 focus-visible:outline-2 focus-visible:outline-offset-4 lg:grid lg:grid-cols-6 lg:gap-4 lg:overflow-visible lg:pb-0">
              {section.images.map((image, i) => (
                <li key={i} className="w-[42%] shrink-0 snap-start sm:w-[30%] lg:w-auto">
                  <PageImg image={image} sizes="(min-width: 1024px) 200px, (min-width: 640px) 30vw, 42vw" className="aspect-square w-full rounded-surface bg-card object-cover" />
                </li>
              ))}
            </ul>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:gap-4">
              {section.images.map((image, i) => (
                <li key={i} className="min-w-0">
                  <PageImg image={image} sizes="(min-width: 1024px) 320px, (min-width: 640px) 32vw, 48vw" className="aspect-square w-full rounded-surface bg-card object-cover" />
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    }
    case 'people': {
      const people = section.people.filter(person => !isBlank(person.name));
      if (people.length === 0) return null;
      return (
        <div className="space-y-6">
          <Title lead={lead}>{section.title}</Title>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {people.map((person, i) => (
              <li key={i} className={`min-w-0 space-y-2 rounded-surface border p-5 text-center ${deep ? 'border-current/20' : 'border-border bg-card'}`}>
                {person.image ? <PageImg image={person.image} sizes="96px" className="mx-auto size-24 rounded-surface bg-card object-cover" /> : null}
                <h3 className="font-bold break-words">{person.name}</h3>
                {!isBlank(person.role) ? <p className="text-sm break-words opacity-85">{person.role}</p> : null}
                {!isBlank(person.contact) ? <p className="text-sm break-all opacity-85"><bdi>{person.contact}</bdi></p> : null}
              </li>
            ))}
          </ul>
        </div>
      );
    }
    case 'map': {
      const links = [
        { href: section.neshanUrl, label: 'مسیریابی با نشان' }, { href: section.baladUrl, label: 'مسیریابی با بلد' }, { href: section.googleUrl, label: 'مسیریابی با نقشهٔ گوگل' },
      ].filter(link => link.href && !link.href.startsWith('/'));
      if (!section.image && isBlank(section.address) && links.length === 0) return null;
      return (
        <div className="space-y-6">
          <Title lead={lead}>{section.title}</Title>
          <div className={section.image ? 'grid items-center gap-8 lg:grid-cols-2' : 'max-w-3xl'}>
            {section.image ? <PageImg image={section.image} sizes="(min-width: 1024px) 480px, 100vw" className="w-full rounded-surface object-cover" /> : null}
            <div className="min-w-0 space-y-4">
              {!isBlank(section.address) ? <p className="leading-8 break-words whitespace-pre-line">{section.address}</p> : null}
              {links.length ? (
                <ul className="flex flex-wrap gap-3">
                  {links.map(link => (
                    <li key={link.label}>
                      <a href={link.href} rel="noopener noreferrer" className={`inline-flex min-h-11 items-center gap-2 rounded-control border px-4 font-medium ${deep ? 'border-current/40 hover:bg-background/10' : 'border-border bg-card hover:border-brand'}`}>
                        <MapPin className="size-4" aria-hidden />{link.label}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        </div>
      );
    }
    case 'products': {
      if (section.products.length === 0) return null;
      return (
        <div className="space-y-6">
          <Title lead={lead}>{section.title}</Title>
          {/* a product card is always on white, as the photos are */}
          <div data-tone="light" className={deep ? 'rounded-surface bg-background p-4 text-foreground lg:p-6' : ''}><ProductGrid products={section.products} badge={section.badge} /></div>
          {section.collection ? (
            <p><Link to={collectionPath(section.collection)} className={`inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline ${deep ? '' : 'text-brand'}`}>{`همهٔ محصولات کالکشن ${section.collection}`}</Link></p>
          ) : null}
        </div>
      );
    }
    case 'button':
      return !isBlank(section.label) && section.href ? <div className="text-center"><PageButton label={section.label} href={section.href} deep={deep} /></div> : null;
    case 'form':
      // v12 phase 10f: a form of «فرم‌های سایت»; its own title is the section's heading
      return <SiteFormBlock form={section.form} heading={lead ? 'h1' : 'h2'} compact={section.layout === 'compact'} deep={deep} />;
    case 'faq':
      return (
        <div className="max-w-3xl space-y-6">
          <Title lead={lead}>{section.title}</Title>
          <FaqList items={section.items} deep={deep} />
        </div>
      );
    // site design piece 12
    case 'tiles':
      return section.tiles.length ? <TilesPart section={section} lead={lead} deep={deep} /> : null;
    case 'steps':
      return section.steps.length ? <StepsPart section={section} lead={lead} deep={deep} /> : null;
    // site design piece 13
    case 'shopPhoto':
      return section.spots.length ? <ShopPhotoPart section={section} lead={lead} deep={deep} /> : null;
    // site design piece 17
    case 'video':
      // a new video is a new player: a browser does not read a changed <source> of a player it already has (one page to another)
      return <VideoPart key={section.video.sha256} section={section} lead={lead} />;
    // site design piece 18
    case 'reviews':
      return section.reviews.length ? <ReviewsPart section={section} lead={lead} deep={deep} /> : null;
    case 'shippingMethods':
      if (!shipping) return null;
      return (
        <div className="max-w-3xl space-y-4">
          <Title lead={lead}>{isBlank(section.title) ? 'روش‌های ارسال' : section.title}</Title>
          <ShippingMethodsList shipping={shipping} listClassName={deep ? 'text-foreground' : ''} />
        </div>
      );
  }
}

const writesTitle = (section: SitePageSection): boolean => (
  section.kind === 'shippingMethods' || section.kind === 'form' || ('title' in section && !isBlank(section.title))
);

/** The sections that have something to show (a row whose products are all gone has not): those `PageSections` draws */
export const drawnSections = (sections: readonly SitePageSection[], shipping: ShippingView | null): SitePageSection[] => (
  sections.filter(section => body(section, false, shipping) !== null)
);

/**
 * The sections of a page, top to bottom. The page has one `<h1>`: the title of its first drawn section when that section
 * has one, else `header` (the page's own title), which is then drawn above the sections.
 */
export function PageSections({ sections, shipping, header, keepHeader = false, anchors }: {
  sections: readonly SitePageSection[]; shipping: ShippingView | null; header: ReactNode;
  /** v12 phase 10d: the header is always drawn and no section takes the page's `<h1>` (a news item's title is its own) */
  keepHeader?: boolean;
  /** site design piece 11: the anchor a section is linked to by (a campaign page's «گروه‌های این صفحه») */
  anchors?: ReadonlyMap<SitePageSection, { id: string }>;
}) {
  const drawn = drawnSections(sections, shipping);
  const titled = !keepHeader && drawn.length > 0 && writesTitle(drawn[0]);
  return (
    <>
      {titled ? null : header}
      {drawn.map((section, i) => (
        <section key={i} id={anchors?.get(section)?.id} data-page-section={section.kind} data-tone={isDeep(section.background) ? 'deep' : 'light'}
          className={`${GROUNDS[section.background]} py-10 lg:py-14${anchors?.has(section) ? ' scroll-mt-28' : ''}`}>
          <div className="mx-auto max-w-5xl px-4 lg:px-8">{body(section, titled && i === 0, shipping)}</div>
        </section>
      ))}
    </>
  );
}
