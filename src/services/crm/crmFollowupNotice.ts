import { and, eq, or } from 'drizzle-orm';
import type { DbTransaction } from '../../db/drizzle.js';
import { crmActivities, personnel, users } from '../../db/schema.js';
import { isoToJalaliDate, toPersianDigits } from '../../utils.js';
import { createNotifications } from '../notifications/notificationCreator.js';

/**
 * «پیگیری تازه ارتباط با مشتری» in the bell of the one responsible for a new follow-up: the user of the personnel first, then
 * the exact name, else who wrote it. Shared by a new activity and by the follow-up that is asked with a new sales file.
 */
export async function notifyFollowupAssignee(
  tx: DbTransaction,
  act: Pick<typeof crmActivities.$inferSelect, 'id' | 'title' | 'nextFollowUpTask' | 'nextFollowUpDate' | 'activityDate' | 'assignedPersonnelId' | 'assignedTo'>,
  author: { id?: number | null; name: string },
): Promise<void> {
  let targetUserId: number | null | undefined = null;
  if (act.assignedPersonnelId) {
    const [pRow] = await tx.select({ userId: personnel.userId }).from(personnel).where(eq(personnel.id, Number(act.assignedPersonnelId)));
    targetUserId = pRow?.userId ?? null;
  }
  if (!targetUserId && act.assignedTo) {
    const [assignedUser] = await tx.select({ id: users.id }).from(users).where(
      and(eq(users.isDeleted, 0), or(eq(users.fullName, act.assignedTo), eq(users.username, act.assignedTo))),
    );
    targetUserId = assignedUser?.id ?? null;
  }
  const userId = targetUserId || author.id;
  if (!userId) return;
  await createNotifications(tx, [{
    userId,
    category: 'crm_followup',
    senderId: author.id ?? undefined,
    senderName: author.name,
    type: 'task',
    title: 'پیگیری تازه ارتباط با مشتری',
    message: `${author.name} پیگیری تازه‌ای برای شما ثبت کرد: "${act.nextFollowUpTask || act.title}" (تاریخ سررسید: ${toPersianDigits(isoToJalaliDate(act.nextFollowUpDate || act.activityDate || ''))})`,
    link: `/crm?activityId=${act.id}`,
  }]);
}
