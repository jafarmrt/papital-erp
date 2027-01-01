import { useState, type FormEvent } from 'react';
import { ChevronDown, LayoutGrid, Plus } from 'lucide-react';
import { useHasPermission } from '../contexts/AuthContext';
import { useCollectionTextsQuery } from '../hooks/queries/useStorefrontCollectionQueries';
import { CollectionTextEditor } from '../components/storefront/collections/CollectionTextEditor';
import { CollectionProductsPanel } from '../components/storefront/collections/CollectionProductsPanel';
import { CollectionRenamePanel, PagesLeft, doneText } from '../components/storefront/collections/CollectionRenamePanel';
import type { CollectionRenameResult } from '../lib/storefront/storefrontCollectionContracts';
import { lookalikeCollection, typedCollections } from '../lib/media/collectionNames';
import { errorMessageOf } from '../utils';
import { formatPersianNumber } from '../utils/persianNumber';
import { PageHeader } from '../components/common/PageHeader';

/**
 * v12 phase 10e (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2): «کالکشن‌های سایت» of the sidebar's «فروشگاه سایت»: each
 * collection of the site with the words the shop writes for it (an introduction, an image, «آشنایی بیشتر»).
 * `site_content.view` sees, `site_content.manage` changes. A collection is a name on the items.
 * Collections in bulk (§12): every collection a live product carries is listed (on the site or not yet), each with its
 * products; with the product card's keys (`products.edit` or `media.manage`) products are added to it or taken out of
 * it several at once, and a new collection is started here by its name and its first products. Piece 12-2: with
 * `site_content.manage` too, a collection is renamed or merged into another (`CollectionRenamePanel`). Piece 12-3: each
 * row says when the collection is kept off the site and its «ترتیب نمایش»; the list follows that order.
 */
