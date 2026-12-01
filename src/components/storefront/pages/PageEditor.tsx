import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, MoreVertical, Plus, Save, Send, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useDeletePageMutation, useMovePageMutation, usePageActionMutation, useSavePageMutation, type PageAction } from '../../../hooks/queries/useStorefrontPageQueries';
import type { MenuLinkOptions } from '../../../lib/storefront/storefrontMenuContracts';
import { PAGE_STATUS_TITLES, type PageDetail } from '../../../lib/storefront/storefrontPageContracts';
import {
  BASE_PAGES, PAGE_SECTIONS_MAX, PAGE_SEO_DESCRIPTION_MAX, PAGE_SEO_TITLE_MAX, PAGE_SLUG_MAX, PAGE_TITLE_MAX, SECTION_BACKGROUND_TITLES, sectionBackgroundChoice, sectionBackgroundChoices,
  PAGE_SECTION_KINDS, SECTION_KIND_TITLES, SHIPPING_SECTION_PAGE, checkedPage, emptySection, type BasePageSlug, type PageSection, type PageValues,
  type SectionBackground, type SectionKind,
} from '../../../lib/storefront/storefrontPageRules';
import { MENU_LOCATION_TITLES, isMenuLocation } from '../../../lib/storefront/storefrontMenuRules';
import { PageAddressMove } from './PageAddressMove';
import { PageKindNote } from './PageKindNote';
import { PageActionConfirm } from './PageActionConfirm';
import { PagePreviewLink } from './PagePreviewLink';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { errorMessageOf } from '../../../utils';
import { LibraryImageField } from './LibraryImageField';
import { SectionFields, type AssetTitles } from './SectionFields';
import { HomeStart, SectionSwitch, homeKinds, ownLook } from '../home/HomeEditorParts';

/**
 * v12 phase 10b (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2): the builder of one page of the site. A page is a list
 * of «بخش»; each is added from the fixed kinds, filled, moved with «بالا» and «پایین» and removed. «ذخیرهٔ پیش‌نویس» never
 * changes the site; «انتشار» puts the saved draft on the site; «برگرداندن به نسخهٔ روی سایت» throws the draft's changes
 * away. The same rules the server checks with (`checkedPage`) run here first, so a problem is named before a save.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'mt-1 text-xs leading-6 text-slate-500';
const card = 'rounded-2xl border border-slate-200 bg-white p-5 space-y-3';
const iconButton = 'rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30';

/** the keys of an object in one order, so two copies of a draft compare by what they hold */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, inner: unknown) => (
  inner && typeof inner === 'object' && !Array.isArray(inner)
    ? Object.fromEntries(Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : inner
));

const baseSlugOf = (detail: PageDetail): BasePageSlug | null => (detail.kind === 'base' ? (BASE_PAGES.find(p => p.slug === detail.slug)?.slug ?? null) : null);

/** a name of its own for every section on the screen, so a section keeps its editor when it is moved (10b review) */
let lastKey = 0;
const newKey = (): string => { lastKey += 1; return `section-${lastKey}`; };

