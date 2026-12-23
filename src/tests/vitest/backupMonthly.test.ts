// @vitest-environment node
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { gzipSync } from 'zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { alertPattern, alertText, monitorHarness } from './helpers/monitorHarness';

// Package 10 (server upkeep): one backup of every Jalali month outlives the 30 days of the daily ones, on the server and
// on the encrypted remote. The real scripts run in made-up folders with a fake rclone. Test names are English.
const ROOT = path.resolve(__dirname, '../../..');
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const FAKE_RCLONE = `#!/bin/bash
echo "$*" >> "$FAKE_RCLONE_LOG"
case "$1" in
  listremotes) echo "papital-crypt: crypt" ;;
  copyto) [ ! -f "$FAKE_REMOTE_DIR/.down" ] || exit 1; n="\${3##*/}"; cp -p "$2" "$FAKE_REMOTE_DIR/\${n##*:}" ;;
  lsl) for f in "$FAKE_REMOTE_DIR"/*; do [ -f "$f" ] && printf '%9d 2026-10-09 02:30:00.000000000 %s\\n' "$(stat -c %s "$f")" "\${f##*/}"; done; true ;;
  delete) ;;
  *) exit 1 ;;
esac
`;

interface Report { state: string; at: number; lastOkAt: number | null; backup: string; error: string }

function setup(envLines = 'BACKUP_RCLONE_REMOTE=papital-crypt:\n') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'monthly-'));
  dirs.push(dir);
  const app = path.join(dir, 'app'), backups = path.join(dir, 'backups'), remote = path.join(dir, 'remote'), bin = path.join(dir, 'bin');
  for (const d of [path.join(app, 'logs'), backups, remote, bin]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(bin, 'rclone'), FAKE_RCLONE, { mode: 0o755 });
  fs.writeFileSync(path.join(app, '.env'), `ERP_SECRETS_KEY=k-1\n${envLines}`);
  // the clock of the script: an hour after the last backup made, unless a test moves it
  const clock = path.join(dir, 'clock');
  fs.writeFileSync(path.join(bin, 'date'), `#!/bin/bash\n[ "$*" != "+%s" ] || [ ! -f "${clock}" ] || exec cat "${clock}"\nexec /bin/date "$@"\n`, { mode: 0o755 });
  const setClock = (seconds: number) => fs.writeFileSync(clock, `${seconds}\n`);
  const rcloneLog = path.join(dir, 'rclone.log');
  const env: NodeJS.ProcessEnv = {
    ...process.env, TZ: 'UTC', PATH: `${bin}:${process.env.PATH}`, APP_DIR: app, BACKUP_DIR: backups,
    FAKE_REMOTE_DIR: remote, FAKE_RCLONE_LOG: rcloneLog,
  };
  for (const key of ['BACKUP_RCLONE_REMOTE', 'BACKUP_MONTHLY_KEEP', 'BACKUP_MONTHLY_REPORT', 'BACKUP_MONTHLY_OFFSITE_DAYS', 'NIGHTLY_VERIFY_REPORT']) delete env[key];
  /** A finished daily backup of a UTC time, as scripts/backup.sh leaves it */
  const daily = (iso: string) => {
    const at = new Date(iso);
    const name = `erp_daily_${at.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '_')}`;
    fs.writeFileSync(path.join(backups, `${name}.dump.gz`), gzipSync(`dump of ${iso}`));
    fs.writeFileSync(path.join(backups, `${name}.manifest`), 'manifest');
    fs.writeFileSync(path.join(backups, `${name}_uploads.tar.gz`), 'uploads');
    fs.writeFileSync(path.join(backups, '.last_daily_ok'), `${at.getTime() / 1000} ${name}\n`);
    setClock(at.getTime() / 1000 + 3600);
    return name;
  };
  const run = (extra: Record<string, string> = {}) =>
    spawnSync('bash', [path.join(ROOT, 'scripts/backup-monthly.sh')], { encoding: 'utf8', env: { ...env, ...extra } });
  const report = () => JSON.parse(fs.readFileSync(path.join(app, 'logs/backup-monthly.json'), 'utf8')) as Report;
  const kept = () => fs.readdirSync(path.join(backups, 'monthly')).filter(f => f.endsWith('.dump.gz')).sort();
  return { dir, app, backups, remote, rcloneLog, setClock, daily, run, report, kept };
}

