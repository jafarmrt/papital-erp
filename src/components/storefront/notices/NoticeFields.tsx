import { useState } from 'react';
import { DecimalInput } from '../../common/DecimalInput';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { useMenuLinkOptionsQuery } from '../../../hooks/queries/useStorefrontMenuQueries';
import {
  NOTICE_BAR_TEXT_MAX, NOTICE_COLOR_CHOICES, NOTICE_COLOR_TITLES, noticeColorChoice, NOTICE_DELAY_MAX, NOTICE_DELAY_MIN, NOTICE_LINK_LABEL_MAX, NOTICE_POPUP_REST_DAYS, NOTICE_POPUP_TEXT_MAX,
  NOTICE_POPUP_TITLE_MAX, NOTICE_SCOPES, NOTICE_SCOPE_TITLES, type NoticeColor, type NoticeScope, type NoticeValues,
} from '../../../lib/storefront/storefrontNoticeRules';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { SiteLinkField } from '../home/SiteLinkField';
import { LibraryImageField } from '../pages/LibraryImageField';

/**
 * v12 phase 10g: the fields of one notice of the site. A «نوار اعلان» has its line, a colour, an optional link and its
 * days; a «پاپ‌آپ» has a title, a text, an image, either a button or a discount code, where and after how many seconds
 * it opens, and its days. The link is chosen as in «فهرست‌های سایت», the image from the library.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'mt-1 text-xs leading-6 text-slate-500';
const card = 'rounded-2xl border border-slate-200 bg-white p-5 space-y-3';
const wrong = 'border-rose-400';

export function NoticeFields({ id, draft, problemField, imageTitle, imageUnusable, onChange, onImageTitle }: {
  id: string; draft: NoticeValues; problemField: keyof NoticeValues | null; imageTitle: string; imageUnusable: boolean;
  onChange: (patch: Partial<NoticeValues>) => void; onImageTitle: (title: string) => void;
}) {
  const options = useMenuLinkOptionsQuery();
  const popup = draft.kind === 'popup';
  const mark = (name: keyof NoticeValues) => (problemField === name ? wrong : '');
  /** a pop-up has a button or a code: choosing one empties the other (the choice itself is the screen's, until a code is written) */
  const [codeChosen, setCodeChosen] = useState(false);
  const action = popup && (codeChosen || draft.discountCode !== '') ? 'code' : 'link';
  return (
    <>
      <section aria-label="متن اعلان" className={card}>
        <h3 className="text-sm font-black text-slate-800">متن اعلان</h3>
        {popup && (
          <div>
            <label htmlFor={`${id}-title`} className={label}>عنوان</label>
            <input id={`${id}-title`} className={`${field} ${mark('title')}`} maxLength={NOTICE_POPUP_TITLE_MAX} value={draft.title} onChange={e => onChange({ title: e.target.value })} />
          </div>
        )}
        <div>
          <label htmlFor={`${id}-text`} className={label}>{popup ? 'متن' : 'متن نوار'}</label>
          {popup
            ? <textarea id={`${id}-text`} rows={4} className={`${field} ${mark('text')}`} maxLength={NOTICE_POPUP_TEXT_MAX} value={draft.text} onChange={e => onChange({ text: e.target.value })} />
            : <input id={`${id}-text`} className={`${field} ${mark('text')}`} maxLength={NOTICE_BAR_TEXT_MAX} value={draft.text} onChange={e => onChange({ text: e.target.value })} />}
          <p className={hint}>{popup ? `متن ساده، تا ${formatPersianNumber(NOTICE_POPUP_TEXT_MAX)} نویسه؛ یک خط خالی بند تازه می‌سازد.` : `یک خط، تا ${formatPersianNumber(NOTICE_BAR_TEXT_MAX)} نویسه. بازدیدکننده می‌تواند نوار را ببندد.`}</p>
        </div>
        {!popup && (
          <div>
            <label htmlFor={`${id}-color`} className={label}>رنگ نوار</label>
            <select id={`${id}-color`} className={`${field} ${mark('color')}`} value={noticeColorChoice(draft.color)} onChange={e => onChange({ color: e.target.value as NoticeColor })}>
              {NOTICE_COLOR_CHOICES.map(color => <option key={color} value={color}>{NOTICE_COLOR_TITLES[color]}</option>)}
            </select>
          </div>
        )}
        {popup && (
          <LibraryImageField label="عکس پاپ‌آپ (اختیاری)" value={draft.imageAssetId} title={imageTitle} unusable={imageUnusable}
            onChange={(assetId, title) => { onChange({ imageAssetId: assetId }); onImageTitle(title); }} />
        )}
      </section>

      <section aria-label={popup ? 'دکمه یا کد تخفیف' : 'پیوند نوار'} className={card}>
        <h3 className="text-sm font-black text-slate-800">{popup ? 'دکمه یا کد تخفیف' : 'پیوند نوار (اختیاری)'}</h3>
        {popup && (
          <div>
            <label htmlFor={`${id}-action`} className={label}>پاپ‌آپ چه دارد</label>
            <select id={`${id}-action`} className={field} value={action}
              onChange={(e) => { setCodeChosen(e.target.value === 'code'); onChange(e.target.value === 'code' ? { link: null, linkLabel: '' } : { discountCode: '' }); }}>
              <option value="link">یک دکمه (یا هیچ)</option>
              <option value="code">نمایش یک کد تخفیف</option>
            </select>
          </div>
        )}
        {action === 'link' ? (
          <>
            <SiteLinkField title={popup ? 'دکمه' : 'نوار'} value={draft.link} options={options.data} onChange={link => onChange(link ? { link } : { link: null, ...(popup ? { linkLabel: '' } : {}) })} />
            {(draft.link || draft.linkLabel) && (
              <div>
                <label htmlFor={`${id}-link-label`} className={label}>{popup ? 'متن دکمه' : 'متن پیوند (اختیاری)'}</label>
                <input id={`${id}-link-label`} className={`${field} ${mark('linkLabel')}`} maxLength={NOTICE_LINK_LABEL_MAX} value={draft.linkLabel} onChange={e => onChange({ linkLabel: e.target.value })} />
                {!popup && <p className={hint}>اگر خالی بماند، خود متن نوار پیوند می‌شود.</p>}
              </div>
            )}
            {options.isError && <p role="alert" className="text-xs text-rose-700">فهرست مقصدها خوانده نشد؛ صفحه را دوباره باز کنید.</p>}
          </>
        ) : (
          <div>
            <label htmlFor={`${id}-code`} className={label}>کد تخفیف</label>
            <input id={`${id}-code`} dir="ltr" className={`${field} ${mark('discountCode')}`} maxLength={30} value={draft.discountCode} onChange={e => onChange({ discountCode: e.target.value.toUpperCase().trim() })} />
            <p className={hint}>کد باید در «کدهای تخفیف» ساخته شده باشد. پاپ‌آپ فقط تا وقتی نشان داده می‌شود که مهمان بتواند این کد را به کار ببرد (روشن، در بازهٔ خودش و با ظرفیت باقی‌مانده).</p>
          </div>
        )}
      </section>

      <section aria-label="زمان نمایش" className={card}>
        <h3 className="text-sm font-black text-slate-800">زمان نمایش</h3>
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label htmlFor={`${id}-starts`} className={label}>از روز (اختیاری)</label>
            <JalaliDateInput id={`${id}-starts`} className={`${field} ${mark('startsOn')}`} value={draft.startsOn} onChange={value => onChange({ startsOn: value })} />
          </div>
          <div>
            <label htmlFor={`${id}-ends`} className={label}>تا پایان روز (اختیاری)</label>
            <JalaliDateInput id={`${id}-ends`} className={`${field} ${mark('endsOn')}`} value={draft.endsOn} onChange={value => onChange({ endsOn: value })} />
          </div>
        </div>
        <p className={hint}>بی تاریخ یعنی تا وقتی روشن است. اگر دو اعلان از یک نوع هم‌زمان روشن و در بازهٔ خود باشند، سایت آن را نشان می‌دهد که روز آغازش دیرتر است.</p>
        {/* site design piece 10: a bar may count down to the end of its last day */}
        {!popup && (
          <div>
            <label className={`flex min-h-11 items-center gap-2 text-sm text-slate-700 ${mark('countdown')}`}>
              <input type="checkbox" className="h-4 w-4" checked={draft.countdown} onChange={e => onChange({ countdown: e.target.checked })} />
              شمارش معکوس تا پایان روز آخر
            </label>
            <p className={hint}>کنار متن نوار، روز و ساعت و دقیقه‌ای که تا پایان «تا پایان روز» مانده نشان داده می‌شود. روز پایان لازم است.</p>
          </div>
        )}
        {popup && (
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label htmlFor={`${id}-scope`} className={label}>کجا نشان داده شود</label>
              <select id={`${id}-scope`} className={`${field} ${mark('scope')}`} value={draft.scope} onChange={e => onChange({ scope: e.target.value as NoticeScope })}>
                {NOTICE_SCOPES.map(scope => <option key={scope} value={scope}>{NOTICE_SCOPE_TITLES[scope]}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={`${id}-delay`} className={label}>چند ثانیه پس از باز شدن صفحه</label>
              <DecimalInput id={`${id}-delay`} className={`${field} ${mark('delaySeconds')}`} grouped={false} min={NOTICE_DELAY_MIN} max={NOTICE_DELAY_MAX} step={1}
                value={Number.isFinite(draft.delaySeconds) ? draft.delaySeconds : ''} onValueChange={text => onChange({ delaySeconds: text === '' ? Number.NaN : Number(text) })} />
            </div>
          </div>
        )}
        {popup && (
          <p className={hint}>
            {`هر بازدیدکننده پاپ‌آپ را هر ${formatPersianNumber(NOTICE_POPUP_REST_DAYS)} روز یک بار می‌بیند. در سبد خرید، تسویه، صفحهٔ سفارش و حساب کاربری هرگز نمی‌آید، و با دکمهٔ بستن، کلید Esc و زدن بیرون پنجره بسته می‌شود.`}
          </p>
        )}
      </section>
    </>
  );
}
