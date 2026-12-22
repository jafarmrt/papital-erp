import 'dotenv/config';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { terminalLine } from '../src/lib/terminalText.js';
import { serviceUidInstead } from '../src/services/auth/serviceUser.js';

/**
 * The way back for a system admin who cannot sign in, run on the server itself (docs/rules/security.md «Second Sign-in Step»).
 *   npm run users:reset-admin                              <- lists the system admin accounts, changes nothing
 *   npm run users:reset-admin -- --username=NAME --apply   <- a temporary password for that account, second step off
 */

function serviceUserInstead(): string | null {
  const logDir = process.env.LOG_DIR || path.join(process.cwd(), 'logs');
  const uid = serviceUidInstead(process.getuid?.(), fs.existsSync(logDir) ? fs.statSync(logDir).uid : null);
  return uid === null ? null : execFileSync('id', ['-un', String(uid)], { encoding: 'utf8' }).trim();
}

async function main(): Promise<void> {
  const serviceUser = serviceUserInstead();
  if (serviceUser) {
    console.error('Run it as the user of the service, not as root. Nothing changed. Run:');
    console.error(terminalLine(`  sudo -u ${serviceUser} -H npm run users:reset-admin${process.argv.length > 2 ? ` -- ${process.argv.slice(2).join(' ')}` : ''}`));
    process.exitCode = 1;
    return;
  }
  // loaded only now, because the logger opens its files when it is loaded
  const { listAdminAccounts, resetAdminAccess } = await import('../src/services/auth/adminAccessReset.js');
  const { pool } = await import('../src/db/drizzle.js');
  try {
    const username = process.argv.find(arg => arg.startsWith('--username='))?.slice('--username='.length).trim() ?? '';
    if (!username || !process.argv.includes('--apply')) {
      console.log('System admin accounts (nothing changed):');
      for (const a of await listAdminAccounts()) console.log(terminalLine(`  - ${a.username}${a.secondStep ? ' [second step on]' : ''}${a.locked ? ' [locked]' : ''}`));
      console.log('To give one a temporary password and turn its second step off, run:');
      console.log(terminalLine(`  npm run users:reset-admin -- --username=${username || 'NAME'} --apply`));
      return;
    }
    const done = await resetAdminAccess(username);
    if (done === null || done === 'several') {
      console.error(terminalLine(done === null
        ? `No system admin account is named ${username}. Nothing changed; run the command without options to see the names.`
        : `More than one system admin account fits ${username}. Nothing changed; write the name exactly as the list shows it.`));
      process.exitCode = 1;
      return;
    }
    console.log(terminalLine(`Done for ${done.username} (sign in with this name exactly). Temporary password, shown only now:`));
    console.log(`  ${done.password}`);
    console.log(done.secondStepWasOn ? '  The second sign-in step was turned off; turn it on again from the profile.' : '  The second sign-in step was not on.');
    console.log('  Its devices are signed out within half a minute; then sign in with it and choose a new password.');
    console.log('  If the page still says the sign-in is closed for some minutes, restart the service or wait.');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(terminalLine(`Failed: ${err instanceof Error ? err.message : String(err)}`));
  process.exitCode = 1;
});
