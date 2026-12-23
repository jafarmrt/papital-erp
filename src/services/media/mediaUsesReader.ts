import type { DbExecutor } from '../../db/drizzle.js';
import { ConflictError } from '../../errors/customErrors.js';
import { MEDIA_IN_USE, mediaUsesText, type MediaUse } from '../../lib/media/mediaUses.js';

/**
 * v12 (package 6): the media library does not import the storefront (package boundary, decision ت۳ الف of phase 2), so
 * the composition root (`registerWorkflowDomainActions`) registers the storefront's list of a file's uses here.
 */
type MediaUsesReader = (executor: DbExecutor, assetId: number) => Promise<MediaUse[]>;

let reader: MediaUsesReader | null = null;

export function registerMediaUsesReader(next: MediaUsesReader): void {
  reader = next;
}

/** The names of what is not on the site only for a caller who may open those screens */
const asSeen = (uses: MediaUse[], seesSite: boolean): MediaUse[] => uses.map(use => (use.onSite || seesSite ? use : { ...use, title: '' }));

/** Where the site uses a file, as the caller may see it */
export async function mediaUsesOf(executor: DbExecutor, assetId: number, seesSite: boolean): Promise<MediaUse[]> {
  return asSeen(reader ? await reader(executor, assetId) : [], seesSite);
}

export interface MediaUseRights {
  /** may open the site's screens, so the refusal names drafts too */
  seesSite: boolean;
  /** the user was told where the file is and went on */
  confirmUse: boolean;
}

/** Under the file's lock: a change of a file the site uses goes on only when the user confirmed it (409 `MEDIA_IN_USE`); the uses go into the audit row */
export async function confirmedUses(executor: DbExecutor, assetId: number, rights: MediaUseRights): Promise<MediaUse[]> {
  const uses = reader ? await reader(executor, assetId) : [];
  if (uses.length > 0 && !rights.confirmUse) {
    const told = asSeen(uses, rights.seesSite);
    throw new ConflictError(`${mediaUsesText(told)} برای ادامه، صفحه را تازه کنید و تغییر را تأیید کنید.`, { uses: told }, MEDIA_IN_USE);
  }
  return uses;
}
