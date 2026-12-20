import { useState, type FormEvent } from 'react';
import { PenLine } from 'lucide-react';
import toast from 'react-hot-toast';
import { useCollectionRenamePlanMutation, useRenameCollectionMutation } from '../../../hooks/queries/useStorefrontCollectionQueries';
import type { CollectionRenamePlan, CollectionRenameResult } from '../../../lib/storefront/storefrontCollectionContracts';
import { MENU_LOCATION_TITLES, type MenuLocation } from '../../../lib/storefront/storefrontMenuRules';
import { lookalikeCollection } from '../../../lib/media/collectionNames';
import { errorMessageOf } from '../../../utils';
import { formatPersianNumber } from '../../../utils/persianNumber';

/**
 * Collections in bulk, piece 12-2 (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12.3): rename a collection, or merge it into
 * one that already exists. The new name is checked first: the screen shows what will change (products, sales, «صفحه‌های
 * ویژه», buyer groups, menus, the collection's words, the old address) and the pages whose sections still name the old
 * collection, which the owner changes by hand; only then is the rename sent.
 */
const button = 'inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50';
const menuTitle = (location: string) => MENU_LOCATION_TITLES[location as MenuLocation] ?? location;
// a caller without the shop's view key gets the rows without titles: only how many
const titles = (rows: Array<{ title: string }>) => (rows.every(r => r.title) ? rows.map(r => `«${r.title}»`).join('، ') : formatPersianNumber(rows.length));

function PlanLines({ plan }: { plan: CollectionRenamePlan }) {
  const n = formatPersianNumber;
  const lines = [
    `${n(plan.products)} محصول نام «${plan.to}» را می‌گیرند.`,
    plan.merging ? `کالکشن «${plan.to}» از پیش هست: دو کالکشن یکی می‌شوند.` : '',
    plan.sales.length ? `حراج: ${titles(plan.sales)}` : '',
    plan.campaigns.length ? `صفحهٔ ویژه: ${titles(plan.campaigns)}` : '',
    plan.groups.length ? `گروه خریداران: ${titles(plan.groups)}` : '',
    plan.menus.length ? `پیوند منو در ${plan.menus.map(menuTitle).join('، ')}` : '',
    plan.words === 'move' ? (plan.merging ? 'متن و تصویر کالکشن با نام تازه می‌ماند.' : 'متن و تصویر کالکشن، و «نمایش در سایت» و «ترتیب نمایش» آن، با نام تازه می‌ماند.') : '',
    // piece 12-3: where the collection stands on the site after the change
    !plan.merging && plan.fromHidden ? `کالکشن «${plan.from}» از سایت پنهان است و با نام تازه هم پنهان می‌ماند.` : '',
    plan.merging && plan.toHidden ? `کالکشن «${plan.to}» از سایت پنهان است: پس از یکی شدن، نام این ${n(plan.products)} محصول هم روی سایت نمی‌آید.` : '',
    plan.merging && plan.fromHidden && !plan.toHidden ? `کالکشن «${plan.from}» از سایت پنهان بود؛ «${plan.to}» روی سایت می‌ماند و این محصولات هم با نام آن دیده می‌شوند.` : '',
    plan.shopKeyNeeded ? `پس از این کار، حراج‌ها، صفحه‌های ویژه و گروه‌های خریدارانی که نام «${plan.from}» یا «${plan.to}» را دارند همهٔ محصولات «${plan.to}» را در بر می‌گیرند.` : '',
    plan.words === 'keep-both' ? `کالکشن «${plan.to}» متن و تصویر خودش را دارد؛ متن «${plan.from}» جدا و بی‌محصول در فهرست می‌ماند.` : '',
    plan.merging ? `«نمایش در سایت» و «ترتیب نمایش» همان کالکشن «${plan.to}» می‌ماند.` : '',
    plan.redirects ? 'نشانی قدیمی صفحهٔ کالکشن در سایت به نشانی تازه می‌رود.' : 'نشانی قدیمی این کالکشن را نمی‌توان به نشانی تازه برگرداند.',
  ].filter(Boolean);
  return (
    <ul className="list-disc space-y-1 ps-5 text-xs leading-6 text-slate-700">
      {lines.map(line => <li key={line}>{line}</li>)}
    </ul>
  );
}

export function PagesLeft({ pages }: { pages: CollectionRenamePlan['pages'] }) {
  if (pages.length === 0) return null;
  return (
    <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-900">
      {`این صفحه‌ها در بخش‌هایشان نام کالکشن قدیم را دارند و خودکار عوض نمی‌شوند؛ پس از تغییر نام، در «صفحه‌های سایت» بازشان کنید و کالکشن تازه را برگزینید: ${pages.map(p => `«${p.title}»`).join('، ')}`}
    </p>
  );
}