describe('backup_monthly: the first good backup of each Jalali month is kept', () => {
  it('keeps one set a month, sends it to the remote with the .env, and is quiet the other nights', () => {
    const s = setup();
    const name = s.daily('2026-11-22T02:30:00Z'); // 1 Azar 1405
    const r = s.run();
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
    expect(s.kept()).toEqual(['erp_monthly_20261122_023000.dump.gz']);
    // a hard link: no room taken while the daily one is there, and it outlives it
    expect(fs.statSync(path.join(s.backups, `${name}.dump.gz`)).nlink).toBe(2);
    expect(fs.readdirSync(s.remote).sort()).toEqual([
      'erp_monthly_20261122_023000.dump.gz', 'erp_monthly_20261122_023000.env', 'erp_monthly_20261122_023000.manifest',
      'erp_monthly_20261122_023000_uploads.tar.gz',
    ]);
    expect(s.report()).toMatchObject({ state: 'ok', backup: 'erp_monthly_20261122_023000', error: '' });
    expect(fs.readFileSync(s.rcloneLog, 'utf8')).toMatch(/^delete papital-crypt: --min-age 400d --include erp_monthly_\*$/m);
    // the daily off-server time is the monitor's proof for the daily copy: this upload never refreshes it
    expect(fs.existsSync(path.join(s.backups, '.last_offsite_ok'))).toBe(false);

    fs.writeFileSync(s.rcloneLog, '');
    s.daily('2026-12-20T02:30:00Z'); // 29 Azar: the same month
    expect(s.run().status).toBe(0);
    expect(s.kept()).toHaveLength(1);
    expect(fs.readFileSync(s.rcloneLog, 'utf8')).toBe('');
  });

  it('the month is the one of Tehran, and the first backup of Farvardin is a yearly one that no count removes', () => {
    const s = setup('');
    s.daily('2026-12-21T20:29:00Z'); // 23:59 of 30 Azar in Tehran
    expect(s.run().status).toBe(0);
    s.daily('2026-12-21T20:31:00Z'); // 00:01 of 1 Dey
    expect(s.run().status).toBe(0);
    expect(s.kept()).toEqual(['erp_monthly_20261221_202900.dump.gz', 'erp_monthly_20261221_203100.dump.gz']);
    s.daily('2027-03-21T02:30:00Z'); // 1 Farvardin 1406
    expect(s.run({ BACKUP_MONTHLY_KEEP: '1' }).status).toBe(0);
    s.daily('2027-04-22T02:30:00Z');
    expect(s.run({ BACKUP_MONTHLY_KEEP: '1' }).status).toBe(0);
    expect(s.kept()).toEqual(['erp_monthly_20270422_023000.dump.gz', 'erp_yearly_20270321_023000.dump.gz']);
    expect(fs.readdirSync(path.join(s.backups, 'monthly')).filter(f => f.includes('20261221'))).toEqual([]);
  });

  it('a backup the nightly check could not restore is not kept; the next good one is', () => {
    const s = setup('');
    const bad = s.daily('2026-11-22T02:30:00Z');
    const nightly = path.join(s.app, 'logs/nightly-verify.json');
    fs.writeFileSync(nightly, JSON.stringify({ backupFile: `${bad}.dump.gz`, failure: 'restore' }));
    expect(s.run().status).toBe(1);
    expect(s.report()).toMatchObject({ state: 'failed', error: 'not-restorable' });
    expect(s.kept()).toEqual([]);
    const good = s.daily('2026-11-23T02:30:00Z');
    fs.writeFileSync(nightly, JSON.stringify({ backupFile: `${good}.dump.gz`, failure: null }));
    expect(s.run().status).toBe(0);
    expect(s.kept()).toEqual(['erp_monthly_20261123_023000.dump.gz']);
  });

  it('a failed upload fails the run, keeps the last good time and is tried again the next night', () => {
    const s = setup();
    s.daily('2026-10-23T02:30:00Z');
    expect(s.run().status).toBe(0);
    const okAt = s.report().lastOkAt;
    fs.writeFileSync(path.join(s.remote, '.down'), '');
    s.daily('2026-11-22T02:30:00Z');
    expect(s.run().status).toBe(1);
    expect(s.report()).toMatchObject({ state: 'failed', error: 'offsite-failed', lastOkAt: okAt });
    expect(s.kept()).toHaveLength(2);
    fs.rmSync(path.join(s.remote, '.down'));
    expect(s.run().status).toBe(0);
    expect(fs.readdirSync(s.remote)).toContain('erp_monthly_20261122_023000.dump.gz');
  });

  it('no finished daily backup, a damaged one or a bad setting is a failure that says so', () => {
    const none = setup('');
    expect(none.run().status).toBe(1);
    expect(none.report().error).toBe('no-backup');
    const damaged = setup('');
    const name = damaged.daily('2026-11-22T02:30:00Z');
    fs.writeFileSync(path.join(damaged.backups, `${name}.dump.gz`), 'not gzip');
    expect(damaged.run().status).toBe(1);
    expect(damaged.report().error).toBe('damaged');
    // the month is not lost by it: the next good night is kept
    damaged.daily('2026-11-23T02:30:00Z');
    expect(damaged.run().status).toBe(0);
    expect(damaged.kept()).toEqual(['erp_monthly_20261123_023000.dump.gz']);
    // backups that stopped are not reported as good by an old marker
    damaged.setClock(Date.parse('2026-11-26T05:30:00Z') / 1000);
    expect(damaged.run().status).toBe(1);
    expect(damaged.report().error).toBe('stale-backup');
    const setting = setup('');
    setting.daily('2026-11-22T02:30:00Z');
    expect(setting.run({ BACKUP_MONTHLY_KEEP: '0' }).status).toBe(1);
    expect(setting.report().error).toBe('bad-setting');
  });

  it('the cron file runs it as the user of the backups, after the nightly check, and keeps a time set earlier', () => {
    const s = setup('');
    const cron = path.join(s.dir, 'cron');
    const user = os.userInfo().username;
    const install = (extra: Record<string, string> = {}) => spawnSync('bash', [path.join(ROOT, 'scripts/install-ops-cron.sh'), user],
      { encoding: 'utf8', env: { ...process.env, CRON_FILE: cron, APP_DIR: ROOT, ...extra } });
    const r = install();
    expect(r.status, r.stderr).toBe(0);
    expect(fs.readFileSync(cron, 'utf8')).toContain(`30 5 * * * ${user} bash ${ROOT}/scripts/backup-monthly.sh >> ${ROOT}/logs/backup-monthly.log 2>&1`);
    install({ BACKUP_MONTHLY_HOUR: '6', BACKUP_MONTHLY_MINUTE: '10' });
    install();
    expect(fs.readFileSync(cron, 'utf8')).toMatch(/^10 6 \* \* \* .*backup-monthly\.sh/m);
    expect(install({ BACKUP_MONTHLY_HOUR: '24' }).status).toBe(1);
  });

  it('jobs asked for as root are written for the user of the service once it has one', () => {
    const s = setup('');
    const cron = path.join(s.dir, 'cron');
    const install = (serviceUser: string) => {
      fs.writeFileSync(path.join(s.dir, 'bin/systemctl'), `#!/bin/bash\necho "${serviceUser}"\n`, { mode: 0o755 });
      const r = spawnSync('bash', [path.join(ROOT, 'scripts/install-ops-cron.sh'), 'root'],
        { encoding: 'utf8', env: { ...process.env, PATH: `${path.join(s.dir, 'bin')}:${process.env.PATH}`, CRON_FILE: cron, APP_DIR: s.app } });
      expect(r.status, r.stderr).toBe(0);
      return fs.readFileSync(cron, 'utf8');
    };
    fs.mkdirSync(path.join(s.app, 'scripts'));
    fs.writeFileSync(path.join(s.app, 'scripts/backup.sh'), '');
    if (process.getuid?.() === 0) {
      // what root's jobs left in the folders of that user goes to it; a folder of another user is left alone
      const uid = Number(spawnSync('id', ['-u', 'daemon'], { encoding: 'utf8' }).stdout);
      fs.writeFileSync(path.join(s.app, '.env'), `BACKUP_DIR=${s.backups}\n`);
      const marker = path.join(s.backups, '.last_daily_ok');
      fs.writeFileSync(marker, 'x');
      install('daemon');
      expect(fs.statSync(marker).uid).toBe(0);
      fs.chownSync(s.backups, uid, uid);
      install('daemon');
      expect(fs.statSync(marker).uid).toBe(uid);
    }
    expect(install('daemon')).toMatch(/^30 2 \* \* \* daemon bash /m);
    expect(install('')).toMatch(/^30 2 \* \* \* root bash /m);
  });
});

