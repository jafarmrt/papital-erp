import { SHEBA_BANKS_CODE, getIranianBankFromCard, getIranianBankFromSheba } from '../../utils/cardValidation.js';
import type { StorefrontSettingsInput, StorefrontTreasuryAccount } from './storefrontContracts.js';

/**
 * The card or Sheba the buyers pay to and the treasury account their payments are recorded in are set apart from each other.
 * When they are of different banks the form says so; it never stops the save, because the difference can be wanted.
 */

/** banks that were merged into another: their old cards and Shebas still work, on an account of the bank that took them over */
const MERGED_INTO: Readonly<Record<string, string>> = { '052': '015', '062': '017', '063': '015', '065': '015', '073': '015', '079': '015' };
const sameBank = (a: string, b: string) => (MERGED_INTO[a] ?? a) === (MERGED_INTO[b] ?? b);

/** words often left out of a typed bank name: «ایران و ونزوئلا», «موسسه اعتباری کوثر», «بانک مشترک ایران و ونزوئلا» */
const LEFT_OUT = new Set(['و', 'اعتباری', 'مشترک']);
/** the words of a name in one spelling */
const words = (text: string) => text.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/ؤ/g, 'و').split(/[^\p{L}\p{N}]+/u).filter(word => word && !LEFT_OUT.has(word));
/** «بانک توسعه» can be short for two other banks (صادرات, تعاون), so this one is known only as «موسسه توسعه» */
const FULL_NAME_ONLY = new Set(['051']);
const BANK_WORDS = new Set(['بانک', 'موسسه']);
const BANK_NAMES = Object.entries(SHEBA_BANKS_CODE)
  .flatMap(([code, bank]) => (FULL_NAME_ONLY.has(code) ? [bank.name] : [bank.name, bank.shortName]).map(name => ({ code, words: words(name) })))
  .sort((a, b) => b.words.length - a.words.length);

/**
 * The bank of a typed bank name. Many bank names are ordinary words too («شهر», «توسعه», «تجارت»), so the one said to be a bank
 * counts: «شعبه شهر ری بانک ملت» is Mellat. Without «بانک» a name counts only when the text starts with it and names no other.
 */
function bankCodeNamed(text: string): string {
  const typed = words(text);
  const named: Array<{ code: string; at: number; asBank: boolean }> = [];
  for (let at = 0; at < typed.length;) {
    const bank = BANK_NAMES.find(b => b.words.every((word, i) => typed[at + i] === word));
    if (bank) named.push({ code: bank.code, at, asBank: BANK_WORDS.has(typed[at - 1]) || bank.words.some(word => BANK_WORDS.has(word)) });
    at += bank?.words.length ?? 1;
  }
  const said = named.find(n => n.asBank) ?? (named.length === 1 && named[0].at === 0 ? named[0] : undefined);
  return said?.code ?? '';
}

/** The three-digit bank code of a treasury account: from its own Sheba, else its card, else the bank name typed for it; '' = not recognised */
export function bankCodeOfAccount(account: { shebaNumber?: string | null; cardNumber?: string | null; bankName?: string | null }): string {
  return (getIranianBankFromSheba(account.shebaNumber) ?? getIranianBankFromCard(account.cardNumber))?.code ?? bankCodeNamed(account.bankName ?? '');
}

export function siteBankWarning(
  form: Pick<StorefrontSettingsInput, 'cardNumber' | 'iban' | 'treasuryAccountId'>, accounts: readonly StorefrontTreasuryAccount[],
): string | null {
  const accountBank = accounts.find(a => a.id === form.treasuryAccountId)?.bankCode;
  const accountBankName = accountBank ? SHEBA_BANKS_CODE[accountBank]?.name : undefined;
  if (!accountBank || !accountBankName) return null;
  const card = getIranianBankFromCard(form.cardNumber);
  const sheba = getIranianBankFromSheba(form.iban);
  const cardDiffers = card !== null && !sameBank(card.code, accountBank);
  const shebaDiffers = sheba !== null && !sameBank(sheba.code, accountBank);
  if (!cardDiffers && !shebaDiffers) return null;
  const paidTo = cardDiffers && shebaDiffers && sameBank(card.code, sheba.code) ? `کارت و شبای سایت از «${card.name}» است`
    : [cardDiffers ? `کارت سایت از «${card.name}» است` : '', shebaDiffers ? `شبای سایت از «${sheba.name}» است` : ''].filter(Boolean).join(' و ');
  return `${paidTo}، ولی این حساب از «${accountBankName}». پول خریدار به همان کارت یا شبا می‌رود و دریافتش در این حساب ثبت می‌شود. اگر این تفاوت عمدی نیست، کارت، شبا یا حساب را درست کنید.`;
}
