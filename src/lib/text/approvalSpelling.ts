/**
 * v12 evaluation: the app writes «تأیید» one way. The names of the workflows, their steps and their actions are kept in the
 * database as they were first recorded, and the older ones carry «تایید», so they are written with the one spelling when they
 * are read. What compares such a name takes both sides through here first.
 */
export const approvalSpelling = (text: string): string => text.replace(/تا[يیئ][يی]د/g, 'تأیید');

/** The same for every name and title inside an answer of the workflow API; comments and everything else stay as written */
export function withApprovalSpelling<T>(value: T): T {
  if (Array.isArray(value)) return value.map(item => withApprovalSpelling(item)) as T;
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, typeof item === 'string' && /title$|^name$|^description$/i.test(key) ? approvalSpelling(item) : withApprovalSpelling(item)])) as T;
}
