import { PhoneLinks } from '../customers/ContactLinks';
import { phoneNumbersOf } from '../../lib/customers/partyMatch';
import { toPersianDigits } from '../../utils';

/** v12 evaluation: each number of a sales file on its own line, with «تماس» and «واتس‌اپ» as in the list of parties */
export function LeadPhones({ phones }: { phones: string | null | undefined }) {
  const numbers = phoneNumbersOf(phones);
  if (numbers.length === 0) return <>-</>;
  return (
    <span className="flex flex-col gap-1">
      {numbers.map(number => (
        <span key={number} className="flex flex-wrap items-center gap-1">
          <bdi dir="ltr">{toPersianDigits(number)}</bdi>
          <PhoneLinks phone={number} />
        </span>
      ))}
    </span>
  );
}
