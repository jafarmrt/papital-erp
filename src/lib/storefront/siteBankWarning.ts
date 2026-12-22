import { SHEBA_BANKS_CODE, getIranianBankFromCard, getIranianBankFromSheba } from '../../utils/cardValidation.js';
import type { StorefrontSettingsInput, StorefrontTreasuryAccount } from './storefrontContracts.js';

/**
 * The card or Sheba the buyers pay to and the treasury account their payments are recorded in are set apart from each other.
 * When they are of different banks the form says so; it never stops the save, because the difference can be wanted.
 */

/** banks that were merged into another: their old cards and Shebas still work, on an account of the bank that took them over */
const MERGED_INTO: Readonly<Record<string, string>> = { '062': '017', '063': '015', '065': '015', '073': '015', '079': '015' };
const sameBank = (a: string, b: string) => (MERGED_INTO[a] ?? a) === (MERGED_INTO[b] ?? b);

const words = (text: string) => text.replace(/ي/g, 'ی').replace(/ك/g, 'ک').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const BANK_NAMES = Object.entries(SHEBA_BANKS_CODE).map(([code, bank]) => ({ code, words: words(bank.shortName) }));

/** The bank named first in a typed bank name («بانک ملت شعبه شهر ری» is Mellat); of two that start together, the longer name */
function bankCodeNamed(text: string): string {
  const typed = words(text);
  for (let at = 0; at < typed.length; at++) {
    const [found] = BANK_NAMES.filter(b => b.words.every((word, i) => typed[at + i] === word)).sort((a, b) => b.words.length - a.words.length);
    if (found) return found.code;
  }
  return '';
}

/** The three-digit bank code of a treasury account: from its own Sheba, else its card, else the bank name typed for it; '' = not recognised */
export function bankCodeOfAccount(account: { shebaNumber?: string | null; cardNumber?: string | null; bankName?: string | null }): string {
  return (getIranianBankFromSheba(account.shebaNumber) ?? getIranianBankFromCard(account.cardNumber))?.code ?? bankCodeNamed(account.bankName ?? '');
}

export function siteBankWarning(
  form: Pick<StorefrontSettingsInput, 'cardNumber' | 'iban' | 'treasuryAccountId'>, accounts: readonly StorefrontTreasuryAccount[],
): string | null {
  const accountBank = accounts.find(a => a.id === form.treasuryAccountId)?.bankCode;
  if (!accountBank) return null;
  const card = getIranianBankFromCard(form.cardNumber);
  const sheba = getIranianBankFromSheba(form.iban);
  const cardDiffers = card !== null && !sameBank(card.code, accountBank);
  const shebaDiffers = sheba !== null && !sameBank(sheba.code, accountBank);
  if (!cardDiffers && !shebaDiffers) return null;
  const paidTo = cardDiffers && shebaDiffers && sameBank(card.code, sheba.code) ? `کارت و شبای سایت از «${card.name}» است`
    : [cardDiffers ? `کارت سایت از «${card.name}» است` : '', shebaDiffers ? `شبای سایت از «${sheba.name}» است` : ''].filter(Boolean).join(' و ');
  return `${paidTo}، ولی این حساب از «${SHEBA_BANKS_CODE[accountBank].name}». پول خریدار به همان کارت یا شبا می‌رود و دریافتش در این حساب ثبت می‌شود. اگر این تفاوت عمدی نیست، کارت، شبا یا حساب را درست کنید.`;
}
