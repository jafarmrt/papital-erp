import { useId, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import type { MenuLinkOptions } from '../../../lib/storefront/storefrontMenuContracts';
import {
  BUTTON_LABEL_MAX, HOME_KICKER_MAX, IMAGE_ALT_MAX, SLIDER_SHORTCUTS_MAX, SLIDER_SHORTCUT_LABEL_MAX, SLIDES_MAX, SLIDE_TEXT_MAX, SLIDE_TITLE_MAX, emptyShortcut, emptySlide,
  type BannerSection, type Slide, type SliderLayout, type SliderSection, type SliderShortcut,
} from '../../../lib/storefront/storefrontPageRules';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { LibraryImageField } from '../pages/LibraryImageField';
import type { AssetTitles } from '../pages/SectionFields';
import { SiteLinkField } from './SiteLinkField';

/**
 * v12 phase 10e: the fields of the home page's «اسلایدر» (one to five slides, each an image with another crop for a
 * phone, a title, a text, a button and the days it is shown) and of its «بنر» (an image with a link).
 * Site design piece 9: the slider's layout (the words over a wide image, or the image on one half and the words on the
 * other), a short line above each slide's title, and up to six shortcuts under the slider, each linked as in the menus.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'mt-1 text-xs leading-6 text-slate-500';
const small = 'inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 disabled:opacity-40';
const iconButton = 'rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30';

function ImagePair({ where, what, value, mobile, assets, split = false, onChange }: {
  where: string; what: string; value: number | null; mobile: number | null; assets: AssetTitles; /** the slider's half-and-half layout */ split?: boolean;
  onChange: (patch: { imageAssetId?: number | null; mobileImageAssetId?: number | null }) => void;
}) {
  const pick = (title: string, current: number | null, key: 'imageAssetId' | 'mobileImageAssetId') => (
    <LibraryImageField label={title} where={where} value={current} title={assets.titleOf(current)} unusable={assets.unusable(current)}
      onChange={(assetId, picked) => { if (assetId !== null) assets.remember(assetId, picked); onChange({ [key]: assetId }); }} />
  );
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div>
        {pick(`عکس ${what}`, value, 'imageAssetId')}
        <p className={hint}>{split
          ? 'عکس ایستاده یا مربع، دست‌کم ۱۲۰۰ در ۱۵۰۰؛ عکس گوشی اختیاری است. نوشته کنار عکس می‌آید، نه روی آن.'
          : 'عکس افقی و پهن (مانند ۱۶۰۰ در ۶۰۰). نوشته‌ای که باید خوانده شود را در تیتر و متن بنویسید، نه روی عکس.'}</p>
      </div>
      <div>
        {pick(`عکس ${what} برای گوشی (اختیاری)`, mobile, 'mobileImageAssetId')}
        <p className={hint}>{split
          ? 'برش دیگری از همان عکس برای گوشی (مانند ۸۰۰ در ۱۰۰۰). اگر خالی بماند، همان عکس در قاب ۴ در ۵ گوشی دیده می‌شود.'
          : 'برش دیگری از همان عکس برای صفحهٔ ایستادهٔ گوشی (مانند ۸۰۰ در ۱۰۰۰). اگر خالی بماند، میانهٔ همان عکس پهن در قاب ایستادهٔ گوشی دیده می‌شود.'}</p>
      </div>
    </div>
  );
}

function SlideFields({ slide, name, what, assets, options, split, onChange }: {
  slide: Slide; name: string; what: string; assets: AssetTitles; options: MenuLinkOptions | undefined; split: boolean; onChange: (patch: Partial<Slide>) => void;
}) {
  const id = useId();
  const text = (key: 'imageAlt' | 'kicker' | 'title' | 'text' | 'buttonLabel', title: string, max: number) => (
    <div>
      <label htmlFor={`${id}-${key}`} className={label}>{title}</label>
      <input id={`${id}-${key}`} className={field} maxLength={max} value={slide[key] ?? ''} onChange={e => onChange({ [key]: e.target.value })} />
    </div>
  );
  return (
    <div className="space-y-3">
      <ImagePair where={name} what={what} value={slide.imageAssetId} mobile={slide.mobileImageAssetId} assets={assets} split={split} onChange={onChange} />
      <div className="grid gap-3 md:grid-cols-2">
        {text('imageAlt', 'متن جایگزین عکس', IMAGE_ALT_MAX)}
        {text('kicker', 'خط کوچک بالای تیتر (اختیاری)', HOME_KICKER_MAX)}
      </div>
      {text('title', 'تیتر (اختیاری)', SLIDE_TITLE_MAX)}
      {text('text', 'متن کوتاه (اختیاری)', SLIDE_TEXT_MAX)}
      {text('buttonLabel', 'نوشتهٔ دکمه (اختیاری)', BUTTON_LABEL_MAX)}
      <SiteLinkField title="دکمه" value={slide.link} options={options} onChange={link => onChange({ link })} />
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <label htmlFor={`${id}-from`} className={label}>نمایش از روز (اختیاری)</label>
          <JalaliDateInput id={`${id}-from`} className={field} value={slide.startsOn} onChange={startsOn => onChange({ startsOn })} />
        </div>
        <div>
          <label htmlFor={`${id}-to`} className={label}>تا پایان روز (اختیاری)</label>
          <JalaliDateInput id={`${id}-to`} className={field} value={slide.endsOn} onChange={endsOn => onChange({ endsOn })} />
        </div>
      </div>
      <p className={hint}>اگر روزها خالی بمانند اسلاید همیشه نشان داده می‌شود. بیرون از این روزها اسلاید خودش از سایت کنار می‌رود.</p>
    </div>
  );
}

