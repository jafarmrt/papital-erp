/**
 * Site review fix 1a: the keys of the server times (timestamptz columns, read as UTC text without a zone, AGENTS §1.10)
 * in the answers of the Storefront API (`/api/storefront/v1`) and of the ERP's site screens (`/api/storefront/*`).
 * `utcTimestampResponses` sends them with a Z, as the events answers do (TD-725): the site and the ERP's
 * `formatPersianDateTime` read a time without a zone as the reader's own or the agreed zone's clock and showed every
 * order, receipt and review 3.5 hours early. A business day (`YYYY-MM-DD`) under these keys is left as it is.
 */
export const STOREFRONT_TIMESTAMP_KEYS: ReadonlySet<string> = new Set([
  // the storefront tables' own timestamptz columns
  'appliedAt', 'approvalRemindedAt', 'cancelledAt', 'closedAt', 'confirmedAt', 'createdAt', 'decidedAt', 'deliveredAt', 'dueAt', 'emailVerifiedAt',
  'endsAt', 'expiresAt', 'lastLoginAt', 'lastSeenAt', 'lockedUntil', 'nextAttemptAt', 'notifiedAt', 'paidAt', 'phoneVerifiedAt',
  'previewExpiresAt', 'proofExpiresAt', 'proofUsedAt', 'publishedAt', 'receiptRemindedAt', 'releasedAt', 'remindedAt', 'repliedAt', 'reserveUntil', 'reviewedAt',
  'revokedAt', 'sentAt', 'shippedAt', 'startsAt', 'statusAt', 'updatedAt', 'usedAt', 'verifiedAt', 'writtenAt',
  // the same columns under the names an answer gives them. Not `keptAt` (wishlist) nor `askedAt` (stock alerts): the site
  // sends those back as they came to name a row that left the site, and the server matches them as stored text
  'payBefore', 'passwordLinkExpiresAt',
]);

/** what a visitor wrote (a form's answers) goes as it was written */
export const STOREFRONT_OPAQUE_KEYS: ReadonlySet<string> = new Set(['answers']);
