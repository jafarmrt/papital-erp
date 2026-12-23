import { useId, useState } from 'react';
import { Film, Search, X } from 'lucide-react';
import { useHasPermission } from '../../../contexts/AuthContext';
import { PAGE_IMAGE_OPTIONS_PAGE_SIZE, usePageVideoOptionsQuery } from '../../../hooks/queries/useStorefrontPageQueries';
import {
  SECTION_TITLE_MAX, VIDEO_CAPTION_MAX, VIDEO_MAX_BYTES, VIDEO_MAX_SECONDS, VIDEO_POSTER_HINT, type VideoSection,
} from '../../../lib/storefront/storefrontPageRules';
import { formatFileSize } from '../../../utils/formatters';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { errorMessageOf } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { LibraryImageField, libraryThumbUrl } from './LibraryImageField';
import type { AssetTitles } from './SectionFields';

/**
 * Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13): the fields of «فیلم کوتاه». The owner picks
 * an mp4 of the media library (only those that fit the site are listed: at most 30 MB and 60 seconds), a poster image of
 * the library, an optional title and line under the video, and «بی‌صدا و پشت سر هم». Choosing a new video needs «مشاهده
 * کتابخانه تصاویر», as the server checks.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'mt-1 text-xs leading-6 text-slate-500';

const seconds = (value: number | null) => (value === null ? '' : `${formatPersianNumber(Math.round(value))} ثانیه`);

function VideoList({ value, onPick }: { value: number | null; onPick: (id: number, title: string) => void }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const options = usePageVideoOptionsQuery(q, page, true);
  const rows = Array.isArray(options.data?.data) ? options.data.data : [];
  const pages = Math.max(1, Math.ceil((options.data?.total ?? 0) / PAGE_IMAGE_OPTIONS_PAGE_SIZE));
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
      <label htmlFor={`${id}-q`} className="relative flex items-center">
        <span className="sr-only">جست‌وجوی فیلم</span>
        <Search className="pointer-events-none absolute start-3 h-4 w-4 text-slate-400" />
        <input id={`${id}-q`} type="search" value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder="نام فیلم، کد یا نام کالا"
          className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pe-3 ps-9 text-base sm:text-sm" />
      </label>
      {options.isLoading && <p className="text-xs text-slate-500">در حال خواندن…</p>}
      {options.isError && <p className="text-xs text-rose-700">{errorMessageOf(options.error)}</p>}
      {options.data && rows.length === 0 && <p className="text-xs text-slate-500">فیلم mp4 مناسبی در کتابخانه پیدا نشد.</p>}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {rows.map(o => (
          <li key={o.id}>
            <button type="button" aria-pressed={value === o.id} onClick={() => onPick(o.id, o.title)}
              className={`block w-full overflow-hidden rounded-xl border text-start ${value === o.id ? 'border-sky-700 ring-2 ring-sky-700' : 'border-slate-200'}`}>
              {o.hasThumb
                ? <img src={libraryThumbUrl(o.id)} alt="" loading="lazy" className="aspect-video w-full bg-slate-100 object-cover" />
                : <span className="flex aspect-video w-full items-center justify-center bg-slate-100 text-slate-400"><Film className="h-6 w-6" /></span>}
              <span className="block truncate px-1.5 pt-1 text-xs text-slate-700">{o.itemCode ? <CodeText value={o.itemCode} /> : o.title || o.section}</span>
              <span className="block truncate px-1.5 pb-1 text-xs text-slate-500">{[seconds(o.durationSeconds), formatFileSize(o.sizeBytes)].filter(Boolean).join('، ')}</span>
            </button>
          </li>
        ))}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-between text-xs text-slate-600">
          <button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="min-h-11 rounded-lg px-3 disabled:opacity-40">قبلی</button>
          <span>{`${formatPersianNumber(page)} از ${formatPersianNumber(pages)}`}</span>
          <button type="button" disabled={page >= pages} onClick={() => setPage(p => p + 1)} className="min-h-11 rounded-lg px-3 disabled:opacity-40">بعدی</button>
        </div>
      )}
    </div>
  );
}

export function VideoFields({ section, name, assets, onChange }: { section: VideoSection; name: string; assets: AssetTitles; onChange: (next: VideoSection) => void }) {
  const id = useId();
  const canPick = useHasPermission('media.view');
  const [open, setOpen] = useState(false);
  const saved = assets.video?.(section.videoAssetId);
  const title = assets.titleOf(section.videoAssetId) || saved?.title || '';
  const problem = saved?.problem ?? '';
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${id}-title`} className={label}>عنوان بخش (اختیاری)</label>
        <input id={`${id}-title`} maxLength={SECTION_TITLE_MAX} className={field} value={section.title} onChange={e => onChange({ ...section, title: e.target.value })} />
      </div>
      <div className="space-y-2">
        <p className={label}>فیلم</p>
        {section.videoAssetId !== null && (
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-2">
            <span className="flex h-16 w-16 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><Film className="h-6 w-6" /></span>
            <span className="min-w-0 flex-1 truncate text-sm text-slate-700">{title || 'فیلم انتخاب‌شده'}</span>
            <button type="button" onClick={() => onChange({ ...section, videoAssetId: null })} aria-label={`برداشتن فیلم، ${name}`} className="rounded-lg p-2.5 text-rose-600 hover:bg-rose-50"><X className="h-4 w-4" /></button>
          </div>
        )}
        {problem && <p role="alert" className="text-xs text-rose-700">{`${problem} فیلم دیگری برگزینید.`}</p>}
        <p className={hint}>{`فقط فیلم mp4 کتابخانه، حداکثر ${formatPersianNumber(VIDEO_MAX_BYTES / 1024 / 1024)} مگابایت و ${formatPersianNumber(VIDEO_MAX_SECONDS)} ثانیه. فیلم از سایت دیگری جاسازی نمی‌شود.`}</p>
        {!canPick && <p className="text-xs text-slate-500">برای انتخاب فیلم تازه، دسترسی «مشاهده کتابخانه تصاویر» لازم است.</p>}
        {canPick && (
          <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
            aria-label={`${open ? 'بستن فهرست فیلم‌ها' : section.videoAssetId === null ? 'انتخاب فیلم از کتابخانه' : 'عوض کردن فیلم'}، ${name}`}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700">
            <Film className="h-4 w-4" />
            {open ? 'بستن فهرست فیلم‌ها' : section.videoAssetId === null ? 'انتخاب فیلم از کتابخانه' : 'عوض کردن فیلم'}
          </button>
        )}
        {canPick && open && (
          <VideoList value={section.videoAssetId} onPick={(videoId, pickedTitle) => { assets.remember(videoId, pickedTitle); onChange({ ...section, videoAssetId: videoId }); setOpen(false); }} />
        )}
      </div>
      <div>
        <LibraryImageField label="پوستر فیلم" where={name} value={section.posterAssetId} title={assets.titleOf(section.posterAssetId)} unusable={assets.unusable(section.posterAssetId)}
          onChange={(assetId, pickedTitle) => { if (assetId !== null) assets.remember(assetId, pickedTitle); onChange({ ...section, posterAssetId: assetId }); }} />
        <p className={hint}>{VIDEO_POSTER_HINT}</p>
      </div>
      <div>
        <label htmlFor={`${id}-caption`} className={label}>نوشتهٔ زیر فیلم (اختیاری)</label>
        <input id={`${id}-caption`} maxLength={VIDEO_CAPTION_MAX} className={field} value={section.caption} onChange={e => onChange({ ...section, caption: e.target.value })} />
      </div>
      <div>
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-bold text-slate-700">
          <input type="checkbox" className="h-4 w-4" checked={section.silentLoop} aria-describedby={`${id}-loop-hint`} onChange={e => onChange({ ...section, silentLoop: e.target.checked })} />
          بی‌صدا و پشت سر هم
        </label>
        <p id={`${id}-loop-hint`} className={hint}>
          روشن باشد، فیلم بی‌صدا و پشت سر هم پخش می‌شود، فقط وقتی در صفحه دیده می‌شود؛ بازدیدکننده‌ای که در دستگاهش «حرکت کمتر» خواسته باشد آن را با دکمهٔ پخش می‌بیند. خاموش باشد، فیلم با دکمهٔ پخش و با صدا دیده می‌شود.
        </p>
      </div>
    </div>
  );
}