const LAYOUT_TITLES: ReadonlyArray<[SliderLayout, string]> = [['overlay', 'متن روی عکس'], ['split', 'عکس یک طرف، متن طرف دیگر']];

const moved = <T,>(list: readonly T[], from: number, to: number): T[] => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

/** «میان‌برهای زیر اسلایدر»: up to six short links in one row under the slider */
function ShortcutFields({ shortcuts, name, options, onChange }: {
  shortcuts: readonly SliderShortcut[]; name: string; options: MenuLinkOptions | undefined; onChange: (next: SliderShortcut[]) => void;
}) {
  const id = useId();
  const [keys, setKeys] = useState<string[]>(() => shortcuts.map(newSlideKey));
  const rowKeys = keys.length === shortcuts.length ? keys : shortcuts.map((_, index) => keys[index] ?? newSlideKey());
  const change = (next: SliderShortcut[], nextKeys: string[]) => {
    setKeys(nextKeys);
    onChange(next);
  };
  return (
    <fieldset className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
      <legend className="px-1 text-xs font-black text-slate-700">میان‌برهای زیر اسلایدر</legend>
      <p className={hint}>{`تا ${formatPersianNumber(SLIDER_SHORTCUTS_MAX)} پیوند کوتاه در یک ردیف زیر اسلایدر (مانند «گردنبند»، «هدیه تا یک میلیون»). اختیاری است.`}</p>
      {shortcuts.length ? (
        <ol className="space-y-2">
          {shortcuts.map((shortcut, index) => {
            const what = `میان‌بر ${formatPersianNumber(index + 1)}`;
            const patch = (next: Partial<SliderShortcut>) => onChange(shortcuts.map((s, i) => (i === index ? { ...s, ...next } : s)));
            return (
              <li key={rowKeys[index]} aria-label={`${name}، ${what}`} className="space-y-2 rounded-lg border border-slate-200 p-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-black text-slate-700">{what}</p>
                  <div className="flex items-center">
                    <button type="button" className={iconButton} disabled={index === 0} aria-label={`${name}، ${what} بالاتر`} onClick={() => change(moved(shortcuts, index, index - 1), moved(rowKeys, index, index - 1))}><ArrowUp className="h-4 w-4" /></button>
                    <button type="button" className={iconButton} disabled={index === shortcuts.length - 1} aria-label={`${name}، ${what} پایین‌تر`} onClick={() => change(moved(shortcuts, index, index + 1), moved(rowKeys, index, index + 1))}><ArrowDown className="h-4 w-4" /></button>
                    <button type="button" className={`${iconButton} text-rose-600`} aria-label={`حذف ${name}، ${what}`} onClick={() => change(shortcuts.filter((_, i) => i !== index), rowKeys.filter((_, i) => i !== index))}><X className="h-4 w-4" /></button>
                  </div>
                </div>
                <div>
                  <label htmlFor={`${id}-${rowKeys[index]}`} className={label}>نوشتهٔ میان‌بر</label>
                  <input id={`${id}-${rowKeys[index]}`} className={field} maxLength={SLIDER_SHORTCUT_LABEL_MAX} value={shortcut.label} onChange={e => patch({ label: e.target.value })} />
                </div>
                <SiteLinkField title="میان‌بر" value={shortcut.link} options={options} onChange={link => patch({ link })} />
              </li>
            );
          })}
        </ol>
      ) : null}
      <button type="button" className={small} disabled={shortcuts.length >= SLIDER_SHORTCUTS_MAX} onClick={() => change([...shortcuts, emptyShortcut()], [...rowKeys, newSlideKey()])}>
        <Plus className="h-4 w-4" />
        میان‌بر تازه
      </button>
    </fieldset>
  );
}

/** a name of its own for every slide on the screen, so a slide keeps its open image list and calendar when it moves (10e review) */
let lastSlideKey = 0;
const newSlideKey = (): string => { lastSlideKey += 1; return `slide-${lastSlideKey}`; };

