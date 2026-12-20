import { useId } from 'react';
import type { MenuLinkOptions } from '../../../lib/storefront/storefrontMenuContracts';
import {
  BESTSELLER_DAYS, PRODUCT_ROW_BADGE_MAX, PRODUCT_ROW_MAX, PRODUCT_ROW_SOURCES, PRODUCT_ROW_SOURCE_TITLES, SECTION_TITLE_MAX, bestsellerDaysOf, type PageSection,
} from '../../../lib/storefront/storefrontPageRules';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { RowTools, moved } from './RowTools';

/**
 * The fields of a «ردیف محصولات»: its title, where its products come from (chosen products, one collection, or since site
 * design piece 16 «پرفروش‌ها، از فروش واقعی» over the last 30, 60 or 90 days), and (piece 16) a short label on its cards.
 */
type ProductsSection = Extract<PageSection, { kind: 'products' }>;
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'mt-1 text-xs leading-6 text-slate-500';

export function ProductRowFields({ section, options, onChange }: { section: ProductsSection; options: MenuLinkOptions | undefined; onChange: (next: ProductsSection) => void }) {
  const id = useId();
  const products = Array.isArray(options?.products) ? options.products : [];
  const collections = Array.isArray(options?.collections) ? options.collections : [];
  // collections piece 12-3: a collection kept off the site still gives a row its products, without «همهٔ محصولات کالکشن»
  const hiddenCollections = Array.isArray(options?.hiddenCollections) ? options.hiddenCollections : [];
  const nameOf = (itemId: number) => products.find(p => p.itemId === itemId)?.name ?? 'محصولی که اکنون روی سایت نیست';
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${id}-title`} className={label}>عنوان ردیف (اختیاری)</label>
        <input id={`${id}-title`} maxLength={SECTION_TITLE_MAX} className={field} value={section.title} onChange={e => onChange({ ...section, title: e.target.value })} />
      </div>
      <div role="radiogroup" aria-label="منبع ردیف محصولات" className="flex flex-wrap gap-2">
        {PRODUCT_ROW_SOURCES.map(source => (
          <label key={source} className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold ${section.source === source ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-700'}`}>
            <input type="radio" className="sr-only" name={`${id}-source`} checked={section.source === source}
              onChange={() => onChange({ ...section, source, ...(source === 'bestsellers' ? { days: bestsellerDaysOf(section.days) } : {}) })} />
            {PRODUCT_ROW_SOURCE_TITLES[source]}
          </label>
        ))}
      </div>
      {section.source === 'items' ? (
        <>
          <ul className="space-y-1">
            {section.itemIds.map((itemId, index) => (
              <li key={itemId} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-1">
                <span className="min-w-0 truncate text-sm text-slate-700">{nameOf(itemId)}</span>
                <RowTools index={index} count={section.itemIds.length} what={nameOf(itemId)}
                  onMove={to => onChange({ ...section, itemIds: moved(section.itemIds, index, to) })} onRemove={() => onChange({ ...section, itemIds: section.itemIds.filter(i => i !== itemId) })} />
              </li>
            ))}
          </ul>
          <div>
            <label htmlFor={`${id}-add-product`} className={label}>{`افزودن محصول (تا ${formatPersianNumber(PRODUCT_ROW_MAX)} محصول)`}</label>
            <select id={`${id}-add-product`} className={field} value="" disabled={section.itemIds.length >= PRODUCT_ROW_MAX}
              onChange={(e) => { const itemId = Number(e.target.value); if (itemId && !section.itemIds.includes(itemId)) onChange({ ...section, itemIds: [...section.itemIds, itemId] }); }}>
              <option value="">یک محصول روی سایت را برگزینید</option>
              {products.filter(p => !section.itemIds.includes(p.itemId)).map(p => <option key={p.itemId} value={p.itemId}>{p.name}</option>)}
            </select>
          </div>
        </>
      ) : section.source === 'collection' ? (
        <div>
          <label htmlFor={`${id}-collection`} className={label}>کالکشن</label>
          <select id={`${id}-collection`} className={field} value={section.collection} aria-describedby={`${id}-collection-hint`} onChange={e => onChange({ ...section, collection: e.target.value })}>
            <option value="">یک کالکشن را برگزینید</option>
            {[...new Set([...(section.collection ? [section.collection] : []), ...collections, ...hiddenCollections])].map(name => (
              <option key={name} value={name}>{hiddenCollections.includes(name) ? `${name} (پنهان از سایت)` : name}</option>
            ))}
          </select>
          {hiddenCollections.includes(section.collection) && (
            <p id={`${id}-collection-hint`} className={hint}>این کالکشن از سایت پنهان است: محصولاتش در این ردیف می‌آیند، ولی نامش و پیوند «همهٔ محصولات کالکشن» نمی‌آید.</p>
          )}
        </div>
      ) : (
        <div>
          <label htmlFor={`${id}-days`} className={label}>بازهٔ فروش</label>
          <select id={`${id}-days`} className={field} value={bestsellerDaysOf(section.days)} aria-describedby={`${id}-days-hint`}
            onChange={e => onChange({ ...section, days: bestsellerDaysOf(Number(e.target.value)) })}>
            {BESTSELLER_DAYS.map(days => <option key={days} value={days}>{`${formatPersianNumber(days)} روز گذشته`}</option>)}
          </select>
          <p id={`${id}-days-hint`} className={hint}>
            {`کالاهای موجود روی سایت، به ترتیب تعداد فروخته‌شده در فاکتورهای فروش نهایی این بازه (برگشت از فروش کم می‌شود)؛ پس از آن‌ها به ترتیب فهرست سایت، تا ${formatPersianNumber(PRODUCT_ROW_MAX)} کالا. این ترتیب هر نیم ساعت تازه می‌شود و هیچ عددی از فروش روی سایت نمی‌آید.`}
          </p>
        </div>
      )}
      <div>
        <label htmlFor={`${id}-badge`} className={label}>برچسب روی کارت‌های این ردیف (اختیاری)</label>
        <input id={`${id}-badge`} maxLength={PRODUCT_ROW_BADGE_MAX} className={field} value={section.badge ?? ''}
          aria-describedby={`${id}-badge-hint`} onChange={e => onChange({ ...section, badge: e.target.value })} />
        <p id={`${id}-badge-hint`} className={hint}>{`یک یا دو واژه، حداکثر ${formatPersianNumber(PRODUCT_ROW_BADGE_MAX)} نویسه، که روی عکس همهٔ کارت‌های همین ردیف می‌نشیند. خالی بماند، برچسبی نمی‌آید.`}
          {section.source === 'bestsellers' ? ` در ردیف پرفروش‌ها، کالاهایی که فقط جای خالی ردیف را پر می‌کنند هم همین برچسب را می‌گیرند؛ پس واژه‌ای مانند «پرفروش» وقتی درست است که فروش این بازه بیشتر ردیف را پر کند.` : ''}</p>
      </div>
    </div>
  );
}
