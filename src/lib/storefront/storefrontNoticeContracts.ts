import type { StorefrontPageImage } from './storefrontPagePublicContracts.js';
import type { NoticeColor, NoticeKind, NoticeScope, NoticeState, NoticeValues } from './storefrontNoticeRules.js';

/** v12 phase 10g: the shapes of «اعلان‌های سایت» between the ERP's server and its screen, and what the site reads */
export interface NoticeListRow {
  id: number;
  kind: NoticeKind;
  /** a pop-up's title or a bar's line */
  name: string;
  enabled: boolean;
  startsOn: string;
  endsOn: string;
  /**
   * where it stands today; `behind` = inside its days, but a notice of its kind whose days began later is the one in
   * front; `held` = the pop-up in front, not on the site because a guest cannot use its discount code now
   */
  state: NoticeState | 'behind' | 'held';
  updatedAt: string;
  updatedBy: string;
  version: number;
}
export interface NoticeList { data: NoticeListRow[]; max: number; today: string }
export interface NoticeDetail extends NoticeListRow {
  notice: NoticeValues;
  /** the title of the pop-up's image in the library, and whether the site can show it ('' / false when there is none) */
  imageTitle: string;
  imageUsable: boolean;
  /** whether the pop-up's discount code can be used now (a pop-up with a code that cannot is not shown) */
  codeLive: boolean;
}
export interface NoticeCreateInput { kind: NoticeKind }
export type NoticeSaveInput = NoticeValues & { version: number };
export interface NoticeSwitchInput { enabled: boolean; version: number }

/** `GET /api/storefront/v1/notices`: what the site shows now (each null when there is none) */
export interface StorefrontPublicBar {
  /** changes whenever the notice does; the site remembers by it that a visitor closed this bar */
  stamp: string;
  text: string;
  color: NoticeColor;
  /** '' = no link; `linkLabel` '' = the line itself is the link */
  href: string;
  external: boolean;
  linkLabel: string;
  /** site design piece 10: the moment the bar counts down to (ISO, UTC: the end of its last Tehran day), or null for none */
  countdownTo: string | null;
}
export interface StorefrontPublicPopup {
  stamp: string;
  title: string;
  text: string;
  image: StorefrontPageImage | null;
  /** the button ('' / '' when the pop-up has none, or its target is no longer on the site) */
  buttonLabel: string;
  href: string;
  external: boolean;
  /** a code to show ('' when the pop-up shows none) */
  discountCode: string;
  scope: NoticeScope;
  delaySeconds: number;
}
export interface StorefrontPublicNotices { bar: StorefrontPublicBar | null; popup: StorefrontPublicPopup | null }
