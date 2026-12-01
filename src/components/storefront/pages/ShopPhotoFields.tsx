import { useEffect, useId, useState, type MouseEvent } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { API_URL } from '../../../api';
import type { MenuLinkOptions } from '../../../lib/storefront/storefrontMenuContracts';
import {
  BUTTON_LABEL_MAX, IMAGE_ALT_MAX, SECTION_TEXT_MAX, SECTION_TITLE_MAX, SHOP_PHOTO_IMAGE_HINT, SHOP_PHOTO_MIDDLE, SHOP_PHOTO_SPOTS_MAX,
  type ShopPhotoSection, type ShopPhotoSpot,
} from '../../../lib/storefront/storefrontPageRules';
import { toLatinDigits } from '../../../lib/numericInput';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { LibraryImageField } from './LibraryImageField';
import type { AssetTitles } from './SectionFields';

/**
 * Site design piece 13 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.9): the fields of «خرید از روی عکس». The owner
 * picks a photo of the library and adds a spot for each product (the same list of products on the site as a row of
 * products); a new spot sits across the middle of the photo, and a click on the photo moves the spot chosen below to that
 * place. Each spot's place is also two number fields («از چپ ٪», «از بالا ٪»), so it can be set with the keyboard.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'mt-1 text-xs leading-6 text-slate-500';
const iconButton = 'rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30';
const lightUrl = (id: number) => `${API_URL}/media/assets/${id}/file?variant=light`;

const percent = (value: number) => Math.min(100, Math.max(0, Math.round(value)));

/**
 * A spot's place in one direction, typed: Persian digits are read as digits, and a field left empty or with anything but
 * a whole number keeps the spot where it is (nothing becomes 0 by itself, AGENTS.md §6.2); what is shown follows the spot
 */
function PercentField({ id, title, value, onChange }: { id: string; title: string; value: number; onChange: (value: number) => void }) {
  const [typed, setTyped] = useState(String(value));
  useEffect(() => setTyped(String(value)), [value]);
  return (
    <div>
      <label htmlFor={id} className={label}>{title}</label>
      <input id={id} inputMode="numeric" dir="ltr" maxLength={3} className={field} value={typed} onBlur={() => setTyped(String(value))}
        // the up and down keys nudge the spot by one percent, as a number field would
        onKeyDown={(e) => {
          if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.altKey || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          const next = percent(value + (e.key === 'ArrowUp' ? 1 : -1));
          setTyped(String(next));
          if (next !== value) onChange(next);
        }}
        onChange={(e) => {
          setTyped(e.target.value);
          const digits = toLatinDigits(e.target.value.trim());
          if (/^\d{1,3}$/.test(digits)) onChange(percent(Number(digits)));
        }} />
    </div>
  );
}

/** Where a new spot first sits: the first place across the middle of the photo with no spot near it (one of five is always free) */
const NEW_SPOT_XS = [20, 35, 50, 65, 80];
const near = (spot: ShopPhotoSpot, x: number) => Math.abs(spot.x - x) < 8 && Math.abs(spot.y - SHOP_PHOTO_MIDDLE) < 8;
const newSpotX = (spots: readonly ShopPhotoSpot[]) => NEW_SPOT_XS.find(x => !spots.some(spot => near(spot, x))) ?? SHOP_PHOTO_MIDDLE;
/** a spot's centre as the site draws it: half a spot inside the photo (the site's spot is larger, so this is near enough) */
const inside = (value: number) => `clamp(0.875rem, ${value}%, calc(100% - 0.875rem))`;

