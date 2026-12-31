import { useId, useState } from 'react';
import { DocPrintModal } from '../print/DocPrintModal';
import { formatPersianCode, formatPersianDate, formatPersianNumber } from '../../utils';
import { CodeText } from '../common/CodeText';
import { EnteredQuantity } from '../common/UnitChoice';
import { useHasAnyPermission } from '../../contexts/AuthContext';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import type { InventoryDocumentDetail } from '../../hooks/inventoryAudit/useInventoryAuditQueries';
import { useItemSalePricesQuery } from '../../hooks/queries/useStockWindowQueries';
import { priceInList } from '../../lib/items/pricingPage';
import { READ_PERMISSIONS } from '../../lib/recordReadPermissions';

/** The choice of a print without prices */
const NO_PRICES = '';

/**
 * v9.0.80 (TD-489): نسخه چاپی حواله انتقال بین انبارها (قالب یکدست DocPrintModal)
 * v12 (request 10): with the sale price of each item, from the price list the user picks, to take to an event; a user who may
 * not read the sale prices gets the print without them.
 */
export function TransferDocumentPrint({ doc, onClose }: { doc: InventoryDocumentDetail; onClose: () => void }) {
  const listId = useId();
  const rial = useRialDisplay();
  const ref = formatPersianCode(doc.ref_number || doc.refNumber || '');
  const lines = doc.items ?? [];
  const mayPrice = useHasAnyPermission(READ_PERMISSIONS.itemSalePrices);
  const sale = useItemSalePricesQuery(lines.flatMap(line => (line.item_id ? [line.item_id] : [])), mayPrice);
  const [chosen, setChosen] = useState<string | null>(null);
  const lists = sale.data?.strategies ?? [];
  const all = sale.data?.prices ?? {};
  // the first list that has a price for one of these goods, until the user picks another
  const priceList = chosen ?? lists.find(title => lines.some(line => priceInList(all, line.item_id, title))) ?? lists[0] ?? NO_PRICES;
  const prices = priceList === NO_PRICES ? undefined : all;
  const unpriced = prices ? lines.filter(line => !priceInList(prices, line.item_id, priceList)).length : 0;
  return (
    <DocPrintModal
      isOpen
      onClose={onClose}
      title="حواله انتقال بین انبارها"
      subtitle={`شماره ${ref}`}
      meta={[
        { label: 'شماره حواله', value: ref },
        { label: 'تاریخ انتقال', value: formatPersianDate(doc.date) },
        { label: 'انبار مبدأ', value: doc.sourceLocation || '-' },
        { label: 'انبار مقصد', value: doc.destinationLocation || '-' },
        { label: 'صادرکننده', value: doc.user || '-' },
        { label: 'تعداد ردیف', value: formatPersianNumber(lines.length, 0) },
      ]}
      footerNote={doc.notes || undefined}
      controls={mayPrice && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <label htmlFor={listId} className="font-bold text-slate-700">قیمت فروش از فهرست</label>
          <select id={listId} value={priceList} disabled={!sale.data} onChange={e => setChosen(e.target.value)}
            className="border border-slate-300 bg-white rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-blue-500">
            {lists.map(title => <option key={title} value={title}>{title}</option>)}
            <option value={NO_PRICES}>بدون قیمت</option>
          </select>
          {sale.isFetching && <span className="text-slate-500">در حال خواندن قیمت‌ها...</span>}
          {sale.isError && !sale.isFetching && <span role="alert" className="font-bold text-rose-600">قیمت‌های فروش خوانده نشد؛ چاپ بدون قیمت است.</span>}
          {unpriced > 0 && <span className="font-bold text-amber-700">{formatPersianNumber(unpriced, 0)} کالا در این فهرست قیمت ندارد.</span>}
        </div>
      )}
    >
      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full text-xs text-right border border-slate-200">
          <thead className="bg-slate-50">
            <tr>
              <th className="p-2 border-b">ردیف</th>
              <th className="p-2 border-b">کد کالا</th>
              <th className="p-2 border-b">نام کالا</th>
              <th className="p-2 border-b text-center">مقدار</th>
              {prices && <th className="p-2 border-b text-center">قیمت فروش ({priceList})</th>}
            </tr>
          </thead>
          <tbody>
            {lines.map((line, idx) => {
              const price = prices && priceInList(prices, line.item_id, priceList);
              return (
                <tr key={idx} className="border-b border-slate-100">
                  <td className="p-2">{formatPersianNumber(idx + 1)}</td>
                  <td className="p-2 font-mono"><CodeText value={line.code} /></td>
                  <td className="p-2">{line.name}</td>
                  <td className="p-2 text-center">{formatPersianNumber(Number(line.quantity) || 0, 4)} {line.unit}<EnteredQuantity line={line} /></td>
                  {prices && <td className="p-2 text-center font-bold">{price ? rial.money(price.price, price.currency) : '-'}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </DocPrintModal>
  );
}
