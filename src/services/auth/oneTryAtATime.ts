/**
 * Full review, package 1: tries of a second-step code or of the current password for one account run one after another, so that
 * each sees the failures counted before it. Like the counts themselves (`loginSecurity.service.ts`), this lives in the single
 * server process (AGENTS.md §22).
 */
const lastTryOf = new Map<number, Promise<unknown>>();

export async function oneTryAtATime<T>(userId: number, work: () => Promise<T>): Promise<T> {
  const mine = (lastTryOf.get(userId) ?? Promise.resolve()).then(work);
  const settled = mine.catch(() => undefined);
  lastTryOf.set(userId, settled);
  try {
    return await mine;
  } finally {
    if (lastTryOf.get(userId) === settled) lastTryOf.delete(userId);
  }
}