export const doneText = (r: CollectionRenameResult) => (r.merged
  ? `کالکشن «${r.from}» در «${r.to}» یکی شد (${formatPersianNumber(r.products)} محصول).`
  : `نام کالکشن «${r.from}» به «${r.to}» تغییر کرد (${formatPersianNumber(r.products)} محصول).`);

/**
 * `onDone` hands the result to the page: the list is read again after a rename, and the old name's row (with this panel)
 * leaves it, so the page keeps the message and the pages left by hand
 */
export function CollectionRenamePanel({ name, names, onDone, unsaved = false }: {
  name: string; names: readonly string[]; onDone: (result: CollectionRenameResult) => void;
  /** the collection's words have changes not saved: the row leaves the list after a rename and they would be lost */
  unsaved?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const plan = useCollectionRenamePlanMutation();
  const rename = useRenameCollectionMutation();
  // a plan checked before the words changed no longer says what happens to them: each change of the words starts a new
  // round, and only a plan checked in this round is shown (the panel stays mounted, so a rename on its way still ends here)
  const [round, setRound] = useState(0);
  const [checkedIn, setCheckedIn] = useState(-1);
  const [wasUnsaved, setWasUnsaved] = useState(unsaved);
  if (wasUnsaved !== unsaved) {
    setWasUnsaved(unsaved);
    setRound(r => r + 1);
  }
  const shown = checkedIn === round && plan.data && plan.data.to === to.replace(/\s+/g, ' ').trim() ? plan.data : null;
  const like = lookalikeCollection(to.replace(/\s+/g, ' ').trim(), names.filter(n => n !== name));

  const check = (e: FormEvent) => {
    e.preventDefault();
    setCheckedIn(round);
    plan.mutate({ from: name, to }, { onError: (error) => { toast.error(errorMessageOf(error)); } });
  };
  const send = () => {
    rename.mutate({ from: name, to }, {
      onSuccess: (result) => {
        toast.success(doneText(result));
        onDone(result);
      },
      onError: (error) => { toast.error(errorMessageOf(error)); },
    });
  };

  if (unsaved && !rename.isPending) {
    return <p className="text-xs leading-6 text-amber-800">برای تغییر نام، نخست متن این کالکشن را ذخیره کنید (یا صفحه را دوباره باز کنید تا تغییرهای ذخیره‌نشده کنار بروند).</p>;
  }
  if (!open) {
    return (
      <button type="button" className={`${button} border border-slate-200 bg-white text-slate-700`} onClick={() => setOpen(true)}>
        <PenLine size={14} aria-hidden /> تغییر نام یا یکی کردن با کالکشن دیگر
      </button>
    );
  }
  return (
    <form onSubmit={check} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3" aria-label={`تغییر نام کالکشن ${name}`}>
      <label className="block text-xs font-bold text-slate-700">
        <span className="mb-1 block">{`نام تازهٔ «${name}» (نام کالکشنی موجود: یکی کردن با آن)`}</span>
        <input className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm" value={to} list={`rename-names-${name}`}
          onChange={e => setTo(e.target.value)} />
        <datalist id={`rename-names-${name}`}>{names.filter(n => n !== name).map(n => <option key={n} value={n} />)}</datalist>
      </label>
      {like && <p className="text-xs leading-6 text-amber-800">{`«${to.trim()}» شبیه کالکشن موجود «${like}» است ولی یکی نیست؛ برای یکی کردن، همان «${like}» را بنویسید.`}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={`${button} border border-violet-200 bg-violet-50 text-violet-800`} disabled={!to.trim() || plan.isPending}>بررسی پیش از تغییر</button>
        <button type="button" className={`${button} border border-slate-200 bg-white text-slate-700`} onClick={() => { setOpen(false); setTo(''); plan.reset(); }}>انصراف</button>
      </div>
      {rename.isPending && <p className="text-xs font-bold text-violet-800">در حال تغییر نام…</p>}
      {shown && (
        <div className="space-y-2 rounded-xl border border-violet-100 bg-white p-3">
          <PlanLines plan={shown} />
          <PagesLeft pages={shown.pages} />
          {shown.shopKeyMissing && (
            <p role="alert" className="text-xs leading-6 text-rose-800">این کار حراج، صفحهٔ ویژه یا گروه خریداران را گسترده‌تر می‌کند و کلید «مدیریت فروشگاه سایت» را هم می‌خواهد؛ از کسی که آن را دارد بخواهید.</p>
          )}
          <button type="button" className={`${button} bg-violet-600 text-white`} disabled={rename.isPending || shown.shopKeyMissing} onClick={send}>
            {shown.merging ? `یکی کردن با «${shown.to}»` : `تغییر نام به «${shown.to}»`}
          </button>
        </div>
      )}
    </form>
  );
}
