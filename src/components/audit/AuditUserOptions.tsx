import type { ActivityLogUserOption } from '../../hooks/queries/useActivityLogQueries';

const optionLabel = (user: ActivityLogUserOption) => (user.fullName ? `${user.fullName} (${user.username})` : user.username);

/** The names of the user filter: the live accounts first, then the names that are no account (the program, the site, a mistyped sign-in) */
export function AuditUserOptions({ users }: { users: ActivityLogUserOption[] }) {
  const groups = [
    { label: 'کاربران', rows: users.filter(user => user.isAccount) },
    { label: 'نام‌های بدون حساب فعال', rows: users.filter(user => !user.isAccount) },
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