export default function StorefrontCollectionsPage() {
  const canManage = useHasPermission('site_content.manage');
  const canEditProducts = useHasPermission('products.edit');
  const canManageMedia = useHasPermission('media.manage');
  const canChangeProducts = canEditProducts || canManageMedia;
  const list = useCollectionTextsQuery();
  const rows = Array.isArray(list.data?.data) ? list.data.data : [];
  const pages = Array.isArray(list.data?.pages) ? list.data.pages : [];
  const blocks = Array.isArray(list.data?.blocks) ? list.data.blocks : [];
  const [open, setOpen] = useState<string | null>(null);
  /** the rows opened so far: a form stays where it is when its row is closed, so what was typed in it is not lost (10e review) */
  const [opened, setOpened] = useState<readonly string[]>([]);
  /** the rows whose form holds edits not yet saved */
  const [unsaved, setUnsaved] = useState<readonly string[]>([]);
  /** the rows whose products are shown (read only once asked for) */
  const [withProducts, setWithProducts] = useState<readonly string[]>([]);
  /** §12: a collection started here that no product carries yet */
  const [fresh, setFresh] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newProblem, setNewProblem] = useState<string | null>(null);
  // piece 12-2: the last rename, kept here because the renamed row leaves the list when it is read again
  const [renamed, setRenamed] = useState<CollectionRenameResult | null>(null);
  const toggle = (name: string) => {
    setOpen(now => (now === name ? null : name));
    setOpened(list => (list.includes(name) ? list : [...list, name]));
  };
  const markUnsaved = (name: string, dirty: boolean) => setUnsaved(list => (dirty === list.includes(name) ? list : dirty ? [...list, name] : list.filter(n => n !== name)));
  const showProducts = (name: string) => setWithProducts(list => (list.includes(name) ? list : [...list, name]));
  const names = rows.map(r => r.name);
  const freshShown = fresh !== null && !names.includes(fresh) ? fresh : null;

  const start = (e: FormEvent) => {
    e.preventDefault();
    const typed = typedCollections(newName);
    if (typed.length !== 1 || /[،,;\n]/.test(newName)) {
      setNewProblem(typed.length === 0 ? 'نام کالکشن را بنویسید.' : 'نام کالکشن نمی‌تواند «،» یا «;» داشته باشد.');
      return;
    }
    const name = typed[0];
    const like = lookalikeCollection(name, names);
    if (like && newProblem === null) {
      setNewProblem(`«${name}» شبیه کالکشن موجود «${like}» است ولی یکی نیست. اگر همان را می‌خواهید آن را از فهرست باز کنید؛ اگر کالکشن جدایی می‌خواهید دوباره «شروع» را بزنید.`);
      return;
    }
    setNewProblem(null);
    setNewName('');
    if (names.includes(name)) {
      setOpen(name);
      setOpened(list => (list.includes(name) ? list : [...list, name]));
      showProducts(name);
      return;
    }
    setFresh(name);
  };

  return (
    <div className="space-y-4">
      <PageHeader icon={LayoutGrid} title="کالکشن‌های سایت" description={(
        <>
          برای هر کالکشن می‌توانید متن معرفی، یک تصویر و پیوند «آشنایی بیشتر» بنویسید؛ این‌ها بالای صفحهٔ همان کالکشن روی سایت می‌آیند. با «نمایش در سایت» کالکشنی را از سایت پنهان می‌کنید و با «ترتیب نمایش» جای آن را در فهرست کالکشن‌های سایت می‌گذارید. خود کالکشن‌ها از محصولات می‌آیند: هر کالکشنی که محصولی دارد این‌جا هست، و صفحهٔ سایتش وقتی پیدا می‌شود که دست‌کم یکی از محصولاتش روی سایت باشد.
          {canChangeProducts ? ' از «محصولات این کالکشن» می‌توانید چند محصول را با هم به کالکشن بیفزایید یا از آن بردارید.' : ''}
          {!canManage && ' شما متن و تصویر را فقط می‌توانید ببینید.'}
        </>
      )} />
      <div className="mx-auto max-w-5xl space-y-4">
        {canChangeProducts && (
          <form onSubmit={start} className="flex flex-wrap items-end gap-2 rounded-2xl border border-dashed border-violet-200 bg-white p-3" aria-label="کالکشن تازه">
            <label className="min-w-0 flex-1 text-xs font-bold text-slate-700">
              <span className="mb-1 block">کالکشن تازه</span>
              <input className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm" value={newName} placeholder="نام کالکشن"
                onChange={(e) => { setNewName(e.target.value); setNewProblem(null); }} />
            </label>
            <button type="submit" className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white">
              <Plus size={14} aria-hidden /> شروع
            </button>
            {newProblem && <p role="alert" className="basis-full text-xs leading-6 text-amber-800">{newProblem}</p>}
          </form>
        )}
        {freshShown && (
          <section className="space-y-3 rounded-2xl border border-violet-200 bg-white p-4" aria-label={`کالکشن تازه ${freshShown}`}>
            <p className="text-sm font-bold text-slate-800">{freshShown} <span className="text-xs font-normal text-slate-500">(تازه؛ با افزودن نخستین محصول ساخته می‌شود)</span></p>
            <CollectionProductsPanel name={freshShown} canChange startAdding onChanged={() => {
              // its first products made it a collection of the list: it is shown there, open, with its products
              setOpen(freshShown);
              setOpened(list => (list.includes(freshShown) ? list : [...list, freshShown]));
              showProducts(freshShown);
            }} />
          </section>
        )}
        {renamed && (
          <section className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3" aria-label="تغییر نام کالکشن">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-emerald-800">{doneText(renamed)}</p>
              <button type="button" className="text-xs font-bold text-emerald-900 underline" onClick={() => setRenamed(null)}>بستن</button>
            </div>
            <PagesLeft pages={renamed.pages} />
          </section>
        )}
        {list.isLoading && <p className="text-xs text-slate-500">در حال خواندن…</p>}
        {list.isError && <p className="text-xs text-rose-700">{errorMessageOf(list.error)}</p>}
        {list.data && rows.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-xs text-slate-500">هنوز هیچ محصولی کالکشن ندارد.</p>}
        {rows.length > 0 && (
          <ul aria-label="کالکشن‌ها" className="space-y-3">
            {rows.map((row) => {
              const shown = open === row.name;
              // what a visitor would see: a text, or an image the library still has
              const shows = row.intro !== '' || (row.imageAssetId !== null && row.imageUsable);
              const total = row.total;
              return (
                <li key={row.name} className="rounded-2xl border border-slate-200 bg-white">
                  <button type="button" aria-expanded={shown} onClick={() => toggle(row.name)} className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-start">
                    <span className="min-w-0 flex-1 truncate text-sm font-bold text-slate-800">{row.name}</span>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${row.count > 0 ? 'bg-slate-100 text-slate-700' : 'bg-amber-50 text-amber-800'}`}>
                      {row.count > 0 ? `${formatPersianNumber(row.count)} کالا روی سایت` : 'اکنون کالایی روی سایت ندارد'}
                    </span>
                    {row.showOnSite === false && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800">پنهان از سایت</span>}
                    {(row.sortOrder ?? 0) > 0 && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">{`ترتیب ${formatPersianNumber(row.sortOrder)}`}</span>}
                    {total > row.count && (
                      <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">{`${formatPersianNumber(total)} محصول در ERP`}</span>
                    )}
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${shows ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                      {shows ? 'متن یا تصویر دارد' : 'بی متن و تصویر'}
                    </span>
                    {unsaved.includes(row.name) && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-800">تغییر ذخیره‌نشده</span>}
                    <ChevronDown className={`h-4 w-4 text-slate-500 transition-transform ${shown ? 'rotate-180' : ''}`} aria-hidden />
                  </button>
                  {opened.includes(row.name) && (
                    <div hidden={!shown} className="space-y-4 border-t border-slate-100 p-4">
                      <CollectionTextEditor row={row} pages={pages} blocks={blocks} canManage={canManage} onDirty={dirty => markUnsaved(row.name, dirty)} />
                      <div className="border-t border-slate-100 pt-4">
                        {withProducts.includes(row.name) ? <CollectionProductsPanel name={row.name} canChange={canChangeProducts} /> : (
                          <button type="button" className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700"
                            onClick={() => showProducts(row.name)}>
                            {`محصولات این کالکشن (${formatPersianNumber(total)})`}
                          </button>
                        )}
                      </div>
                      {canManage && canChangeProducts && total > 0 && (
                        <div className="border-t border-slate-100 pt-4">
                          <CollectionRenamePanel name={row.name} names={names} unsaved={unsaved.includes(row.name)} onDone={(result) => {
                            setRenamed(result);
                            setUnsaved(list => list.filter(n => n !== result.from));
                          }} />
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
