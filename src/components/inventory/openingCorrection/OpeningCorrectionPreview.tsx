import type { OpeningCorrectionPreview as Preview } from '../../../lib/documents/openingCorrection';
import type { RialDisplay } from '../../../lib/rialDisplay';
import { formatPersianNumber } from '../../../utils';

const direction = (amount: number) => (amount < 0 ? 'کم می‌شود' : 'زیاد می‌شود');

/** What the correction will do, in the words of the user; the server worked it out with the rules of the record itself */
export function OpeningCorrectionPreview({ preview, unit, rial }: { preview: Preview; unit: string; rial: RialDisplay }) {
  const inRials = (amount: number) => `${rial.number(Math.abs(amount))} ${rial.label}`;
  return (
    <section aria-label="اثر این اصلاح" className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 text-xs leading-6 text-slate-700">
      <h4 className="font-black text-indigo-900 mb-1">این اصلاح چه چیزی را عوض می‌کند</h4>
      <ul className="list-disc pr-5 space-y-0.5">
        {preview.averageBefore !== preview.averageAfter && (
          <li>میانگین بها از {rial.number(preview.averageBefore)} به <strong>{rial.number(preview.averageAfter)} {rial.label}</strong> می‌رسد ({formatPersianNumber(preview.stockQuantity)} {unit} در انبار).</li>
        )}
        {preview.stockRial !== 0 && <li>ارزش کالای مانده در انبار <strong>{inRials(preview.stockRial)}</strong> {direction(preview.stockRial)}.</li>}
        {preview.used.map(part => (
          <li key={part.title}>سهم کالای رفته از انبار، در {part.title}: <strong>{inRials(part.amount)}</strong> {direction(part.amount)}.</li>
        ))}
        <li>حساب سرمایهٔ افتتاحیه <strong>{inRials(preview.goodsRial)}</strong> {direction(preview.goodsRial)}. بدهی یا طلب هیچ تأمین‌کننده‌ای عوض نمی‌شود.</li>
      </ul>
    </section>
  );
}
