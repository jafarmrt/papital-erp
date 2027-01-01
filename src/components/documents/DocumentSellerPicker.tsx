import { SearchableSelect } from '../SearchableSelect';
import { NO_SELLER_LABEL } from '../../lib/reports/saleSeller';
import { personnelSellerOption } from '../../lib/personnel/personnelList';

interface DocumentSellerPickerProps {
  id?: string;
  ariaLabel?: string;
  seller: { id: number; name: string } | null;
  onChange: (seller: { id: number; name: string } | null) => void;
  disabled?: boolean;
  placeholder?: string;
}

/**
 * v12 evaluation: the personnel who made a sale, on the invoice form, a recorded invoice and the filter of the list. It searches
 * the whole personnel list, one who left included, since an older invoice may be theirs.
 */
export function DocumentSellerPicker({ id, ariaLabel, seller, onChange, disabled, placeholder = NO_SELLER_LABEL }: DocumentSellerPickerProps) {
  return (
    <SearchableSelect
      id={id}
      ariaLabel={ariaLabel}
      className="w-full"
      disabled={disabled}
      fetchUrl="/personnel"
      mapResultToOption={personnelSellerOption}
      value={seller?.id ?? ''}
      valueLabel={seller?.name || undefined}
      onChange={(value, raw: { fullName?: string | null } | undefined) => onChange(value ? { id: Number(value), name: raw?.fullName ?? seller?.name ?? '' } : null)}
      placeholder={placeholder}
    />
  );
}