function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function ShopPhotoFields({ section, name, assets, options, onChange }: {
  section: ShopPhotoSection; name: string; assets: AssetTitles; options: MenuLinkOptions | undefined; onChange: (next: ShopPhotoSection) => void;
}) {
  const id = useId();
  // the spot a click on the photo moves, by its product (an index would point at another spot once one above it is removed)
  const [activeItem, setActiveItem] = useState<number | null>(null);
  const products = Array.isArray(options?.products) ? options.products : [];
  const nameOf = (itemId: number) => products.find(p => p.itemId === itemId)?.name ?? 'محصولی که اکنون روی سایت نیست';
  const spots = section.spots;
  const found = spots.findIndex(spot => spot.itemId === activeItem);
  const chosen = Math.max(0, found);
  const setSpots = (next: ShopPhotoSpot[]) => {
    // the spot chosen by default (the first) is pinned by its product before the list changes, so a move keeps it chosen
    if (found < 0 && spots[chosen]) setActiveItem(spots[chosen].itemId);
    onChange({ ...section, spots: next });
  };
  const patch = (index: number, change: Partial<ShopPhotoSpot>) => setSpots(spots.map((spot, i) => (i === index ? { ...spot, ...change } : spot)));
  const input = (key: string, title: string, value: string, max: number, set: (value: string) => void, extra: { ltr?: boolean; placeholder?: string } = {}) => (
    <div>
      <label htmlFor={`${id}-${key}`} className={label}>{title}</label>
      <input id={`${id}-${key}`} dir={extra.ltr ? 'ltr' : undefined} maxLength={max} placeholder={extra.placeholder} className={field} value={value} onChange={e => set(e.target.value)} />
    </div>
  );
  const place = (event: MouseEvent<HTMLButtonElement>) => {
    // a click from the keyboard (Enter or Space on the photo) has no place on it: the number fields are for the keyboard
    if (event.detail === 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (spots.length === 0 || box.width === 0 || box.height === 0) return;
    patch(chosen, { x: percent(((event.clientX - box.left) / box.width) * 100), y: percent(((event.clientY - box.top) / box.height) * 100) });
  };
  const spotName = (index: number) => `نقطهٔ ${formatPersianNumber(index + 1)}`;
  return (
    <div className="space-y-3">
      {input('title', 'عنوان بخش (اختیاری)', section.title, SECTION_TITLE_MAX, title => onChange({ ...section, title }))}
      {input('text', 'متن کوتاه (اختیاری)', section.text, SECTION_TEXT_MAX, text => onChange({ ...section, text }))}
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <LibraryImageField label="عکس" where={name} value={section.imageAssetId} title={assets.titleOf(section.imageAssetId)} unusable={assets.unusable(section.imageAssetId)}
            onChange={(assetId, picked) => { if (assetId !== null) assets.remember(assetId, picked); onChange({ ...section, imageAssetId: assetId }); }} />
          <p className={hint}>{`عکس ${SHOP_PHOTO_IMAGE_HINT}. سایت آن را بی‌برش نشان می‌دهد تا نقطه‌ها سر جایشان بمانند.`}</p>
        </div>
        <div className="space-y-3">
          {input('alt', 'متن جایگزین عکس', section.imageAlt, IMAGE_ALT_MAX, imageAlt => onChange({ ...section, imageAlt }))}
          <div>
            <label htmlFor={`${id}-side`} className={label}>جای عکس در کامپیوتر</label>
            <select id={`${id}-side`} className={field} value={section.imageSide} onChange={e => onChange({ ...section, imageSide: e.target.value === 'left' ? 'left' : 'right' })}>
              <option value="right">سمت راست، فهرست محصولات سمت چپ</option>
              <option value="left">سمت چپ، فهرست محصولات سمت راست</option>
            </select>
          </div>
        </div>
      </div>
      {section.imageAssetId !== null ? (
        <div className="space-y-1">
          {/* for the mouse alone (Enter on it has no place to give), so hidden from the keyboard and a screen reader: the number fields are their way */}
          <button type="button" onClick={place} disabled={spots.length === 0} dir="ltr" tabIndex={-1} aria-hidden
            aria-label={spots.length ? `${spotName(chosen)} را به جای کلیک روی عکس ببرید` : 'نخست یک نقطه با محصول بیفزایید'}
            className="relative block w-full max-w-md cursor-crosshair overflow-hidden rounded-xl border border-slate-200 bg-slate-100 disabled:cursor-default">
            <img src={lightUrl(section.imageAssetId)} alt="" className="block h-auto w-full" />
            {spots.map((spot, index) => (
              <span key={index} aria-hidden style={{ left: inside(spot.x), top: inside(spot.y) }}
                className={`absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-xs font-black ${index === chosen ? 'border-white bg-sky-700 text-white' : 'border-sky-700 bg-white text-sky-800'}`}>
                {formatPersianNumber(index + 1)}
              </span>
            ))}
          </button>
          <p className={hint}>نقطه‌ای را که در فهرست زیر برگزیده‌اید با کلیک روی عکس جابه‌جا کنید، یا عددهای آن را بنویسید.</p>
        </div>
      ) : null}
      <ol className="space-y-2">
        {spots.map((spot, index) => (
          <li key={index} aria-label={spotName(index)} className={`space-y-2 rounded-xl border bg-white p-3 ${index === chosen ? 'border-sky-700' : 'border-slate-200'}`}>
            <div className="flex items-center justify-between gap-2">
              <label className="flex min-w-0 items-center gap-2 text-sm text-slate-700">
                <input type="radio" name={`${id}-active`} checked={index === chosen} onChange={() => setActiveItem(spot.itemId)} aria-label={`${spotName(index)}: جابه‌جایی با کلیک روی عکس`} />
                <span className="text-xs font-black">{spotName(index)}</span>
                <span className="truncate">{nameOf(spot.itemId)}</span>
              </label>
              <div className="flex items-center">
                <button type="button" className={iconButton} disabled={index === 0} aria-label={`${spotName(index)} بالاتر`} onClick={() => setSpots(moved(spots, index, index - 1))}><ArrowUp className="h-4 w-4" /></button>
                <button type="button" className={iconButton} disabled={index === spots.length - 1} aria-label={`${spotName(index)} پایین‌تر`} onClick={() => setSpots(moved(spots, index, index + 1))}><ArrowDown className="h-4 w-4" /></button>
                <button type="button" className={`${iconButton} text-rose-600`} aria-label={`حذف ${spotName(index)}`} onClick={() => setSpots(spots.filter((_, i) => i !== index))}><X className="h-4 w-4" /></button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {(['x', 'y'] as const).map(axis => (
                <PercentField key={axis} id={`${id}-${axis}-${index}`} title={axis === 'x' ? 'از چپ ٪' : 'از بالا ٪'} value={spot[axis]} onChange={value => patch(index, { [axis]: value })} />
              ))}
            </div>
          </li>
        ))}
      </ol>
      <div>
        <label htmlFor={`${id}-add`} className={label}>{`افزودن نقطه با محصول (تا ${formatPersianNumber(SHOP_PHOTO_SPOTS_MAX)} نقطه)`}</label>
        <select id={`${id}-add`} className={field} value="" disabled={spots.length >= SHOP_PHOTO_SPOTS_MAX}
          onChange={(e) => {
            const itemId = Number(e.target.value);
            if (!itemId || spots.some(spot => spot.itemId === itemId)) return;
            setSpots([...spots, { itemId, x: newSpotX(spots), y: SHOP_PHOTO_MIDDLE }]);
            setActiveItem(itemId);
          }}>
          <option value="">یک محصول روی سایت را برگزینید</option>
          {products.filter(p => !spots.some(spot => spot.itemId === p.itemId)).map(p => <option key={p.itemId} value={p.itemId}>{p.name}</option>)}
        </select>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {input('button-label', 'نوشتهٔ دکمهٔ پایین بخش (اختیاری)', section.buttonLabel, BUTTON_LABEL_MAX, buttonLabel => onChange({ ...section, buttonLabel }))}
        {input('button-href', 'پیوند دکمه', section.buttonHref, 300, buttonHref => onChange({ ...section, buttonHref }), { ltr: true, placeholder: '/products یا https://' })}
      </div>
    </div>
  );
}
