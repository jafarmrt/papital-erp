/**
 * A command that writes to the log folder, started as root on a server whose service has its own user: the user id it has to run
 * as, else null. A log file of today made by root could not be opened by the service, which would then not start again.
 */
export function serviceUidInstead(currentUid: number | undefined, logFolderUid: number | null): number | null {
  return currentUid === 0 && logFolderUid ? logFolderUid : null;
}
