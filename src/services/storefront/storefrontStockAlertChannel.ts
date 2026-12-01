import type { DbExecutor } from '../../db/drizzle.js';
import { normalizeMobile } from '../../lib/storefront/storefrontOrderRules.js';
import type { StockAlertChannel } from '../../lib/storefront/storefrontStockAlertContracts.js';
import { emailOn } from './storefrontEmailSettings.service.js';
import { activeTemplate, smsRuntimeSettings, type SmsRuntimeSettings } from './storefrontSmsSettings.service.js';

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

/** The way a message would reach this account now */
export function channelOf(
  account: { phone: string; phoneVerifiedAt: string | null; email: string },
  ways: Pick<StockAlertWays, 'smsOn' | 'emailOn'>,
): StockAlertChannel {
  if (ways.smsOn && account.phoneVerifiedAt && normalizeMobile(account.phone)) return 'sms';
  if (ways.emailOn && account.email) return 'email';
  return '';
}
