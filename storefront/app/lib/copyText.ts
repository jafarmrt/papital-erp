/**
 * Site review fix 3c (ر۳): what «کپی» beside the shop's card, Sheba and the amount puts on the clipboard, as a bank's app
 * takes it: Latin digits, no space and no separator (the page itself shows them grouped and in Persian digits).
 */
const latin = (value: string) => value.replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

/** a card number: its sixteen digits */
export const cardToCopy = (value: string) => latin(value).replace(/\D/g, '');

/** a Sheba number: «IR» and its digits */
export const ibanToCopy = (value: string) => {
  const digits = latin(value).replace(/[^0-9]/g, '');
  return /^\s*ir/i.test(value) || digits.length === 24 ? `IR${digits}` : digits;
};

/** an amount in rial, in the unit the page writes it in (toman when whole, as `formatPrice` does), digits only */
export function amountToCopy(rial: string): string {
  if (!/^\d+$/.test(rial)) return '';
  const amount = BigInt(rial);
  return (amount % 10n === 0n ? amount / 10n : amount).toString();
}

/** the unit `amountToCopy` copies in, for the button's name: «کپی مبلغ به تومان» */
export const amountUnit = (rial: string) => (/^\d+$/.test(rial) && BigInt(rial) % 10n !== 0n ? 'ریال' : 'تومان');