export function PageEditor({ detail, canManage, options, onBack, onDeleted }: {
  detail: PageDetail;
  canManage: boolean;
  options: MenuLinkOptions | undefined;
  onBack: () => void;
  onDeleted: () => void;
}) {
  const id = useId();
  const save = useSavePageMutation(detail.id);
  const act = usePageActionMutation(detail.id);
  const remove = useDeletePageMutation();
  const mover = useMovePageMutation(detail.id);
  const [draft, setDraft] = useState<PageValues>(detail.draft);
  /** one key per section of the draft, in the same order */
  const [keys, setKeys] = useState<string[]>(() => detail.draft.sections.map(newKey));
  /** the server's copy the edits on the screen started from, and its version: every request goes out under this version */
  const [base, setBase] = useState({ draft: detail.draft, version: detail.version, status: detail.status });
  /** this screen itself asked for the change of version that is on its way (a save, «انتشار», «برگرداندن», «برداشتن») */
  const [own, setOwn] = useState(false);
  const [addKind, setAddKind] = useState<SectionKind>('text');
  const [asking, setAsking] = useState<'none' | 'revert' | 'unpublish' | 'delete'>('none');
  const [pickedTitles, setPickedTitles] = useState<Record<number, string>>({});

  const baseSlug = baseSlugOf(detail);
  // v12 phase 10c: a page whose work is in the site's code; here only its title, one text above it and its search words
  const fixed = detail.kind === 'fixed';
  const fixedSlug = fixed ? detail.slug : null;
  // v12 phase 10e: «صفحهٔ اصلی»: its own parts, each of which can be switched off; no address, title or «نیاید» to set
  const home = detail.kind === 'home';
  // site design piece 11: «بستهٔ بخش‌ها»: sections only, with no address, search words or share image; a campaign page draws it
  const block = detail.kind === 'block';
  const blockSlug = block ? detail.slug : null;
  const noun = block ? 'بستهٔ بخش‌ها' : undefined;
  // the editor's own words name what is open: a page, or a block of sections (piece 11 review)
  const thing = block ? 'بسته' : 'صفحه';
  const usedBy = detail.usedBy ?? [];
  const dirty = useMemo(() => canonical(draft) !== canonical(base.draft), [draft, base.draft]);
  const places = Array.isArray(detail.menuPlaces) ? detail.menuPlaces : [];
  const linkedFrom = [...places.map(place => `«${isMenuLocation(place) ? MENU_LOCATION_TITLES[place] : place}»`), ...(detail.linkedFromHome ? ['«صفحهٔ اصلی»'] : []), ...(detail.linkedFromPages ?? [])].join(' و ');
  const outdated = detail.version !== base.version;
  /**
   * The server's copy replaces the screen's when this screen itself moved the page's version, or when nothing here is
   * unsaved. A newer version from someone else, while there are unsaved edits, never overwrites them: the screen says
   * so, sends nothing under the old version, and waits for the colleague to choose.
   */
  const adopt = () => {
    setOwn(false);
    setBase({ draft: detail.draft, version: detail.version, status: detail.status });
    setDraft(detail.draft);
    // new keys: every section's editor starts again from the server's text
    setKeys(detail.draft.sections.map(newKey));
  };
  const adoptEvent = useEffectEvent(() => { if (outdated && (own || !dirty)) adopt(); });
  useEffect(() => { adoptEvent(); }, [detail.version]);
  /** another colleague changed the page while this screen holds unsaved edits */
  const stale = outdated && dirty && !own;

  const problem = useMemo(() => checkedPage(draft, { forPublish: false, baseSlug, fixedSlug, home, blockSlug, noun }).problem, [draft, baseSlug, fixedSlug, home, blockSlug, noun]);
  const notReady = useMemo(() => checkedPage(base.draft, { forPublish: true, baseSlug, fixedSlug, home, blockSlug, noun }).problem, [base.draft, baseSlug, fixedSlug, home, blockSlug, noun]);
  // a move on its way closes the editor like a save: what is typed meanwhile would be lost when its answer is taken (10c review)
  const busy = save.isPending || act.isPending || remove.isPending || mover.isPending;
  const disabled = !canManage || busy;
  const onSite = base.status !== 'draft';

  const assets: AssetTitles = {
    titleOf: assetId => (assetId === null ? '' : (pickedTitles[assetId] ?? detail.assets.find(a => a.assetId === assetId)?.title ?? '')),
    unusable: assetId => assetId !== null && detail.assets.some(a => a.assetId === assetId && !a.usable),
    remember: (assetId, title) => setPickedTitles(titles => ({ ...titles, [assetId]: title })), video: assetId => detail.videos?.find(v => v.assetId === assetId),
  };
  const set = <K extends keyof PageValues>(key: K, value: PageValues[K]) => setDraft(d => ({ ...d, [key]: value }));
  const setSection = (index: number, next: PageSection) => setDraft(d => ({ ...d, sections: d.sections.map((s, i) => (i === index ? next : s)) }));
  const moved = <T,>(list: readonly T[], from: number, to: number): T[] => {
    const next = [...list];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
  };
  // a section and its key always move, come and go together
  const moveSection = (from: number, to: number) => {
    setDraft(d => ({ ...d, sections: moved(d.sections, from, to) }));
    setKeys(k => moved(k, from, to));
  };
  const removeSection = (index: number) => {
    setDraft(d => ({ ...d, sections: d.sections.filter((_, i) => i !== index) }));
    setKeys(k => k.filter((_, i) => i !== index));
  };
  const addSection = (kind: SectionKind) => {
    setDraft(d => ({ ...d, sections: [...d.sections, emptySection(kind)] }));
    setKeys(k => [...k, newKey()]);
  };
  const kinds = fixed ? (['text'] as SectionKind[])
    : home ? homeKinds(draft.sections) : PAGE_SECTION_KINDS.filter(kind => kind !== 'shippingMethods' || (baseSlug === SHIPPING_SECTION_PAGE && !draft.sections.some(s => s.kind === 'shippingMethods')));
  const sectionsMax = fixed ? 1 : PAGE_SECTIONS_MAX;

  // a request started from a button, the form's own submit or a second click runs once (AGENTS.md §6.4)
  const sending = useRef(false);
  const submit = () => {
    if (sending.current || !canManage || !dirty || problem || stale) return;
    sending.current = true;
    setOwn(true);
    save.mutate({ ...draft, version: base.version }, {
      onSuccess: () => toast.success('پیش‌نویس ذخیره شد. سایت تا «انتشار» عوض نمی‌شود.'),
      onError: (err) => { setOwn(false); toast.error(errorMessageOf(err)); },
      onSettled: () => { sending.current = false; },
    });
  };
  const DONE: Readonly<Record<PageAction, string>> = {
    publish: fixed ? 'متن این صفحه روی سایت منتشر شد.' : `${thing} روی سایت منتشر شد.`, revert: 'پیش‌نویس به نسخهٔ روی سایت برگشت.',
    unpublish: fixed ? 'متن این صفحه از روی سایت برداشته شد؛ خود صفحه می‌ماند.' : `${thing} از روی سایت برداشته شد.`,
  };
  // «انتشار», «برگرداندن» and «برداشتن» act on the saved draft, so they wait for a screen with nothing unsaved and
  // always go out under the version this screen has read
  const run = (action: PageAction) => {
    setAsking('none');
    if (sending.current || dirty || outdated) return;
    sending.current = true;
    setOwn(true);
    act.mutate({ action, version: base.version }, {
      onSuccess: (after) => { if (after.version === base.version) setOwn(false); toast.success(DONE[action]); },
      onError: (err) => { setOwn(false); toast.error(errorMessageOf(err)); },
      onSettled: () => { sending.current = false; },
    });
  };
  const removePage = () => {
    setAsking('none');
    if (sending.current || outdated) return;
    sending.current = true;
    remove.mutate({ id: detail.id, version: base.version }, {
      onSuccess: () => { toast.success(`${thing} حذف شد.`); onDeleted(); },
      onError: err => toast.error(errorMessageOf(err)),
      onSettled: () => { sending.current = false; },
    });
  };
  const menu = useRef<HTMLDetailsElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const ask = (what: 'revert' | 'unpublish' | 'delete') => {
    // the menu closes, so it never covers the question it opened
    if (menu.current) menu.current.open = false;
    setAsking(what);
  };
  // the question takes the focus, so a screen reader reads it and the keyboard is on its buttons
  useEffect(() => { if (asking !== 'none') confirmation.current?.focus(); }, [asking]);

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onBack} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700">
          <ArrowRight className="h-4 w-4" />
          همهٔ صفحه‌ها
        </button>
        <h2 className="min-w-0 flex-1 truncate text-base font-black text-slate-800">{detail.title}</h2>
        <span className={`rounded-full px-3 py-1 text-xs font-bold ${base.status === 'published' ? 'bg-emerald-50 text-emerald-800' : base.status === 'changed' ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-700'}`}>
          {PAGE_STATUS_TITLES[base.status]}
        </span>
      </div>

      <fieldset disabled={disabled} className="space-y-5">
        <section aria-label={`مشخصات ${thing}`} className={card}>
          <h3 className="text-sm font-black text-slate-800">{`مشخصات ${thing}`}</h3>
          <PageKindNote kind={detail.kind} slug={detail.slug} usedBy={usedBy} />
          <div className="grid gap-3 md:grid-cols-2">
            <div hidden={home}>
              <label htmlFor={`${id}-title`} className={label}>{block ? 'نام بسته' : 'عنوان صفحه'}</label>
              <input id={`${id}-title`} className={field} maxLength={PAGE_TITLE_MAX} value={draft.title} onChange={e => set('title', e.target.value)} />
            </div>
            <div hidden={fixed || home || block}>
              <label htmlFor={`${id}-slug`} className={label}>نشانی لاتین</label>
              <input id={`${id}-slug`} dir="ltr" className={field} maxLength={PAGE_SLUG_MAX} value={draft.slug} disabled={detail.kind !== 'custom' || onSite} onChange={e => set('slug', e.target.value)} />
              {canManage && detail.kind === 'custom' && onSite && (
                <PageAddressMove
                  move={mover} slug={base.draft.slug} version={base.version} onMoved={() => setOwn(true)} onFailed={() => setOwn(false)}
                  blocked={dirty ? 'نخست پیش‌نویس را ذخیره کنید یا تغییرها را برگردانید.' : outdated ? `نسخهٔ تازهٔ این ${thing} هنوز خوانده نشده است.` : ''}
                />
              )}
              <p className={hint}>
                {detail.kind === 'base' ? 'نشانی صفحه‌های پایهٔ سایت عوض نمی‌شود.'
                  : onSite ? (canManage ? 'این صفحه روی سایت است؛ نشانی آن با «تغییر نشانی» عوض می‌شود تا نشانی کنونی به نشانی تازه منتقل شود.' : 'این صفحه روی سایت است.')
                    : 'حرف کوچک انگلیسی، رقم و خط تیره، مانند our-story.'}
              </p>
            </div>
            <div hidden={block}>
              <label htmlFor={`${id}-seo-title`} className={label}>عنوان جست‌وجو (اختیاری)</label>
              <input id={`${id}-seo-title`} className={field} maxLength={PAGE_SEO_TITLE_MAX} value={draft.seoTitle} onChange={e => set('seoTitle', e.target.value)} />
              <p className={hint}>{home ? 'اگر خالی بماند، عنوان خود سایت در نتیجهٔ موتور جست‌وجو می‌آید.' : 'اگر خالی بماند، عنوان صفحه در نتیجهٔ موتور جست‌وجو می‌آید.'}</p>
            </div>
            <div hidden={block}>
              <label htmlFor={`${id}-seo-description`} className={label}>توضیح جست‌وجو (اختیاری)</label>
              <input id={`${id}-seo-description`} className={field} maxLength={PAGE_SEO_DESCRIPTION_MAX} value={draft.seoDescription} onChange={e => set('seoDescription', e.target.value)} />
            </div>
          </div>
          {!fixed && !home && !block && (
            <label className="inline-flex items-center gap-2 text-sm font-bold text-slate-700">
              <input type="checkbox" checked={draft.noindex} onChange={e => set('noindex', e.target.checked)} />
              این صفحه در موتور جست‌وجو نیاید
            </label>
          )}
          {!fixed && !block && <LibraryImageField label="تصویر اشتراک‌گذاری (اختیاری)" value={draft.shareImageAssetId} title={assets.titleOf(draft.shareImageAssetId)}
            unusable={assets.unusable(draft.shareImageAssetId)}
            onChange={(assetId, title) => { if (assetId !== null) assets.remember(assetId, title); set('shareImageAssetId', assetId); }} />}
        </section>

        <section aria-label={fixed ? 'متن بالای صفحه' : `بخش‌های ${thing}`} className="space-y-3">
          <h3 className="text-sm font-black text-slate-800">{fixed ? 'متن بالای صفحه (اختیاری)' : `بخش‌های ${thing}`}</h3>
          {home && canManage && draft.sections.length === 0 && <HomeStart onStart={(sections) => { setDraft(d => ({ ...d, sections })); setKeys(sections.map(newKey)); }} />}
          {draft.sections.length === 0 && !(home && canManage) && <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-xs text-slate-500">{home ? 'پیش‌نویس صفحهٔ اصلی بخشی ندارد.' : fixed ? 'این صفحه متنی بالای خود ندارد. اگر می‌خواهید، از پایین یک متن بیفزایید.' : `این ${thing} هنوز بخشی ندارد. نخستین بخش را از پایین بیفزایید.`}</p>}
          <ol className="space-y-3">
            {draft.sections.map((section, index) => {
              const name = fixed ? 'متن بالای صفحه' : `بخش ${formatPersianNumber(index + 1)}، ${SECTION_KIND_TITLES[section.kind]}`;
              return (
                <li key={keys[index] ?? index} aria-label={name} className={`${card} ${problem?.section === index ? 'border-rose-400' : ''}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 text-sm font-black text-slate-800">{name}</p>
                    {home && <SectionSwitch name={name} hidden={section.hidden === true} onChange={hidden => setSection(index, hidden ? { ...section, hidden: true } : (({ hidden: _off, ...shown }) => shown as PageSection)(section))} />}
                    {!fixed && !ownLook(section) && <label htmlFor={`${id}-background-${index}`} className="text-xs font-bold text-slate-700">زمینه</label>}
                    <select hidden={fixed || ownLook(section)} id={`${id}-background-${index}`} className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs" value={sectionBackgroundChoice(section.background, section.kind)}
                      onChange={e => setSection(index, { ...section, background: e.target.value as SectionBackground })}>
                      {sectionBackgroundChoices(section.kind).map(background => <option key={background} value={background}>{SECTION_BACKGROUND_TITLES[background]}</option>)}
                    </select>
                    <button type="button" hidden={fixed} className={iconButton} disabled={index === 0} aria-label={`${name}: بالا`} onClick={() => moveSection(index, index - 1)}><ArrowUp className="h-4 w-4" /></button>
                    <button type="button" hidden={fixed} className={iconButton} disabled={index === draft.sections.length - 1} aria-label={`${name}: پایین`} onClick={() => moveSection(index, index + 1)}><ArrowDown className="h-4 w-4" /></button>
                    <button type="button" className={`${iconButton} text-rose-600`} aria-label={`حذف ${name}`} onClick={() => removeSection(index)}><Trash2 className="h-4 w-4" /></button>
                  </div>
                  <SectionFields section={section} name={`بخش ${formatPersianNumber(index + 1)}`} disabled={disabled} assets={assets} options={options} onChange={next => setSection(index, next)} />
                </li>
              );
            })}
          </ol>
          {canManage && !(fixed && draft.sections.length >= 1) && (
            <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-slate-200 bg-white p-3">
              <div>
                <label htmlFor={`${id}-add`} className={label}>بخش تازه</label>
                <select id={`${id}-add`} className={field} value={kinds.includes(addKind) ? addKind : kinds[0]} onChange={e => setAddKind(e.target.value as SectionKind)}>
                  {kinds.map(kind => <option key={kind} value={kind}>{SECTION_KIND_TITLES[kind]}</option>)}
                </select>
              </div>
              <button type="button" disabled={draft.sections.length >= sectionsMax}
                onClick={() => addSection(kinds.includes(addKind) ? addKind : kinds[0])}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 disabled:opacity-40">
                <Plus className="h-4 w-4" />
                افزودن بخش
              </button>
            </div>
          )}
        </section>
      </fieldset>

      {stale && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="min-w-0 flex-1">{`همکار دیگری این ${thing} را در همین فاصله عوض کرده است. تغییرهای شما ذخیره نشده و روی نسخهٔ پیشین است.`}</p>
          <button type="button" onClick={adopt} className="rounded-lg bg-amber-800 px-3 py-1.5 font-bold text-white">خواندن نسخهٔ تازه و دور ریختن تغییرهای من</button>
        </div>
      )}
      {problem && <p role="alert" className="text-xs text-rose-700">{problem.section >= 0 ? `بخش ${formatPersianNumber(problem.section + 1)}: ${problem.message}` : problem.message}</p>}
      {canManage && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy || !dirty || Boolean(problem) || stale} className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              <Save className="h-4 w-4" />
              {save.isPending ? 'در حال ذخیره…' : 'ذخیرهٔ پیش‌نویس'}
            </button>
            <button type="button" disabled={busy || dirty || outdated || base.status === 'published' || Boolean(notReady)} onClick={() => run('publish')}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              <Send className="h-4 w-4" />
              انتشار روی سایت
            </button>
            <details ref={menu} className="relative">
              <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700" aria-label={`کارهای دیگر این ${thing}`}>
                <MoreVertical className="h-4 w-4" />
                کارهای دیگر
              </summary>
              <div className="absolute end-0 z-10 mt-1 w-64 space-y-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
                <button type="button" disabled={busy || dirty || outdated || base.status !== 'changed'} onClick={() => ask('revert')} className="block w-full rounded-lg px-3 py-2 text-start text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40">برگرداندن به نسخهٔ روی سایت</button>
                <button type="button" disabled={busy || dirty || outdated || !onSite} onClick={() => ask('unpublish')} className="block w-full rounded-lg px-3 py-2 text-start text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40">برداشتن از روی سایت</button>
                {(detail.kind === 'custom' || block) && (
                  <button type="button" disabled={busy || outdated || usedBy.length > 0} onClick={() => ask('delete')} title={usedBy.length > 0 ? 'بسته‌ای که در صفحهٔ ویژه یا کالکشنی به کار رفته حذف نمی‌شود.' : undefined}
                    className="block w-full rounded-lg px-3 py-2 text-start text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-40">{block ? 'حذف بسته' : 'حذف صفحه'}</button>
                )}
              </div>
            </details>
          </div>
          {/* v12 phase 10c: a one-hour link on the site to the saved draft, to see it as a visitor would before «انتشار» */}
          {!fixed && <PagePreviewLink pageId={detail.id} blocked={dirty ? 'پیش‌نمایش پیش‌نویس ذخیره‌شده را نشان می‌دهد؛ نخست ذخیره کنید.' : outdated ? `نسخهٔ تازهٔ این ${thing} هنوز خوانده نشده است.` : ''} />}
          {dirty && <p className="text-xs text-slate-500">{`تغییرهای این ${thing} هنوز ذخیره نشده‌اند؛ «انتشار»، «برگرداندن» و «برداشتن از روی سایت» پس از ذخیرهٔ پیش‌نویس روشن می‌شوند.`}</p>}
          {!dirty && base.status !== 'published' && notReady && (
            <p className="text-xs text-amber-800">{`برای انتشار: ${notReady.section >= 0 ? `بخش ${formatPersianNumber(notReady.section + 1)}، ` : ''}${notReady.message.replace(/^بخش [۰-۹]+: /, '')}`}</p>
          )}
          {asking !== 'none' && (
            <PageActionConfirm ref={confirmation} asking={asking} kind={detail.kind} dirty={dirty} linkedFrom={linkedFrom} linkedCollections={detail.linkedCollections ?? []} usedBy={usedBy} busy={busy}
              onYes={() => (asking === 'delete' ? removePage() : run(asking))} onNo={() => setAsking('none')} />
          )}
        </div>
      )}
    </form>
  );
}
