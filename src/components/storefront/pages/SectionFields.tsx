import { Suspense, lazy, useId } from 'react';
import { Plus } from 'lucide-react';
import type { MenuLinkOptions } from '../../../lib/storefront/storefrontMenuContracts';
import type { PageVideoInfo } from '../../../lib/storefront/storefrontPageContracts';
import {
  BUTTON_LABEL_MAX, CARD_TEXT_MAX, CARD_TITLE_MAX, GALLERY_LAYOUTS, GALLERY_LAYOUT_TITLES, GALLERY_MAX, GALLERY_STRIP_MAX, ICON_CARDS_MAX, IMAGE_ALT_MAX, MAP_ADDRESS_MAX, PAGE_ICONS, PAGE_ICON_TITLES, PEOPLE_MAX,
  PERSON_CONTACT_MAX, PERSON_NAME_MAX, PERSON_ROLE_MAX, SECTION_TEXT_MAX, SECTION_TITLE_MAX, isHomeSectionKind, type HomeSection, type PageIcon, type PageSection,
} from '../../../lib/storefront/storefrontPageRules';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { LibraryImageField } from './LibraryImageField';
import { HomeSectionFields } from '../home/HomeSectionFields';
import { FormSectionField } from './FormSectionField';
import { FaqFields } from './FaqFields';
import { TileFields } from './TileFields';
import { ShopPhotoFields } from './ShopPhotoFields';
import { VideoFields } from './VideoFields';
import { ReviewsFields } from './ReviewsFields';
import { RowTools, moved } from './RowTools';
import { ProductRowFields } from './ProductRowFields';

/**
 * v12 phase 10b: the fields of one section of a page, by its kind. Every text is plain text; the section's long text is
 * the Tiptap editor, loaded only when a section with a text is on the screen.
 */
const RichTextEditor = lazy(() => import('./RichTextEditor'));

const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'mt-1 text-xs leading-6 text-slate-500';
const small = 'inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 disabled:opacity-40';

export interface AssetTitles {
  titleOf: (assetId: number | null) => string;
  unusable: (assetId: number | null) => boolean;
  remember: (assetId: number, title: string) => void;
  /** site design piece 17: a video the saved page names, with why it cannot go onto the site ('' when it can) */
  video?: (assetId: number | null) => PageVideoInfo | undefined;
}

