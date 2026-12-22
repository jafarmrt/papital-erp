import { checkAccountLockout, recordFailedAttempt } from './loginSecurity.service.js';
import { oneTryAtATime } from './oneTryAtATime.js';
import { consumeSecondStepCode, readSecondStep } from './secondStep.service.js';

export type AfterPassword =
  | { result: 'passed' | 'code_asked'; secondStep: boolean }
  | { result: 'locked'; minutes: number }
  | { result: 'code_wrong'; failure: Awaited<ReturnType<typeof recordFailedAttempt>> };

/**
 * A sign-in after its right password (full review, package 1). The lock is read again, because wrong tries sent at the same time
 * may have started it while this password was compared; then the code of an account that has turned the second step on.
 * A question for the code counts as no failure and clears no count; a wrong code counts like a wrong password.
 */
export function checkAfterPassword(userId: number, sent: { username: string; ip: string; code?: string }): Promise<AfterPassword> {
  return oneTryAtATime(userId, async () => {
    const lockout = await checkAccountLockout(sent.username, sent.ip);
    if (lockout.isLocked) return { result: 'locked', minutes: lockout.remainingMinutes || 1 };
    if (!(await readSecondStep(userId)).enabled) return { result: 'passed', secondStep: false };
    if (!sent.code?.trim()) return { result: 'code_asked', secondStep: true };
    if (await consumeSecondStepCode(userId, sent.code)) return { result: 'passed', secondStep: true };
    return { result: 'code_wrong', failure: await recordFailedAttempt(sent.username, sent.ip) };
  });
}
