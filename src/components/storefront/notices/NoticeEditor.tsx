import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight, Save, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useDeleteNoticeMutation, useNoticeEnabledMutation, useSaveNoticeMutation } from '../../../hooks/queries/useStorefrontNoticeQueries';
import type { NoticeDetail } from '../../../lib/storefront/storefrontNoticeContracts';
import { NOTICE_KIND_TITLES, NOTICE_STATE_TITLES, checkedNotice, noticeName, type NoticeValues } from '../../../lib/storefront/storefrontNoticeRules';
import { errorMessageOf } from '../../../utils';
import { NoticeFields } from './NoticeFields';

/**
 * v12 phase 10g (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): the editor of one notice of the site (a «نوار
 * اعلان» or a «پاپ‌آپ»): its words, where it leads, its days, and the switch that turns it on. The rules the server
 * checks with (`checkedNotice`) run here first. A notice that is on changes on the site as soon as it is saved, so the
 * screen says so; the switch and the removal work on what is saved, under the notice's version.
 */
const same = (a: NoticeValues, b: NoticeValues): boolean => JSON.stringify(a) === JSON.stringify(b);

export function NoticeEditor({ detail, canManage, onBack, onDeleted }: { detail: NoticeDetail; canManage: boolean; onBack: () => void; onDeleted: () => void }) {
  const id = useId();
  const save = useSaveNoticeMutation(detail.id);
  const turn = useNoticeEnabledMutation(detail.id);
  const remove = useDeleteNoticeMutation();
  const [draft, setDraft] = useState<NoticeValues>(detail.notice);
  /** the server's copy the edits on the screen started from, and its version: every request goes out under this version */
  const [base, setBase] = useState({ notice: detail.notice, version: detail.version, enabled: detail.enabled });
  /** this screen itself asked for the change of version that is on its way */
  const [own, setOwn] = useState(false);
  const [asking, setAsking] = useState(false);
  /** the title of an image picked on this screen (the server's answer has the title of the saved one) */
  const [pickedTitle, setPickedTitle] = useState('');

  const dirty = useMemo(() => !same(draft, base.notice), [draft, base.notice]);
  const outdated = detail.version !== base.version;
  // the server's copy replaces the screen's when this screen moved the version itself or nothing here is unsaved; a
  // colleague's newer version never overwrites unsaved edits (as in the page builder)
  const adopt = () => {
    setOwn(false);
    setBase({ notice: detail.notice, version: detail.version, enabled: detail.enabled });
    setDraft(detail.notice);
  };
  const adoptEvent = useEffectEvent(() => { if (outdated && (own || !dirty)) adopt(); });
  useEffect(() => { adoptEvent(); }, [detail.version, dirty]);
  const stale = outdated && dirty && !own;

  const popup = draft.kind === 'popup';
  const kindTitle = NOTICE_KIND_TITLES[draft.kind] ?? '';
  const problem = useMemo(() => checkedNotice(draft, { forSite: base.enabled }).problem, [draft, base.enabled]);
  /** why the saved notice cannot be turned on yet */
  const notReady = useMemo(() => checkedNotice(base.notice, { forSite: true }).problem, [base.notice]);
  const busy = save.isPending || turn.isPending || remove.isPending;

  // a request started from a button, the form's own submit or a second click runs once (AGENTS.md §6.4)
  const sending = useRef(false);
  const submit = () => {
    if (sending.current || !canManage || !dirty || problem || stale) return;
    sending.current = true;
    setOwn(true);
    save.mutate({ ...draft, version: base.version }, {
      onSuccess: () => toast.success(base.enabled ? 'اعلان ذخیره شد و روی سایت هم عوض شد.' : 'اعلان ذخیره شد.'),
      onError: (err) => { setOwn(false); toast.error(errorMessageOf(err)); },
      onSettled: () => { sending.current = false; },
    });
  };
  const setEnabled = (enabled: boolean) => {
    if (sending.current || dirty || outdated) return;
    sending.current = true;
    setOwn(true);
    turn.mutate({ enabled, version: base.version }, {
      onSuccess: (after) => {
        if (after.version === base.version) setOwn(false);
        toast.success(after.enabled ? 'اعلان روشن شد.' : 'اعلان خاموش شد.');
      },
      onError: (err) => { setOwn(false); toast.error(errorMessageOf(err)); },
      onSettled: () => { sending.current = false; },
    });
  };
  const removeNotice = () => {
    setAsking(false);
    if (sending.current || outdated) return;
    sending.current = true;
    remove.mutate({ id: detail.id, version: base.version }, {
      onSuccess: () => { toast.success('اعلان حذف شد.'); onDeleted(); },
      onError: err => toast.error(errorMessageOf(err)),
      onSettled: () => { sending.current = false; },
    });
  };
  const confirmation = useRef<HTMLDivElement>(null);
  useEffect(() => { if (asking) confirmation.current?.focus(); }, [asking]);

  // what the switch's line says: why it cannot be turned on, or where the notice stands today
  const standing = dirty ? 'نخست اعلان را ذخیره کنید.'
    : !base.enabled && notReady ? notReady.message
      : !base.enabled ? 'تا این کلید خاموش است، سایت این اعلان را نشان نمی‌دهد.'
        : detail.state === 'held' || (detail.state === 'live' && popup && draft.discountCode !== '' && !detail.codeLive) ? 'روشن است، ولی کد تخفیف آن اکنون قابل استفاده نیست؛ تا کد زنده نشود هیچ پاپ‌آپی روی سایت نمی‌آید.'
          : detail.state === 'live' ? 'اکنون روی سایت است.'
          : detail.state === 'waiting' ? 'روشن است و از روز آغازش روی سایت می‌آید.'
            : detail.state === 'ended' ? 'روشن است، ولی روز پایانش گذشته است و روی سایت نیست.'
              : `روشن است، ولی سایت اکنون ${kindTitle} دیگری را نشان می‌دهد که روز آغازش دیرتر است.`;

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onBack} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700">
          <ArrowRight className="h-4 w-4" />
          همهٔ اعلان‌ها
        </button>
        <h2 className="min-w-0 flex-1 truncate text-base font-black text-slate-800">{`${kindTitle}: ${noticeName(base.notice)}`}</h2>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700">{NOTICE_STATE_TITLES[detail.state] ?? ''}</span>
      </div>
      <fieldset disabled={!canManage || busy} className="space-y-5">
        <NoticeFields id={id} draft={draft} problemField={problem?.field ?? null} imageTitle={draft.imageAssetId === detail.notice.imageAssetId ? detail.imageTitle : pickedTitle}
          imageUnusable={draft.imageAssetId !== null && draft.imageAssetId === detail.notice.imageAssetId && !detail.imageUsable}
          onChange={patch => setDraft(d => ({ ...d, ...patch }))} onImageTitle={setPickedTitle} />
      </fieldset>
      {stale && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <p className="min-w-0 flex-1">همکار دیگری این اعلان را در همین فاصله عوض کرده است. تغییرهای شما ذخیره نشده و روی نسخهٔ پیشین است.</p>
          <button type="button" onClick={adopt} className="rounded-lg bg-amber-800 px-3 py-1.5 font-bold text-white">خواندن نسخهٔ تازه و دور ریختن تغییرهای من</button>
        </div>
      )}
      {problem && <p role="alert" className="text-xs text-rose-700">{problem.message}</p>}
      {canManage && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy || !dirty || Boolean(problem) || stale} className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              <Save className="h-4 w-4" />
              {save.isPending ? 'در حال ذخیره…' : 'ذخیرهٔ اعلان'}
            </button>
            <button type="button" disabled={busy || outdated} onClick={() => setAsking(true)} className="inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-bold text-rose-700 disabled:opacity-50">
              <Trash2 className="h-4 w-4" />
              حذف اعلان
            </button>
          </div>
          {base.enabled && dirty && <p className="text-xs text-amber-800">این اعلان روشن است؛ با «ذخیرهٔ اعلان» روی سایت هم عوض می‌شود.</p>}
          <section aria-label="اعلان روی سایت" className="space-y-1 rounded-2xl border border-slate-200 bg-white p-4">
            <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <input type="checkbox" checked={base.enabled} disabled={busy || dirty || outdated || (!base.enabled && Boolean(notReady))} onChange={e => setEnabled(e.target.checked)} />
              این اعلان روشن باشد
            </label>
            <p className="text-xs leading-6 text-slate-500">{standing}</p>
          </section>
          {asking && (
            <div ref={confirmation} tabIndex={-1} role="group" aria-label="تأیید حذف اعلان" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="min-w-0 flex-1">{`این اعلان حذف می‌شود${base.enabled ? ' و از روی سایت هم برداشته می‌شود' : ''}.${dirty ? ' تغییرهای ذخیره‌نشدهٔ آن هم از میان می‌رود.' : ''}`}</p>
              <button type="button" disabled={busy} onClick={removeNotice} className="rounded-lg bg-amber-800 px-3 py-1.5 font-bold text-white disabled:opacity-50">بله، حذف شود</button>
              <button type="button" onClick={() => setAsking(false)} className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 font-bold">انصراف</button>
            </div>
          )}
        </div>
      )}
    </form>
  );
}