export function SectionFields({ section, name, disabled, assets, options, onChange }: {
  section: PageSection;
  /** the section as the builder names it («بخش ۲»), so each text editor and image button has a name of its own */
  name: string;
  disabled: boolean;
  assets: AssetTitles;
  options: MenuLinkOptions | undefined;
  onChange: (next: PageSection) => void;
}) {
  const id = useId();
  const input = (name: string, title: string, value: string, max: number, set: (value: string) => void, extra: { ltr?: boolean; placeholder?: string; note?: string } = {}) => (
    <div>
      <label htmlFor={`${id}-${name}`} className={label}>{title}</label>
      <input id={`${id}-${name}`} dir={extra.ltr ? 'ltr' : undefined} maxLength={max} placeholder={extra.placeholder} className={field} value={value} onChange={e => set(e.target.value)} />
      {extra.note ? <p className={hint}>{extra.note}</p> : null}
    </div>
  );
  const image = (title: string, value: number | null, set: (assetId: number | null) => void) => (
    <LibraryImageField label={title} where={name} value={value} title={assets.titleOf(value)} unusable={assets.unusable(value)}
      onChange={(assetId, pickedTitle) => { if (assetId !== null) assets.remember(assetId, pickedTitle); set(assetId); }} />
  );
  const editor = (title: string, doc: Extract<PageSection, { kind: 'text' }>['doc'], set: (doc: Extract<PageSection, { kind: 'text' }>['doc']) => void) => (
    <div>
      <p className={label}>{title}</p>
      <Suspense fallback={<p className="text-xs text-slate-500">در حال آماده شدن ویرایشگر…</p>}>
        <RichTextEditor label={`${title} ${name}`} value={doc} disabled={disabled} onChange={set} />
      </Suspense>
    </div>
  );
  const button = (buttonLabel: string, buttonHref: string, set: (patch: { buttonLabel?: string; buttonHref?: string }) => void) => (
    <div className="grid gap-3 md:grid-cols-2">
      {input('button-label', 'نوشتهٔ دکمه (اختیاری)', buttonLabel, BUTTON_LABEL_MAX, value => set({ buttonLabel: value }))}
      {input('button-href', 'پیوند دکمه', buttonHref, 300, value => set({ buttonHref: value }), { ltr: true, placeholder: '/products یا https://' })}
    </div>
  );

  switch (section.kind) {
    case 'hero':
      return (
        <div className="space-y-3">
          {input('title', 'عنوان', section.title, SECTION_TITLE_MAX, title => onChange({ ...section, title }))}
          {input('text', 'متن کوتاه (اختیاری)', section.text, SECTION_TEXT_MAX, text => onChange({ ...section, text }))}
          {image('عکس زمینه (اختیاری)', section.imageAssetId, imageAssetId => onChange({ ...section, imageAssetId }))}
          {button(section.buttonLabel, section.buttonHref, patch => onChange({ ...section, ...patch }))}
        </div>
      );
    case 'text':
      return editor('متن', section.doc, doc => onChange({ ...section, doc }));
    case 'textImage':
      return (
        <div className="space-y-3">
          {input('title', 'عنوان (اختیاری)', section.title, SECTION_TITLE_MAX, title => onChange({ ...section, title }))}
          {editor('متن', section.doc, doc => onChange({ ...section, doc }))}
          {image('عکس', section.imageAssetId, imageAssetId => onChange({ ...section, imageAssetId }))}
          <div className="grid gap-3 md:grid-cols-2">
            {input('alt', 'متن جایگزین عکس', section.imageAlt, IMAGE_ALT_MAX, imageAlt => onChange({ ...section, imageAlt }), { note: 'برای کسی که عکس را نمی‌بیند و برای موتور جست‌وجو.' })}
            <div>
              <label htmlFor={`${id}-side`} className={label}>جای عکس</label>
              <select id={`${id}-side`} className={field} value={section.imageSide} onChange={e => onChange({ ...section, imageSide: e.target.value === 'left' ? 'left' : 'right' })}>
                <option value="right">سمت راست</option>
                <option value="left">سمت چپ</option>
              </select>
            </div>
          </div>
          {button(section.buttonLabel, section.buttonHref, patch => onChange({ ...section, ...patch }))}
        </div>
      );
    case 'iconCards':
      return (
        <div className="space-y-3">
          {input('title', 'عنوان بخش (اختیاری)', section.title, SECTION_TITLE_MAX, title => onChange({ ...section, title }))}
          <ul className="space-y-3">
            {section.cards.map((card, index) => (
              <li key={index} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-black text-slate-700">{`کارت ${formatPersianNumber(index + 1)}`}</p>
                  <RowTools index={index} count={section.cards.length} what={`کارت ${formatPersianNumber(index + 1)}`}
                    onMove={to => onChange({ ...section, cards: moved(section.cards, index, to) })} onRemove={() => onChange({ ...section, cards: section.cards.filter((_, i) => i !== index) })} />
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                  <div>
                    <label htmlFor={`${id}-icon-${index}`} className={label}>آیکون</label>
                    <select id={`${id}-icon-${index}`} className={field} value={card.icon}
                      onChange={e => onChange({ ...section, cards: section.cards.map((c, i) => (i === index ? { ...c, icon: e.target.value as PageIcon } : c)) })}>
                      {PAGE_ICONS.map(icon => <option key={icon} value={icon}>{PAGE_ICON_TITLES[icon]}</option>)}
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    {input(`card-title-${index}`, 'عنوان کارت', card.title, CARD_TITLE_MAX, title => onChange({ ...section, cards: section.cards.map((c, i) => (i === index ? { ...c, title } : c)) }))}
                  </div>
                </div>
                {input(`card-text-${index}`, 'متن کارت (اختیاری)', card.text, CARD_TEXT_MAX, text => onChange({ ...section, cards: section.cards.map((c, i) => (i === index ? { ...c, text } : c)) }))}
              </li>
            ))}
          </ul>
          <button type="button" className={small} disabled={section.cards.length >= ICON_CARDS_MAX}
            onClick={() => onChange({ ...section, cards: [...section.cards, { icon: 'star', title: '', text: '' }] })}><Plus className="h-4 w-4" />کارت تازه</button>
        </div>
      );
    case 'gallery': {
      const strip = section.layout === 'strip';
      return (
        <div className="space-y-3">
          {input('title', 'عنوان بخش (اختیاری)', section.title, SECTION_TITLE_MAX, title => onChange({ ...section, title }))}
          {/* site design piece 14: a grid, or one row of square photos with a button beside the title (for Instagram) */}
          <div>
            <label htmlFor={`${id}-layout`} className={label}>شکل گالری</label>
            <select id={`${id}-layout`} className={field} value={strip ? 'strip' : 'grid'} onChange={e => onChange({ ...section, layout: e.target.value === 'strip' ? 'strip' : 'grid' })}>
              {GALLERY_LAYOUTS.map(layout => <option key={layout} value={layout}>{GALLERY_LAYOUT_TITLES[layout]}</option>)}
            </select>
            <p className={hint}>{strip
              ? `یک ردیف تا ${formatPersianNumber(GALLERY_STRIP_MAX)} عکس مربع؛ در گوشی ردیف با انگشت جابه‌جا می‌شود.`
              : 'عکس‌ها مربع، دو ستون در گوشی و سه ستون در کامپیوتر.'}</p>
            {strip && section.images.length > GALLERY_STRIP_MAX ? <p role="alert" className="mt-1 text-xs text-rose-700">{`این شکل حداکثر ${formatPersianNumber(GALLERY_STRIP_MAX)} عکس می‌گیرد؛ عکس‌ها را کم کنید یا «جدول» را برگزینید.`}</p> : null}
          </div>
          <ul className="space-y-3">
            {section.images.map((item, index) => (
              <li key={`${index}-${item.assetId}`} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-black text-slate-700">{`عکس ${formatPersianNumber(index + 1)}: ${assets.titleOf(item.assetId)}`}</p>
                  <RowTools index={index} count={section.images.length} what={`عکس ${formatPersianNumber(index + 1)}`}
                    onMove={to => onChange({ ...section, images: moved(section.images, index, to) })} onRemove={() => onChange({ ...section, images: section.images.filter((_, i) => i !== index) })} />
                </div>
                {assets.unusable(item.assetId) && <p role="alert" className="text-xs text-rose-700">این عکس دیگر در کتابخانهٔ تصاویر نیست یا نسخهٔ سبک ندارد؛ آن را بردارید.</p>}
                {input(`gallery-alt-${index}`, 'متن جایگزین عکس', item.alt, IMAGE_ALT_MAX, alt => onChange({ ...section, images: section.images.map((g, i) => (i === index ? { ...g, alt } : g)) }))}
              </li>
            ))}
          </ul>
          {section.images.length < GALLERY_MAX && image('افزودن عکس به گالری', null, (assetId) => {
            if (assetId !== null && !section.images.some(g => g.assetId === assetId)) onChange({ ...section, images: [...section.images, { assetId, alt: '' }] });
          })}
          <div className="grid gap-3 md:grid-cols-2">
            {input('gallery-button-label', 'نوشتهٔ دکمهٔ کنار عنوان (اختیاری)', section.buttonLabel ?? '', BUTTON_LABEL_MAX, buttonLabel => onChange({ ...section, buttonLabel }))}
            {input('gallery-button-href', 'پیوند دکمه', section.buttonHref ?? '', 300, buttonHref => onChange({ ...section, buttonHref }), { ltr: true, placeholder: 'https://instagram.com/… یا /products' })}
          </div>
        </div>
      );
    }
    case 'people':
      return (
        <div className="space-y-3">
          {input('title', 'عنوان بخش (اختیاری)', section.title, SECTION_TITLE_MAX, title => onChange({ ...section, title }))}
          <ul className="space-y-3">
            {section.people.map((person, index) => {
              const set = (patch: Partial<typeof person>) => onChange({ ...section, people: section.people.map((p, i) => (i === index ? { ...p, ...patch } : p)) });
              return (
                <li key={index} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-black text-slate-700">{`نفر ${formatPersianNumber(index + 1)}`}</p>
                    <RowTools index={index} count={section.people.length} what={`نفر ${formatPersianNumber(index + 1)}`}
                      onMove={to => onChange({ ...section, people: moved(section.people, index, to) })} onRemove={() => onChange({ ...section, people: section.people.filter((_, i) => i !== index) })} />
                  </div>
                  <div className="grid gap-3 md:grid-cols-3">
                    {input(`person-name-${index}`, 'نام', person.name, PERSON_NAME_MAX, name => set({ name }))}
                    {input(`person-role-${index}`, 'سمت (اختیاری)', person.role, PERSON_ROLE_MAX, role => set({ role }))}
                    {input(`person-contact-${index}`, 'راه تماس (اختیاری)', person.contact, PERSON_CONTACT_MAX, contact => set({ contact }))}
                  </div>
                  {image('عکس (اختیاری)', person.imageAssetId, imageAssetId => set({ imageAssetId }))}
                </li>
              );
            })}
          </ul>
          <button type="button" className={small} disabled={section.people.length >= PEOPLE_MAX}
            onClick={() => onChange({ ...section, people: [...section.people, { imageAssetId: null, name: '', role: '', contact: '' }] })}><Plus className="h-4 w-4" />نفر تازه</button>
        </div>
      );
    case 'map':
      return (
        <div className="space-y-3">
          <p className={hint}>نقشه یک عکس از نقشه است با دکمه‌های مسیریابی؛ نقشهٔ زنده در صفحه جاسازی نمی‌شود تا صفحه کند نشود و نشانی بازدیدکننده به بیرون نرود.</p>
          {input('title', 'عنوان بخش (اختیاری)', section.title, SECTION_TITLE_MAX, title => onChange({ ...section, title }))}
          {image('عکس نقشه', section.imageAssetId, imageAssetId => onChange({ ...section, imageAssetId }))}
          {input('address', 'نشانی (اختیاری)', section.address, MAP_ADDRESS_MAX, address => onChange({ ...section, address }))}
          <div className="grid gap-3 md:grid-cols-3">
            {input('neshan', 'پیوند نشان', section.neshanUrl, 300, neshanUrl => onChange({ ...section, neshanUrl }), { ltr: true, placeholder: 'https://' })}
            {input('balad', 'پیوند بلد', section.baladUrl, 300, baladUrl => onChange({ ...section, baladUrl }), { ltr: true, placeholder: 'https://' })}
            {input('google', 'پیوند نقشهٔ گوگل', section.googleUrl, 300, googleUrl => onChange({ ...section, googleUrl }), { ltr: true, placeholder: 'https://' })}
          </div>
        </div>
      );
    case 'products':
      return <ProductRowFields section={section} options={options} onChange={onChange} />;
    case 'button':
      return (
        <div className="grid gap-3 md:grid-cols-2">
          {input('label', 'نوشتهٔ دکمه', section.label, BUTTON_LABEL_MAX, value => onChange({ ...section, label: value }))}
          {input('href', 'پیوند دکمه', section.href, 300, href => onChange({ ...section, href }), { ltr: true, placeholder: '/products یا https://' })}
        </div>
      );
    case 'form':
      return <FormSectionField section={section} onChange={onChange} />;
    case 'shippingMethods':
      return (
        <div className="space-y-3">
          <p className={hint}>روش‌های ارسال، هزینهٔ هر کدام و سقف ارسال رایگان را سایت همیشه زنده از «روش‌های ارسال» و «پرداخت، قیمت و موجودی» می‌خواند؛ اینجا فقط عنوانش نوشته می‌شود.</p>
          {input('title', 'عنوان بخش', section.title, SECTION_TITLE_MAX, title => onChange({ ...section, title }))}
        </div>
      );
    case 'faq':
      return <FaqFields section={section} onChange={onChange} />;
    case 'tiles': case 'steps':
      return <TileFields section={section} name={name} assets={assets} options={options} onChange={onChange} />;
    case 'shopPhoto':
      return <ShopPhotoFields section={section} name={name} assets={assets} options={options} onChange={onChange} />;
    case 'video':
      return <VideoFields section={section} name={name} assets={assets} onChange={onChange} />;
    case 'reviews':
      return <ReviewsFields section={section} onChange={onChange} />;
    default:
      // v12 phase 10e: a part only the home page takes
      return isHomeSectionKind(section.kind) ? <HomeSectionFields section={section as HomeSection} name={name} assets={assets} options={options} onChange={onChange} /> : null;
  }
}
