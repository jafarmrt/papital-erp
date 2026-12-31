import type { ActivityLogUserOption } from '../../hooks/queries/useActivityLogQueries';

const optionLabel = (user: ActivityLogUserOption) => (user.fullName ? `${user.fullName} (${user.username})` : user.username);

/** How many live accounts have audit rows; an account whose rows hold both its username and its full name counts once */
export const accountCount = (users: ActivityLogUserOption[]): number => new Set(users.map(user => user.account).filter(Boolean)).size;

/** The names of the user filter: the live accounts first, then the names that are no account (the program, the site, a mistyped sign-in) */
export function AuditUserOptions({ users }: { users: ActivityLogUserOption[] }) {
  const groups = [
    { label: 'کاربران', rows: users.filter(user => user.account) },
    { label: 'نام‌های بدون حساب فعال', rows: users.filter(user => !user.account) },
  ];
  return (
    <>
      {groups.filter(group => group.rows.length > 0).map(group => (
        <optgroup key={group.label} label={group.label}>
          {group.rows.map(user => <option key={user.username} value={user.username}>{optionLabel(user)}</option>)}
        </optgroup>
      ))}
    </>
  );
}