describe('backup_monthly_monitor: the monitor reports a monthly backup that failed or stopped running', () => {
  const h = monitorHarness();
  const reportFile = () => path.join(h.dir, 'logs/backup-monthly.json');
  const writeReport = (state: string, lastOkAt: number | null, error = '', file = reportFile()) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `{"version":1,"state":"${state}","at":1,"lastOkAt":${lastOkAt},"backup":"","error":"${error}"}\n`);
  };
  const now = () => Math.floor(Date.now() / 1000);
  const state = (name: string) => path.join(h.stateDir, name);
  const writeState = (name: string, value: string) => {
    fs.mkdirSync(h.stateDir, { recursive: true });
    fs.writeFileSync(state(name), `${value}\n`);
  };
  const JOB = '30 5 * * * root bash /x/scripts/backup-monthly.sh\n';
  const writeCron = (text: string) => {
    fs.mkdirSync(path.join(h.dir, 'cron.d'), { recursive: true });
    fs.writeFileSync(path.join(h.dir, 'cron.d/papital-erp'), text);
  };

  it('a scheduled job that never reported is reported after 36 hours, counted from when its line appeared', async () => {
    h.fresh();
    writeCron(JOB);
    // the monitor itself has run for months; what stands for the wait is not a time (or is not readable)
    writeState('first_run', String(now() - 9_000_000));
    writeState('monthly_awaited', 'x');
    await h.monitor();
    const awaited = state('monthly_awaited');
    expect(Math.abs(Number(fs.readFileSync(awaited, 'utf8')) - now())).toBeLessThan(60);
    writeState('monthly_awaited', String(now() - 35 * 3600));
    await h.monitor();
    expect(h.srv.sent.join('\n')).not.toContain(alertText('monthly_missing'));
    writeState('monthly_awaited', String(now() - 37 * 3600));
    await h.monitor();
    expect(h.srv.sent.join('\n')).toContain(alertText('monthly_missing'));
    writeReport('ok', now());
    await h.monitor();
    expect(fs.existsSync(awaited)).toBe(false);
  });

  it('is silent without a report and with a fresh good one', async () => {
    h.fresh();
    expect((await h.monitor()).out).not.toContain('monthly');
    writeReport('ok', now() - 3600);
    await h.monitor();
    expect(h.srv.sent).toEqual([]);
  });

  it('reports a failed run once, then that it is put right', async () => {
    h.fresh();
    writeReport('failed', now() - 3600);
    await h.monitor();
    await h.monitor();
    expect(h.srv.sent).toHaveLength(1);
    expect(h.srv.sent[0]).toContain(alertText('monthly_failed'));
    writeReport('ok', now());
    await h.monitor();
    expect(h.srv.sent).toHaveLength(2);
    expect(h.srv.sent[1]).toContain(alertText('monthly_ok'));
  });

  it('without a job and a report nothing stays of an earlier alert or wait', async () => {
    for (const cron of [`# ${JOB}`, '0 2 * * * root bash /x/scripts/backup.sh\n']) {
      h.fresh();
      writeCron(cron);
      writeState('monthly_awaited', String(now() - 90 * 3600));
      writeState('check_monthly', `${now() - 90 * 3600} ${now() - 90 * 3600}`);
      await h.monitor();
      expect(h.srv.sent.join('\n')).not.toContain(alertText('monthly_missing'));
      expect(fs.existsSync(state('monthly_awaited'))).toBe(false);
      expect(fs.existsSync(state('check_monthly'))).toBe(false);
    }
  });

  it('waits for the first daily backup of a new server, but not longer than 36 hours', async () => {
    h.fresh();
    writeReport('failed', null, 'no-backup');
    await h.monitor();
    expect(h.srv.sent).toEqual([]);
    writeState('first_run', String(now() - 37 * 3600));
    await h.monitor();
    expect(h.srv.sent.join('\n')).toContain(alertText('monthly_failed'));
    // another failure of a new server is told at once
    h.fresh();
    writeReport('failed', null, 'damaged');
    await h.monitor();
    expect(h.srv.sent.join('\n')).toContain(alertText('monthly_failed'));
  });

  it('reports a job that has not finished for 36 hours, and a report it cannot read', async () => {
    h.fresh();
    // a long upload: the last good run is of the day before
    writeReport('ok', now() - 35 * 3600);
    await h.monitor();
    expect(h.srv.sent).toEqual([]);
    writeReport('ok', now() - 37 * 3600);
    await h.monitor();
    expect(h.srv.sent.join('\n')).toMatch(alertPattern('monthly_stale'));
    // a path of .env is below the app directory
    h.fresh('BACKUP_MONTHLY_REPORT=other/monthly.json\n');
    writeReport('', null, '', path.join(h.dir, 'other/monthly.json'));
    await h.monitor();
    expect(h.srv.sent.join('\n')).toContain(alertText('monthly_unreadable'));
  });
});
