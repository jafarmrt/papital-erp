import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import { Save } from 'lucide-react';
import toast from 'react-hot-toast';
import { useSaveCollectionTextMutation } from '../../../hooks/queries/useStorefrontCollectionQueries';
import type { CollectionTextList, CollectionTextRow } from '../../../lib/storefront/storefrontCollectionContracts';
import {
  COLLECTION_GRID_CAPTION_MAX, COLLECTION_GRID_IMAGE_AFTER, COLLECTION_HEADER_STYLES, COLLECTION_HEADER_STYLE_TITLES, COLLECTION_INTRO_MAX, COLLECTION_SORT_ORDER_MAX,
  checkedCollectionText, type CollectionTextValues,
} from '../../../lib/storefront/storefrontCollectionRules';
import { IMAGE_ALT_MAX } from '../../../lib/storefront/storefrontPageParts';
import { errorMessageOf } from '../../../utils';
import { formatPersianNumber, toPersianDigits } from '../../../utils/persianNumber';
import { LibraryImageField } from '../pages/LibraryImageField';
import { DecimalInput } from '../../common/DecimalInput';

/**
 * v12 phase 10e (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2): the words of one collection of the site: its
 * introduction, its image with an alternative text, and «آشنایی بیشتر», a link to a page of «صفحه‌های سایت». The rules
 * the server checks with (`checkedCollectionText`) run here first, and a save goes out under the version this form read.
 * Site design piece 15 (V12_SITE_DESIGN_START_PLAN.md §10.11): the head of the page, a phone's crop of the image, «عکس
 * میان محصولات» and «بخش‌های زیر محصولات» (a «بستهٔ بخش‌ها» of «صفحه‌های سایت»). Collections piece 12-3
 * (V12_SITE_NEXT_START_PLAN.md §12.3): «نمایش در سایت» and «ترتیب نمایش», saved with the rest.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'mt-1 text-xs leading-6 text-slate-500';
const valuesOf = (row: CollectionTextRow): CollectionTextValues => ({
  name: row.name, intro: row.intro, imageAssetId: row.imageAssetId, imageAlt: row.imageAlt, morePageId: row.morePageId,
  headerStyle: row.headerStyle === 'small' ? 'small' : 'large', mobileImageAssetId: row.mobileImageAssetId ?? null, gridImageAssetId: row.gridImageAssetId ?? null,
  gridImageAlt: row.gridImageAlt ?? '', gridCaption: row.gridCaption ?? '', partsPageId: row.partsPageId ?? null,
  showOnSite: row.showOnSite !== false, sortOrder: row.sortOrder ?? 0,
});
const KEYS = [
  'intro', 'imageAssetId', 'imageAlt', 'morePageId', 'headerStyle', 'mobileImageAssetId', 'gridImageAssetId', 'gridImageAlt', 'gridCaption', 'partsPageId', 'showOnSite', 'sortOrder',
] as const;
const same = (a: CollectionTextValues, b: CollectionTextValues) => KEYS.every(key => a[key] === b[key]);

export function CollectionTextEditor({ row, pages, blocks = [], canManage, onDirty }: {
  row: CollectionTextRow; pages: CollectionTextList['pages']; blocks?: NonNullable<CollectionTextList['blocks']>; canManage: boolean;
  /** told whenever the form starts or stops holding unsaved edits, so the list can say so on a closed row */
  onDirty?: (dirty: boolean) => void;
}) {
  const id = useId();
  const save = useSaveCollectionTextMutation();
  const [draft, setDraft] = useState<CollectionTextValues>(() => valuesOf(row));
  /** the server's copy the edits started from, and its version */
  const [base, setBase] = useState({ values: valuesOf(row), version: row.version });
  // the library titles of the images picked here (the saved ones' come with the row)
  const [picked, setPicked] = useState<Record<string, string>>({});
  const titleOf = (assetId: number | null, saved: number | null, savedTitle: string) => (assetId !== null && assetId === saved ? savedTitle : picked[String(assetId)] ?? '');
  // what a save would keep is compared, not what was typed: a text of spaces alone is no change (10e review)
  const dirty = useMemo(() => !same(checkedCollectionText(draft).values ?? draft, base.values), [draft, base.values]);
  // only a newer copy counts: a list read that started before this form's own save may still arrive after it
  const outdated = row.version > base.version;
  const tellDirty = useEffectEvent((now: boolean) => onDirty?.(now));
  useEffect(() => { tellDirty(dirty); }, [dirty]);
  // a newer copy from the server replaces the form only while nothing here is unsaved
  const adopt = () => {
    setBase({ values: valuesOf(row), version: row.version });
    setDraft(valuesOf(row));
    setPicked({});
  };
  const adoptEvent = useEffectEvent(() => { if (outdated && !dirty) adopt(); });
  useEffect(() => { adoptEvent(); }, [row.version]);
  const staleCopy = outdated && dirty;
  const problem = useMemo(() => checkedCollectionText(draft).problem, [draft]);
  const set = <K extends keyof CollectionTextValues>(key: K, value: CollectionTextValues[K]) => setDraft(d => ({ ...d, [key]: value }));
  const pageList = Array.isArray(pages) ? pages : [];
  const blockList = Array.isArray(blocks) ? blocks : [];
  const chosenBlock = blockList.find(b => b.id === draft.partsPageId);
  const partsMissing = draft.partsPageId !== null && !chosenBlock;
  const remember = (assetId: number | null, title: string) => { if (assetId !== null) setPicked(p => ({ ...p, [String(assetId)]: title })); };

  // a save started from the button, the form's own submit or a second click runs once (AGENTS.md §6.4)
  const sending = useRef(false);
  const submit = () => {
    if (sending.current || !canManage || !dirty || problem || staleCopy) return;
    sending.current = true;
    save.mutate({ ...draft, version: base.version }, {
      onSuccess: (saved) => {
        setBase({ values: valuesOf(saved), version: saved.version });
        setDraft(valuesOf(saved));
        toast.success(`متن و تصویر کالکشن «${row.name}» ذخیره شد.`);
      },
      onError: err => toast.error(errorMessageOf(err)),
      onSettled: () => { sending.current = false; },
    });
  };

  return (
    <form className="space-y-3" aria-label={`متن و تصویر کالکشن ${row.name}`} onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <fieldset disabled={!canManage || save.isPending} className="space-y-3">
        <div className="grid gap-3 rounded-xl border border-slate-200 p-3 md:grid-cols-2">
          <div>
            <label className="flex min-h-10 items-center gap-2 text-sm font-bold text-slate-700">
              <input type="checkbox" checked={draft.showOnSite} aria-describedby={`${id}-show-hint`} onChange={e => set('showOnSite', e.target.checked)} />
              نمایش در سایت
            </label>
            <p id={`${id}-show-hint`} className={draft.showOnSite ? hint : 'mt-1 text-xs leading-6 font-bold text-amber-700'}>{draft.showOnSite
              ? 'نام این کالکشن روی سایت دیده می‌شود: پاورقی، «دسته‌ها»، صفحهٔ اول، صفحهٔ محصول و صفحهٔ خود کالکشن.'
              : 'نام این کالکشن هیچ‌جای سایت نمی‌آید و صفحه‌اش باز نمی‌شود. محصولاتش روی سایت می‌مانند و حراج، صفحهٔ ویژه و گروه خریداران این کالکشن مثل قبل کار می‌کنند.'}</p>
          </div>
          <div>
            <label htmlFor={`${id}-sort`} className={label}>ترتیب نمایش</label>
            <DecimalInput id={`${id}-sort`} className={field} grouped={false} value={draft.sortOrder} min={0} step={1}
              aria-describedby={`${id}-sort-hint`} onValueChange={v => set('sortOrder', Number(v) || 0)} />
            <p id={`${id}-sort-hint`} className={hint}>{`جای این کالکشن در فهرست کالکشن‌های سایت (پاورقی، «دسته‌ها»، صفحهٔ اول و «کالکشن‌های دیگر»): ۱ پیش از ۲ می‌آید، تا ${toPersianDigits(COLLECTION_SORT_ORDER_MAX)}. کالکشن‌های بی ترتیب (۰) پس از آن‌ها و به ترتیب الفبا می‌آیند.`}</p>
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-intro`} className={label}>متن معرفی (اختیاری)</label>
          <textarea id={`${id}-intro`} rows={5} className={field} maxLength={COLLECTION_INTRO_MAX} value={draft.intro} onChange={e => set('intro', e.target.value)} />
          <p className={hint}>{`چند بند دربارهٔ این کالکشن؛ یک خط خالی بند تازه می‌سازد. حداکثر ${formatPersianNumber(COLLECTION_INTRO_MAX)} نویسه. بالای صفحهٔ کالکشن روی سایت می‌آید.`}</p>
        </div>
        <LibraryImageField label="تصویر کالکشن (اختیاری)" where={`کالکشن ${row.name}`} value={draft.imageAssetId}
          title={titleOf(draft.imageAssetId, row.imageAssetId, row.imageTitle)} unusable={draft.imageAssetId !== null && draft.imageAssetId === row.imageAssetId && !row.imageUsable}
          onChange={(assetId, title) => { remember(assetId, title); setDraft(d => ({ ...d, imageAssetId: assetId, imageAlt: assetId === null ? '' : d.imageAlt, mobileImageAssetId: assetId === d.imageAssetId ? d.mobileImageAssetId : null })); }} />
        {draft.imageAssetId !== null && (
          <div>
            <label htmlFor={`${id}-alt`} className={label}>متن جایگزین تصویر (اختیاری)</label>
            <input id={`${id}-alt`} className={field} maxLength={IMAGE_ALT_MAX} value={draft.imageAlt} onChange={e => set('imageAlt', e.target.value)} />
            <p className={hint}>آنچه در عکس دیده می‌شود، برای کسی که عکس را نمی‌بیند. اگر خالی بماند، نام کالکشن گفته می‌شود.</p>
          </div>
        )}
        <div>
          <label htmlFor={`${id}-head`} className={label}>شکل سربرگ صفحهٔ کالکشن</label>
          <select id={`${id}-head`} className={field} value={draft.headerStyle} aria-describedby={`${id}-head-hint`}
            // the simple head draws no phone crop, so it is let go with it (as the server does)
            onChange={e => { const headerStyle = e.target.value === 'small' ? 'small' : 'large'; setDraft(d => ({ ...d, headerStyle, mobileImageAssetId: headerStyle === 'small' ? null : d.mobileImageAssetId })); }}>
            {COLLECTION_HEADER_STYLES.map(style => <option key={style} value={style}>{COLLECTION_HEADER_STYLE_TITLES[style]}</option>)}
          </select>
          <p id={`${id}-head-hint`} className={hint}>{draft.headerStyle === 'large'
            ? 'تصویر کالکشن به پهنای صفحه می‌آید و عنوان و بند نخست متن روی کارتی در گوشهٔ آن. راهنمای عکس: افقی ۲۰۰۰ در ۸۶۰. بی تصویر، سربرگ ساده کشیده می‌شود.'
            : 'عنوان، متن و تصویر کنار هم، همان شکل پیشین. عکس سربرگ برای گوشی با این شکل کنار گذاشته می‌شود.'}</p>
        </div>
        {draft.imageAssetId !== null && draft.headerStyle === 'large' && (
          <div>
            <LibraryImageField label="عکس سربرگ برای گوشی (اختیاری)" where={`سربرگ کالکشن ${row.name}`} value={draft.mobileImageAssetId}
              title={titleOf(draft.mobileImageAssetId, row.mobileImageAssetId, row.mobileImageTitle)} unusable={draft.mobileImageAssetId !== null && draft.mobileImageAssetId === row.mobileImageAssetId && !row.mobileImageUsable}
              onChange={(assetId, title) => { remember(assetId, title); set('mobileImageAssetId', assetId); }} />
            <p className={hint}>برش ایستادهٔ همان تصویر برای گوشی: ۱۰۸۰ در ۱۳۵۰. اگر خالی بماند، گوشی هم همان تصویر کالکشن را نشان می‌دهد.</p>
          </div>
        )}
        <div className="space-y-3 rounded-xl border border-slate-200 p-3">
          <LibraryImageField label="عکس میان محصولات (اختیاری)" where={`میان محصولات کالکشن ${row.name}`} value={draft.gridImageAssetId}
            title={titleOf(draft.gridImageAssetId, row.gridImageAssetId, row.gridImageTitle)} unusable={draft.gridImageAssetId !== null && draft.gridImageAssetId === row.gridImageAssetId && !row.gridImageUsable}
            onChange={(assetId, title) => { remember(assetId, title); setDraft(d => ({ ...d, gridImageAssetId: assetId, ...(assetId === null ? { gridImageAlt: '', gridCaption: '' } : {}) })); }} />
          <p id={`${id}-grid-hint`} className={hint}>{`یک عکس پهن پس از کارت ${formatPersianNumber(COLLECTION_GRID_IMAGE_AFTER)}ام، به پهنای دو کارت؛ پیوند نیست. با کمتر از ${formatPersianNumber(COLLECTION_GRID_IMAGE_AFTER + 1)} محصول در صفحه کشیده نمی‌شود.`}</p>
          {draft.gridImageAssetId !== null && (
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <label htmlFor={`${id}-grid-alt`} className={label}>متن جایگزین عکس (اختیاری)</label>
                <input id={`${id}-grid-alt`} className={field} maxLength={IMAGE_ALT_MAX} value={draft.gridImageAlt} onChange={e => set('gridImageAlt', e.target.value)} />
              </div>
              <div>
                <label htmlFor={`${id}-grid-caption`} className={label}>نوشتهٔ کوتاه روی عکس (اختیاری)</label>
                <input id={`${id}-grid-caption`} className={field} maxLength={COLLECTION_GRID_CAPTION_MAX} aria-describedby={`${id}-grid-hint`} value={draft.gridCaption} onChange={e => set('gridCaption', e.target.value)} />
              </div>
            </div>
          )}
        </div>
        <div>
          <label htmlFor={`${id}-parts`} className={label}>بخش‌های زیر محصولات (اختیاری)</label>
          <select id={`${id}-parts`} className={field} value={draft.partsPageId ?? ''} aria-describedby={`${id}-parts-hint`} onChange={e => set('partsPageId', e.target.value ? Number(e.target.value) : null)}>
            <option value="">بی بخش</option>
            {partsMissing && <option value={draft.partsPageId ?? ''}>بسته‌ای که حذف شده است</option>}
            {blockList.map(b => <option key={b.id} value={b.id}>{b.published ? b.title : `${b.title} (منتشرنشده)`}</option>)}
          </select>
          <p id={`${id}-parts-hint`} className={partsMissing || (chosenBlock && !chosenBlock.published) ? 'mt-1 text-xs leading-6 font-bold text-amber-700' : hint}>{partsMissing
            ? 'این بسته دیگر در «صفحه‌های سایت» نیست؛ بستهٔ دیگری برگزینید یا آن را بردارید.'
            : chosenBlock && !chosenBlock.published ? 'این بسته اکنون منتشر نیست و تا انتشار، بخش‌هایش زیر محصولات این کالکشن دیده نمی‌شود.'
              : 'یک «بستهٔ بخش‌ها» از «صفحه‌های سایت» (مثلاً «خرید از روی عکس» یا «متن و تصویر» برای داستان کالکشن) که زیر فهرست محصولات می‌آید. فقط نسخهٔ منتشرشدهٔ بسته روی سایت می‌آید.'}</p>
        </div>
        <div>
          <label htmlFor={`${id}-more`} className={label}>پیوند «آشنایی بیشتر» (اختیاری)</label>
          <select id={`${id}-more`} className={field} value={draft.morePageId ?? ''} onChange={e => set('morePageId', e.target.value ? Number(e.target.value) : null)}>
            <option value="">بی پیوند</option>
            {draft.morePageId !== null && !pageList.some(p => p.id === draft.morePageId) && <option value={draft.morePageId}>{row.morePageTitle || 'صفحه‌ای که حذف شده است'}</option>}
            {pageList.map(p => <option key={p.id} value={p.id}>{p.live ? p.title : `${p.title} (اکنون روی سایت نیست)`}</option>)}
          </select>
          <p className={hint}>صفحه‌ای از «صفحه‌های سایت» که دربارهٔ این کالکشن بیشتر می‌گوید. پیوند فقط وقتی روی سایت می‌آید که آن صفحه منتشر باشد و کالکشن متن یا تصویری هم داشته باشد.</p>
        </div>
      </fieldset>
      {staleCopy && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="min-w-0 flex-1">همکار دیگری متن این کالکشن را در همین فاصله عوض کرده است. تغییرهای شما ذخیره نشده و روی نسخهٔ پیشین است.</p>
          <button type="button" onClick={adopt} className="rounded-lg bg-amber-800 px-3 py-1.5 font-bold text-white">خواندن نسخهٔ تازه و دور ریختن تغییرهای من</button>
        </div>
      )}
      {problem && <p role="alert" className="text-xs text-rose-700">{problem.message}</p>}
      {canManage && (
        <button type="submit" disabled={save.isPending || !dirty || Boolean(problem) || staleCopy} className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
          <Save className="h-4 w-4" />
          {save.isPending ? 'در حال ذخیره…' : 'ذخیره'}
        </button>
      )}
    </form>
  );
}
