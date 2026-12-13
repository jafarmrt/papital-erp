import { faNumber } from '../lib/format';
import { isBlank, type SitePageSection } from '../lib/pages';
import { ImageTile } from './ImageTile';
import { PageButton, PageImg, Title } from './PagePieces';

/**
 * Site design piece 12 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.8): the two parts of a page made of cards.
 * «کاشی‌های عکس‌دار»: two columns on a phone; from `lg` four columns up to four tiles and three for five or six.
 * «گام‌ها»: numbered cards (the number in Persian digits, the display face, the brand's blue), a lying photo above a
 * card when it has one. The cards are white on any ground, so their words read the same on a lapis one.
 */
type Part<K extends SitePageSection['kind']> = Extract<SitePageSection, { kind: K }>;

export function TilesPart({ section, lead, deep }: { section: Part<'tiles'>; lead: boolean; deep: boolean }) {
  const columns = section.tiles.length > 4 ? 'lg:grid-cols-3' : 'lg:grid-cols-4';
  return (
    <div className="space-y-6">
      <Title lead={lead}>{section.title}</Title>
      <ul className={`grid grid-cols-2 gap-3 lg:gap-5 ${columns}`}>
        {section.tiles.map((tile, i) => (
          <li key={i} className="min-w-0">
            <ImageTile href={tile.href} title={tile.title} text={isBlank(tile.text) ? '' : tile.text}
              picture={<PageImg image={tile.image} sizes={section.tiles.length > 4 ? '(min-width: 1024px) 320px, 48vw' : '(min-width: 1024px) 240px, 48vw'} />} />
          </li>
        ))}
      </ul>
      <PageButton label={section.buttonLabel} href={section.buttonHref} deep={deep} />
    </div>
  );
}

const STEP_COLUMNS: Readonly<Record<number, string>> = { 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' };

export function StepsPart({ section, lead, deep }: { section: Part<'steps'>; lead: boolean; deep: boolean }) {
  return (
    <div className="space-y-6">
      <Title lead={lead}>{section.title}</Title>
      <ol className={`grid gap-4 lg:gap-5 ${STEP_COLUMNS[section.steps.length] ?? ''}`}>
        {section.steps.map((step, i) => (
          <li key={i} data-tone="light" className="flex min-w-0 flex-col overflow-hidden rounded-surface border border-border bg-card text-foreground">
            {step.image ? <PageImg image={step.image} sizes="(min-width: 1024px) 320px, (min-width: 640px) 48vw, 100vw" className="aspect-[4/3] w-full object-cover" /> : null}
            <div className="space-y-2 p-4 lg:p-5">
              {/* the list says the order to a screen reader; the number is for the eye */}
              <span className="block font-heading text-3xl leading-none font-extrabold text-brand" aria-hidden>{faNumber(i + 1)}</span>
              <h3 className="font-bold break-words lg:text-lg">{step.title}</h3>
              {!isBlank(step.text) ? <p className="leading-8 break-words text-muted-foreground">{step.text}</p> : null}
            </div>
          </li>
        ))}
      </ol>
      <PageButton label={section.buttonLabel} href={section.buttonHref} deep={deep} />
    </div>
  );
}
