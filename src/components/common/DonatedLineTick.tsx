import { isFreeLine, type DonatedFormLine } from '../../lib/transactions/donatedLines';

interface DonatedLineTickProps {
  line: DonatedFormLine;
  onChange: (donated: boolean) => void;
  /** Tells two ticks of one item apart, e.g. «در بسته ۲» */
  place?: string;
}

/** Under the price of a purchase line that has none: «کالای اهدایی», which the server asks for before it takes a zero price */
export function DonatedLineTick({ line, onChange, place }: DonatedLineTickProps) {
  if (!isFreeLine(line)) return null;
  return (
    <label className="mt-1 flex items-center justify-center gap-1.5 text-xs font-bold text-amber-900 cursor-pointer">
      <input
        type="checkbox"
        aria-label={['کالای اهدایی', line.itemName, place].filter(Boolean).join(' ')}
        checked={line.donated === true}
        onChange={e => onChange(e.target.checked)}
        className="w-3.5 h-3.5 cursor-pointer"
      />
      کالای اهدایی
    </label>
  );
}
