import { faDay, faDigits } from '../lib/format';

/** v12 phase 11c: «۲۰٪ تخفیف تا ۳۰ آذر», the sale a «صفحهٔ ویژه» or its home banner goes with, while it is on */
export function SaleLine({ sale, className = '' }: { sale: { percent: number; endsOn: string }; className?: string }) {
  return (
    // brand book 3.3: a sale is lacquer red with milk-white words, on the page and on the lapis home banner alike
    <p data-campaign-sale className={`inline-flex items-center rounded-control bg-sale px-3 py-1 font-bold leading-7 text-sale-foreground ${className}`}>
      {`${faDigits(sale.percent)}٪ تخفیف تا ${faDay(sale.endsOn)}`}
    </p>
  );
}
