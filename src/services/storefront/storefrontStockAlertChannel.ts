import type { DbExecutor } from '../../db/drizzle.js';
import { normalizeMobile } from '../../lib/storefront/storefrontOrderRules.js';
import type { StockAlertChannel, StockAlertStatus } from '../../lib/storefront/storefrontStockAlertContracts.js';
import { emailOn } from './storefrontEmailSettings.service.js';
import { emailCodesOn } from './storefrontEmailOtp.service.js';
import { activeTemplate, smsLoginOn, smsRuntimeSettings, type SmsRuntimeSettings } from './storefrontSmsSettings.service.js';

/**
 * v12 phase 12d (start plan §9.5): the way «موجود شد» reaches a buyer account. A text goes only to the phone the buyer
 * proved with a code, while the site's texts are on with the template «موجود شدن کالا»; else an email goes to the
 * account's email (every stored email was proven with a code), while the site's email is on. '' = no way: the site shows
 * no button and a request waits. Never a number or an address the buyer did not prove (the site never texts a stranger).
 */
export interface StockAlertWays {
  sms: SmsRuntimeSettings;
  smsOn: boolean;
  emailOn: boolean;
}

/** The site's ways today, read once for a request or a pass of the check */
export async function stockAlertWays(executor: DbExecutor): Promise<StockAlertWays> {
  const sms = await smsRuntimeSettings(executor);
  return { sms, smsOn: activeTemplate(sms, 'stock_back') !== null, emailOn: await emailOn(executor) };
}

/**
 * Site review fix 2 (owner decision 1): whether a buyer who has no way yet can make one: the texts «موجود شدن کالا» with a
 * login code that proves a phone, or the site's email with its code. In «ورود و خرید بدون کد تأیید» neither code is
 * sent, so no new account can be told; the site then shows no button that cannot work. The texts' side is the site's own
 * `smsLogin` (review of #581): in «حالت بی پیامک» no login code goes either, so «حساب من» could prove no phone.
 */
export async function stockAlertsReachable(executor: DbExecutor): Promise<boolean> {
  const sms = await smsRuntimeSettings(executor);
  if (activeTemplate(sms, 'stock_back') !== null && await smsLoginOn(executor)) return true;
  return emailCodesOn(executor);
}

/** The way a message would reach this account now */
export function channelOf(
  account: { phone: string; phoneVerifiedAt: string | null; email: string },
  ways: Pick<StockAlertWays, 'smsOn' | 'emailOn'>,
): StockAlertChannel {
  if (ways.smsOn && account.phoneVerifiedAt && normalizeMobile(account.phone)) return 'sms';
  if (ways.emailOn && account.email) return 'email';
  return '';
}

/**
 * A text's request as the buyer and the ERP see it: what became of its row in the queue of texts (queued or sending is
 * «در صف», sent «فرستاده شد», failed or not sent «ناموفق»), never «sent» for a text the provider did not take
 */
export function textOutcome(status: string | null): StockAlertStatus {
  if (status === 'sent') return 'sent';
  if (status === 'queued' || status === 'sending') return 'queued';
  return 'failed';
}
