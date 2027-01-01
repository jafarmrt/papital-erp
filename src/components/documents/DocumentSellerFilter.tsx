import { useDocumentSellersQuery } from '../../hooks/queries/useDocumentQueries';
import { NO_SELLER_FILTER, NO_SELLER_LABEL, SELLER_LABEL } from '../../lib/reports/saleSeller';

interface DocumentSellerFilterProps {
  /** a personnel id, `NO_SELLER_FILTER`, or empty for every document */
  value: string;
  onChange: (sellerId: string, name: string | undefined) => void;
  className: string;
  allLabel?: string;
}

/** v12 evaluation: the sales of one seller, in the document list and the sales report; only people who are a seller of some document */
export function DocumentSellerFilter({ value, onChange, className, allLabel = 'همهٔ فروشنده‌ها' }: DocumentSellerFilterProps) {
  const { data } = useDocumentSellersQuery();
  const sellers = Array.isArray(data) ? data : [];
  return (
    <select aria-label={SELLER_LABEL} value={value} onChange={e => onChange(e.target.value, sellers.find(s => String(s.id) === e.target.value)?.name)} className={className}>
      <option value="">{allLabel}</option>
      {sellers.map(s => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
      <option value={NO_SELLER_FILTER}>{NO_SELLER_LABEL}</option>
    </select>
  );
}
