import { useRef } from 'react';
import { Heart } from 'lucide-react';
import toast from 'react-hot-toast';
import { useWishlistOnSiteMutation } from '../../hooks/queries/useStorefrontQueries';
import { errorMessageOf } from '../../utils';

/**
 * v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌ها روی سایت باشد», above «کالاهای سایت»,
 * whose rows count how many buyer accounts keep each product. The switch is sent the state it should take, and a second
 * click while it is on its way does nothing.
 */
export function WishlistOnSite({ enabled, canManage }: { enabled: boolean; canManage: boolean }) {
  const change = useWishlistOnSiteMutation();
  const sending = useRef(false);
  const set = (next: boolean) => {
    if (sending.current) return;
    sending.current = true;
    change.mutate(next, {
      onSuccess: now => toast.success(now.enabled ? 'علاقه‌مندی‌ها روی سایت روشن شد.' : 'علاقه‌مندی‌ها روی سایت خاموش شد.'),
      onError: err => toast.error(errorMessageOf(err)),
      onSettled: () => { sending.current = false; },
    });
  };
  return (
    <div aria-label="علاقه‌مندی‌ها روی سایت" role="group" className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
        <input type="checkbox" checked={enabled} disabled={!canManage || change.isPending} onChange={e => set(e.target.checked)} />
        <Heart className="w-4 h-4 text-violet-600" aria-hidden />
        علاقه‌مندی‌ها و «اخیراً دیده‌اید» روی سایت باشد
      </label>
      <p className="text-xs leading-6 text-slate-500">
        {enabled
          ? 'خریدارانی که حساب دارند با دکمهٔ قلب کالاها را در «علاقه‌مندی‌های من» نگه می‌دارند، و هر بازدیدکننده کالاهایی را که اخیراً دیده پایین صفحهٔ محصول می‌بیند. ستون «علاقه‌مندی» می‌گوید هر کالا را چند حساب نگه داشته‌اند؛ فهرست هیچ خریداری این‌جا دیده نمی‌شود.'
          : 'تا این کلید خاموش است، سایت دکمهٔ قلب، «علاقه‌مندی‌های من» و «اخیراً دیده‌اید» را نشان نمی‌دهد.'}
      </p>
    </div>
  );
}
