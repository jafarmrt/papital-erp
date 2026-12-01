import { useId } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import type { MenuLinkOptions } from '../../../lib/storefront/storefrontMenuContracts';
import {
  BUTTON_LABEL_MAX, CARD_TEXT_MAX, CARD_TITLE_MAX, IMAGE_ALT_MAX, SECTION_TITLE_MAX, STEPS_MAX, STEP_IMAGE_HINT, TILES_MAX, TILE_IMAGE_HINT, TILE_TEXT_MAX,
  emptyStep, emptyTile, type Step, type Tile, type TileSection,
} from '../../../lib/storefront/storefrontPageRules';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { LibraryImageField } from './LibraryImageField';
import { SiteLinkField } from '../home/SiteLinkField';
import type { AssetTitles } from './SectionFields';

/**
 * Site design piece 12 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.8): the fields of «کاشی‌های عکس‌دار» and «گام‌ها».
 * Each card has a photo of the library, its words and (a tile) a link chosen as in the menus; the cards keep the owner's
 * order. The section may end with one button.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'mt-1 text-xs leading-6 text-slate-500';
const small = 'inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 disabled:opacity-40';
const iconButton = 'rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30';

function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function TileFields({ section, name, assets, options, onChange }: {
  section: TileSection; name: string; assets: AssetTitles; options: MenuLinkOptions | undefined; onChange: (next: TileSection) => void;
}) {
  const id = useId();
  const tiles = section.kind === 'tiles';
  const cards: ReadonlyArray<Tile | Step> = tiles ? section.tiles : section.steps;
  const noun = tiles ? 'کاشی' : 'گام';
  const setCards = (next: Array<Tile | Step>) => onChange(tiles ? { ...section, tiles: next as Tile[] } : { ...section, steps: next as Step[] });
  const patch = (index: number, change: Partial<Tile>) => setCards(cards.map((card, i) => (i === index ? { ...card, ...change } : card)));
  const input = (key: string, title: string, value: string, max: number, set: (value: string) => void, extra: { ltr?: boolean; placeholder?: string } = {}) => (
    <div>
      <label htmlFor={`${id}-${key}`} className={label}>{title}</label>
      <input id={`${id}-${key}`} dir={extra.ltr ? 'ltr' : undefined} maxLength={max} placeholder={extra.placeholder} className={field} value={value} onChange={e => set(e.target.value)} />
    </div>
  );
  return (
    <div className="space-y-3">
      {input('title', 'عنوان بخش (اختیاری)', section.title, SECTION_TITLE_MAX, title => onChange({ ...section, title }))}
      {tiles ? <p className={hint}>هر کاشی می‌تواند پیوندی مانند فهرست‌های سایت داشته باشد. برای میان‌بر قیمت، «نشانی درون سایت» را برگزینید و نشانی فهرست محصولات با سقف قیمت به تومان را بنویسید، مانند /products?max=1000000.</p> : null}
      <ol className="space-y-3">
        {cards.map((card, index) => {
          const what = `${noun} ${formatPersianNumber(index + 1)}`;
          return (
            <li key={index} aria-label={what} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-black text-slate-700">{what}</p>
                <div className="flex items-center">
                  <button type="button" className={iconButton} disabled={index === 0} aria-label={`${what} بالاتر`} onClick={() => setCards(moved(cards, index, index - 1))}><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" className={iconButton} disabled={index === cards.length - 1} aria-label={`${what} پایین‌تر`} onClick={() => setCards(moved(cards, index, index + 1))}><ArrowDown className="h-4 w-4" /></button>
                  <button type="button" className={`${iconButton} text-rose-600`} aria-label={`حذف ${what}`} onClick={() => setCards(cards.filter((_, i) => i !== index))}><X className="h-4 w-4" /></button>
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <LibraryImageField label={tiles ? `عکس ${what}` : `عکس ${what} (اختیاری)`} where={name} value={card.imageAssetId} title={assets.titleOf(card.imageAssetId)}
                    unusable={assets.unusable(card.imageAssetId)}
                    onChange={(assetId, picked) => { if (assetId !== null) assets.remember(assetId, picked); patch(index, { imageAssetId: assetId }); }} />
                  <p className={hint}>{tiles
                    ? `عکس ${TILE_IMAGE_HINT}. نام و متن زیر عکس نوشته می‌شود، نه روی آن.`
                    : `عکس ${STEP_IMAGE_HINT}. عکسی که در کارگاه چیده شده را «سازنده» ننامید؛ نوشته‌ها کار و گام را می‌گویند.`}</p>
                </div>
                {input(`alt-${index}`, 'متن جایگزین عکس', card.imageAlt, IMAGE_ALT_MAX, imageAlt => patch(index, { imageAlt }))}
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {input(`name-${index}`, tiles ? 'نام کاشی' : 'عنوان گام', card.title, CARD_TITLE_MAX, title => patch(index, { title }))}
                {input(`text-${index}`, tiles ? 'متن کوتاه (اختیاری)' : 'متن گام (اختیاری)', card.text, tiles ? TILE_TEXT_MAX : CARD_TEXT_MAX, text => patch(index, { text }))}
              </div>
              {tiles ? (
                <div>
                  <SiteLinkField title={what} value={(card as Tile).link} options={options} onChange={link => patch(index, { link })} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      <button type="button" className={small} disabled={cards.length >= (tiles ? TILES_MAX : STEPS_MAX)} onClick={() => setCards([...cards, tiles ? emptyTile() : emptyStep()])}>
        <Plus className="h-4 w-4" />{`${noun} تازه`}
      </button>
      <div className="grid gap-3 md:grid-cols-2">
        {input('button-label', 'نوشتهٔ دکمهٔ پایین بخش (اختیاری)', section.buttonLabel, BUTTON_LABEL_MAX, buttonLabel => onChange({ ...section, buttonLabel }))}
        {input('button-href', 'پیوند دکمه', section.buttonHref, 300, buttonHref => onChange({ ...section, buttonHref }), { ltr: true, placeholder: '/products یا https://' })}
      </div>
    </div>
  );
}
