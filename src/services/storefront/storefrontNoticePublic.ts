import crypto from 'crypto';
import { and, eq, isNotNull } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { mediaAssets, storefrontNotices } from '../../db/schema.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';
import { checkedNotice, shownNotice, type NoticeValues } from '../../lib/storefront/storefrontNoticeRules.js';
import type { StorefrontPublicBar, StorefrontPublicNotices, StorefrontPublicPopup } from '../../lib/storefront/storefrontNoticeContracts.js';
import type { SiteLink } from '../../lib/storefront/storefrontSiteLinks.js';
import { shownCode } from './storefrontCampaigns.service.js';
import { dayAfter, dayStart } from './storefrontDiscounts.service.js';
import { noticeValuesOf } from './storefrontNotices.service.js';
import { MEDIA_FILE_NAME, imageOf, imagesOf } from './storefrontPagePublic.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';
import { siteLinkResolver } from './storefrontSiteLinkTargets.js';

/**
 * v12 phase 10g (package 18, start plan §7.2 «۱۰ز»; AGENTS.md §1.9c): the notices of the site as the site reads them.
 * Of each kind only the one notice shown today goes out (`shownNotice`), and of it only what a visitor sees: its words,
 * where it leads, a pop-up's image, place and seconds, and a stamp the site remembers a closed notice by. No row id,
 * no editor, no days, and nothing of a notice that is off, past its days or behind another. Each notice is checked
 * again on its way out, so a row changed by hand into another shape is not sent. A pop-up that shows a discount code
 * goes out only while a guest could use that code; a link whose target is no longer on the site goes out as no link.
 */
type NoticeRecord = typeof storefrontNotices.$inferSelect;

/**
 * The stamp of a notice as it is now: of when the row was made and last changed (the database's own text of both),
 * so it changes with every change and says nothing by itself. It holds no row id and is no secret.
 */
export const noticeStampOf = (row: Pick<NoticeRecord, 'createdAt' | 'updatedAt' | 'kind'>): string => (
  crypto.createHash('sha256').update(JSON.stringify([row.kind, String(row.createdAt), String(row.updatedAt)]), 'utf8').digest('hex').slice(0, 24)
);

const liveRows = () => orm.select().from(storefrontNotices).where(and(eq(storefrontNotices.isDeleted, 0), eq(storefrontNotices.enabled, 1)));
const standingOf = (row: NoticeRecord) => ({ id: row.id, kind: row.kind, enabled: row.enabled === 1, startsOn: row.startsOn ?? '', endsOn: row.endsOn ?? '' });

/** The notice of a kind the site shows today, as the rules keep it; null when there is none or the row is of another shape */
async function shownOf(rows: readonly NoticeRecord[], kind: 'bar' | 'popup', today: string): Promise<{ row: NoticeRecord; notice: NoticeValues } | null> {
  const shown = shownNotice(rows.map(standingOf), kind, today);
  const row = shown ? rows.find(r => r.id === shown.id) : undefined;
  if (!row) return null;
  const checked = checkedNotice(noticeValuesOf(row), { forSite: true });
  return checked.notice ? { row, notice: checked.notice } : null;
}

/**
 * The pop-up that goes out now, with the code it shows ('' when it shows none): the one shown today, of the kept
 * shape, and, when it was written to show a discount code, only while a guest could use that code. The read, the
 * image and the ERP's list all ask here, so none of them says more than the others (review of #515, L1 and L3).
 */
export async function popupGoingOut(rows: readonly NoticeRecord[], today: string): Promise<{ row: NoticeRecord; notice: NoticeValues; code: string } | null> {
  const popup = await shownOf(rows, 'popup', today);
  if (!popup) return null;
  const code = popup.notice.discountCode ? await shownCode(popup.notice.discountCode) : '';
  // a pop-up written to show a code has nothing to say once the code cannot be used
  return popup.notice.discountCode && !code ? null : { ...popup, code };
}

/** `GET /api/storefront/v1/notices`: the bar and the pop-up the site shows now (each null when there is none) */
export async function publicNotices(): Promise<StorefrontPublicNotices> {
  const settings = await storefrontSettingValues(orm);
  if (!settings.enabled) throw new NotFoundError('پیدا نشد');
  const rows = await liveRows();
  if (rows.length === 0) return { bar: null, popup: null };
  const today = await businessTodayIsoDate();
  const [bar, popup] = [await shownOf(rows, 'bar', today), await popupGoingOut(rows, today)];
  const links = [bar?.notice.link, popup?.notice.link].filter((link): link is SiteLink => Boolean(link));
  const resolve = links.length ? await siteLinkResolver(links) : () => null;
  const target = (link: SiteLink | null) => {
    const href = link ? resolve(link) ?? '' : '';
    return { href, external: href !== '' && link?.kind === 'url' };
  };
  let publicBar: StorefrontPublicBar | null = null;
  if (bar) {
    const to = target(bar.notice.link);
    publicBar = {
      stamp: noticeStampOf(bar.row), text: bar.notice.text, color: bar.notice.color, ...to, linkLabel: to.href ? bar.notice.linkLabel : '',
      // site design piece 10: to the end of its last day (Tehran); the bar is shown only inside its days, so that end is ahead
      countdownTo: bar.notice.countdown && bar.notice.endsOn ? new Date(dayStart(dayAfter(bar.notice.endsOn))).toISOString() : null,
    };
  }
  let publicPopup: StorefrontPublicPopup | null = null;
  if (popup) {
    const to = target(popup.notice.link);
    const images = await imagesOf(popup.notice.imageAssetId ? [popup.notice.imageAssetId] : []);
    publicPopup = {
      stamp: noticeStampOf(popup.row), title: popup.notice.title, text: popup.notice.text, image: imageOf(images, popup.notice.imageAssetId, ''),
      buttonLabel: to.href ? popup.notice.linkLabel : '', ...to, discountCode: popup.code, scope: popup.notice.scope, delaySeconds: popup.notice.delaySeconds,
    };
  }
  return { bar: publicBar, popup: publicPopup };
}

/** The file of the image of the pop-up that goes out now; an image of any other notice is the same 404 as a file that does not exist */
export async function noticeImageFile(file: string): Promise<string> {
  const match = MEDIA_FILE_NAME.exec(file);
  const notFound = new NotFoundError('پیدا نشد');
  if (!match) throw notFound;
  const [sha256, thumb] = [match[1], Boolean(match[2])];
  const held = await orm.select({ id: storefrontNotices.id, lightBytes: mediaAssets.lightBytes, thumbBytes: mediaAssets.thumbBytes }).from(mediaAssets)
    .innerJoin(storefrontNotices, eq(storefrontNotices.imageAssetId, mediaAssets.id))
    .where(and(eq(mediaAssets.sha256, sha256), eq(mediaAssets.isDeleted, 0), eq(mediaAssets.kind, 'image'), isNotNull(mediaAssets.lightBytes),
      eq(storefrontNotices.isDeleted, 0), eq(storefrontNotices.enabled, 1), eq(storefrontNotices.kind, 'popup')));
  const usable = held.filter(row => (thumb ? row.thumbBytes : row.lightBytes) !== null);
  if (usable.length === 0) throw notFound;
  const going = await popupGoingOut(await liveRows(), await businessTodayIsoDate());
  if (!going || !usable.some(row => row.id === going.row.id)) throw notFound;
  return mediaFilePath(sha256, thumb ? 'thumb' : 'light', 'webp');
}