export function SliderFields({ section, name, assets, options, onChange }: {
  section: SliderSection; name: string; assets: AssetTitles; options: MenuLinkOptions | undefined; onChange: (next: SliderSection) => void;
}) {
  const [keys, setKeys] = useState<string[]>(() => section.slides.map(newSlideKey));
  // more or fewer slides than keys (the slides were changed from outside this part): each slide without a key gets a new one
  const slideKeys = keys.length === section.slides.length ? keys : section.slides.map((_, index) => keys[index] ?? newSlideKey());
  const change = (slides: Slide[], nextKeys: string[]) => {
    setKeys(nextKeys);
    onChange({ ...section, slides });
  };
  const layoutId = useId();
  // a slider saved before piece 9 has no layout: it is the words over the image
  const layout = section.layout ?? 'overlay';
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={layoutId} className={label}>چیدمان اسلایدر</label>
        <select id={layoutId} className={field} value={layout} onChange={e => onChange({ ...section, layout: e.target.value as SliderLayout })}>
          {LAYOUT_TITLES.map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        </select>
        <p className={hint}>«عکس یک طرف، متن طرف دیگر» برای عکس‌های ایستاده و از نزدیک بهتر است: چیزی از عکس زیر نوشته نمی‌رود. در گوشی عکس بالا و متن زیر آن می‌آید.</p>
      </div>
      <p className={hint}>{`تا ${formatPersianNumber(SLIDES_MAX)} اسلاید، به همین ترتیب. اگر بیش از یک اسلاید باشد، هر ۶ ثانیه خودش جلو می‌رود و بازدیدکننده با پیکان‌ها یا کشیدن هم جابه‌جا می‌شود.${layout === 'split' ? '' : ' تیتر و متن بلند روی سایت پس از دو تا سه خط با سه‌نقطه کوتاه می‌شود.'}`}</p>
      <ol className="space-y-3">
        {section.slides.map((slide, index) => {
          const what = `اسلاید ${formatPersianNumber(index + 1)}`;
          return (
            <li key={slideKeys[index]} aria-label={`${name}، ${what}`} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-black text-slate-700">{what}</p>
                <div className="flex items-center">
                  <button type="button" className={iconButton} disabled={index === 0} aria-label={`${name}، ${what} بالاتر`} onClick={() => change(moved(section.slides, index, index - 1), moved(slideKeys, index, index - 1))}><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" className={iconButton} disabled={index === section.slides.length - 1} aria-label={`${name}، ${what} پایین‌تر`} onClick={() => change(moved(section.slides, index, index + 1), moved(slideKeys, index, index + 1))}><ArrowDown className="h-4 w-4" /></button>
                  <button type="button" className={`${iconButton} text-rose-600`} aria-label={`حذف ${name}، ${what}`} onClick={() => change(section.slides.filter((_, i) => i !== index), slideKeys.filter((_, i) => i !== index))}><X className="h-4 w-4" /></button>
                </div>
              </div>
              <SlideFields slide={slide} name={`${name}، ${what}`} what={what} assets={assets} options={options} split={layout === 'split'}
                onChange={patch => onChange({ ...section, slides: section.slides.map((s, i) => (i === index ? { ...s, ...patch } : s)) })} />
            </li>
          );
        })}
      </ol>
      <button type="button" className={small} disabled={section.slides.length >= SLIDES_MAX} onClick={() => change([...section.slides, emptySlide()], [...slideKeys, newSlideKey()])}>
        <Plus className="h-4 w-4" />
        اسلاید تازه
      </button>
      <ShortcutFields shortcuts={section.shortcuts ?? []} name={name} options={options} onChange={shortcuts => onChange({ ...section, shortcuts })} />
    </div>
  );
}

export function BannerFields({ section, name, assets, options, onChange }: {
  section: BannerSection; name: string; assets: AssetTitles; options: MenuLinkOptions | undefined; onChange: (next: BannerSection) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-3">
      <ImagePair where={name} what="بنر" value={section.imageAssetId} mobile={section.mobileImageAssetId} assets={assets} onChange={patch => onChange({ ...section, ...patch })} />
      <div>
        <label htmlFor={`${id}-alt`} className={label}>متن جایگزین عکس</label>
        <input id={`${id}-alt`} className={field} maxLength={IMAGE_ALT_MAX} value={section.imageAlt} onChange={e => onChange({ ...section, imageAlt: e.target.value })} />
        <p className={hint}>آنچه در عکس بنر دیده و خوانده می‌شود، برای کسی که عکس را نمی‌بیند و برای موتور جست‌وجو.</p>
      </div>
      <SiteLinkField title="بنر" value={section.link} options={options} onChange={link => onChange({ ...section, link })} />
    </div>
  );
}
