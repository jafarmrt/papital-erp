// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compareRehearsal, isMissingFromSchema, type HealthStatus, type RehearsalSnapshot } from '../../db/upgradeRehearsal';

// v12: what the owner sees while a server is updated. A real update printed 2,500 lines: git's list of 1,489 files, the
// name of every built file, npm's advice to run `npm audit fix --force`, warnings meant for developers; the updater's own
// messages were lost in them, nothing said what was left to do, and six data findings read as damage done by the update.
// The real scripts run here, with npm, npx, systemctl and sudo stubbed.

const ROOT = path.resolve(__dirname, '../../..');
const HAS_RSYNC = spawnSync('bash', ['-c', 'command -v rsync'], { encoding: 'utf8' }).status === 0;
function itRunsUpdate(name: string, fn: () => unknown) {
  it(name, ctx => {
    ctx.skip(!HAS_RSYNC && !process.env.CI, 'rsync is not installed and update.sh copies the source with it');
    return fn();
  });
}

let dir = '';
afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = ''; });
const write = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
const read = (file: string) => readFileSync(file, 'utf8');
const GIT_ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
function stub(bin: string, name: string, text: string) { write(path.join(bin, name), `#!/usr/bin/env bash\n${text}`); chmodSync(path.join(bin, name), 0o755); }

const NPM_NOISE = `case "$1" in
  ci) echo "npm warn deprecated something@1.0.0"; echo "ci-args $*"; mkdir -p node_modules ;;
  run) echo "NODE_ENV of the build: [$NODE_ENV]"; echo "dist/assets/chunk-abc.js 1.00 kB"
       if [ -n "$STUB_BUILD_FAILS" ]; then echo "the reason of the failure"; exit 3; fi
       mkdir -p dist && echo '// new' > dist/server.cjs ;;
esac
`;

/** A server on v1.0.0 whose branch has v2.0.0 with one new migration */
function server() {
  dir = mkdtempSync(path.join(tmpdir(), 'update-messages-'));
  const [origin, work, app, bin] = ['origin.git', 'work', 'app', 'bin'].map(n => path.join(dir, n));
  git(dir, ['init', '-q', '--bare', '-b', 'master', origin]);
  git(dir, ['clone', '-q', origin, work]);
  for (const f of ['update.sh', 'scripts/update-steps.sh', 'scripts/env-file.sh', 'scripts/ops-lock.sh', 'scripts/ensure-env-secrets.sh', 'scripts/untrack-node-modules-link.sh']) {
    mkdirSync(path.dirname(path.join(work, f)), { recursive: true });
    copyFileSync(path.join(ROOT, f), path.join(work, f));
  }
  write(path.join(work, 'scripts/verify-startup.sh'), 'echo "startup ok"\n');
  write(path.join(work, '.gitignore'), 'dist\ndist.prev\nnode_modules\nnode_modules.prev\n.env\n*.log\n.update.lock\n');
  write(path.join(work, 'server.ts'), '');
  write(path.join(work, 'package.json'), '{\n  "name": "x",\n  "version": "1.0.0"\n}\n');
  write(path.join(work, 'package-lock.json'), '{}\n');
  const push = (message: string) => { git(work, ['add', '-A']); git(work, ['commit', '-q', '-m', message]); git(work, ['push', '-q', 'origin', 'HEAD:master']); };
  push('one');
  git(dir, ['clone', '-q', origin, app]);
  write(path.join(work, 'package.json'), '{\n  "name": "x",\n  "version": "2.0.0"\n}\n');
  write(path.join(work, 'drizzle/0001_new.sql'), 'SELECT 1;');
  write(path.join(work, 'src/some-new-file.ts'), '');
  push('two');
  write(path.join(app, 'dist/server.cjs'), '// old');
  write(path.join(app, 'node_modules/marker'), 'old');
  write(path.join(app, '.env'), `PORT=3999\nERP_SECRETS_KEY=${'a'.repeat(64)}\n`);
  stub(bin, 'npm', NPM_NOISE);
  stub(bin, 'systemctl', '[ "$1" = list-unit-files ] && echo "papital-erp.service enabled"\nexit 0\n');
  stub(bin, 'sudo', 'exec "$@"\n');
  return { app, bin, units: path.join(dir, 'units'), site: path.join(dir, 'site'), reboot: path.join(dir, 'reboot-required') };
}
function update(s: ReturnType<typeof server>, extraEnv: Record<string, string> = {}) {
  const run = spawnSync('bash', [path.join(s.app, 'update.sh'), '--no-backup'], {
    cwd: dir, encoding: 'utf8',
    env: { ...process.env, ...GIT_ENV, PATH: `${s.bin}:${process.env.PATH}`, APP_DIR: s.app, NODE_ENV: '', STUB_BUILD_FAILS: '',
      SYSTEMD_UNIT_DIR: s.units, SITE_ROOT: s.site, UPDATE_REBOOT_FILE: s.reboot, CRON_FILE: path.join(dir, 'cron'), ...extraEnv },
  });
  const logFile = /log file: (\S+)/.exec(run.stdout)?.[1] ?? '';
  return { ...run, log: read(logFile), logFile };
}

describe('update_messages_v12', () => {
  itRunsUpdate('the terminal shows the updater\'s own messages; what npm, the build and git print is not on it', () => {
    const run = update(server());
    expect(run.status, run.stdout + run.stderr).toBe(0);
    for (const noise of ['npm warn deprecated', 'dist/assets/chunk-abc.js', 'some-new-file.ts', 'create mode']) expect(run.stdout).not.toContain(noise);
    expect(run.log).toContain('npm warn deprecated');
    expect(run.log).toContain('dist/assets/chunk-abc.js');
    expect(run.log).toContain('ci-args ci --include=dev --no-audit --no-fund');
    expect(run.log).toContain('NODE_ENV of the build: [production]');
    expect(run.stdout).toContain('New source in place: v1.0.0 -> v2.0.0 (1 change(s), 1 new database migration(s)).');
  });

  itRunsUpdate('a build that fails says why on the terminal', () => {
    const run = update(server(), { STUB_BUILD_FAILS: '1' });
    expect(run.status).toBe(1);
    expect(run.stdout).toContain('exit code 3');
    expect(run.stdout).toContain('the reason of the failure');
    expect(run.stdout).toContain('Build failed - the service was NOT restarted');
  });

  itRunsUpdate('a run after one that stopped behind the pull still says what is new, and the same files under a newer commit count as built', () => {
    const s = server();
    write(path.join(s.app, 'dist/.source-commit'), git(s.app, ['rev-parse', 'HEAD']));
    expect(update(s, { STUB_BUILD_FAILS: '1' }).status).toBe(1);
    rmSync(path.join(s.app, '.build-next'), { recursive: true, force: true });
    const again = update(s);
    expect(again.status, again.stdout + again.stderr).toBe(0);
    expect(again.stdout).toContain('New source in place: v1.0.0 -> v2.0.0 (1 change(s), 1 new database migration(s)).');
    const work = path.join(dir, 'work');
    git(work, ['commit', '-q', '--allow-empty', '-m', 'no file changed']);
    git(work, ['push', '-q', 'origin', 'HEAD:master']);
    expect(update(s).stdout).toContain('dist/ is already built from this source');
    expect(read(path.join(s.app, 'dist/.source-commit'))).toBe(git(s.app, ['rev-parse', 'HEAD']));
  });

  itRunsUpdate('ends with the version, the log file and what is left to do', () => {
    const s = server();
    write(path.join(s.units, 'papital-storefront.service'), '');
    write(path.join(s.site, 'current/RELEASE'), 'erp_version=1.0.0\ncommit=0123456789\n');
    write(s.reboot, '');
    const run = update(s);
    expect(run.status, run.stdout + run.stderr).toBe(0);
    const end = run.stdout.slice(run.stdout.indexOf('UPDATE COMPLETE'));
    expect(end).toContain('v1.0.0 -> v2.0.0 (running)');
    expect(end).toContain(run.logFile);
    expect(end).toContain('- Backup skipped by --no-backup flag.');
    expect(end).toContain('The shop site still runs its earlier release. Update it now: sudo bash deploy/storefront/storefront.sh update');
    expect(end).toContain('sudo reboot');
  });

  it('names only what is still open: a settled retry, a site on this version and a server that needs no restart are left out', () => {
    const s = server();
    const log = path.join(dir, 'run.log');
    write(log, '[2026-12-31 08:55:00] WARN: npm ci failed (most likely the network); retrying in 20s (attempt 2 of 3)...\n[2026-12-31 08:56:00] OK: fine\nnpm warn deprecated x\n');
    write(path.join(s.units, 'papital-storefront.service'), '');
    write(path.join(s.site, 'current/RELEASE'), `commit=${git(s.app, ['rev-parse', '--short=10', 'HEAD'])}`);
    const lines = () => execFileSync('bash', ['-c', `set -euo pipefail; source "${ROOT}/scripts/update-steps.sh"; update_attention_lines "$1" "$2"`, 'x', s.app, log],
      { encoding: 'utf8', env: { ...process.env, SYSTEMD_UNIT_DIR: s.units, SITE_ROOT: s.site, UPDATE_REBOOT_FILE: s.reboot } });
    expect(lines()).toBe('');
    // scripts/backup.sh writes the time as `date` prints it
    write(log, '[Thu Dec 31 08:54:26 CET 2026] WARNING: 2 active attachment file(s) are already missing on disk\n');
    expect(lines()).toBe('2 active attachment file(s) are already missing on disk\n');
    write(log, '[2026-12-31 08:55:00] WARNING: started without these steps: ["seed"]\n');
    expect(lines()).toBe('started without these steps: ["seed"]\n');
  });
});

describe('storefront_update_after_a_stopped_erp_update_v12', () => {
  /** `storefront.sh package` builds a release as `update` does, without root or systemd */
  function buildSite(erpBuiltFrom: 'HEAD' | 'HEAD~1', extraEnv: Record<string, string> = {}) {
    dir = mkdtempSync(path.join(tmpdir(), 'site-build-'));
    const [erp, bin] = [path.join(dir, 'erp'), path.join(dir, 'bin')];
    for (const f of ['scripts/update-steps.sh', 'scripts/env-file.sh']) { mkdirSync(path.join(erp, 'scripts'), { recursive: true }); copyFileSync(path.join(ROOT, f), path.join(erp, f)); }
    write(path.join(erp, 'storefront/package-lock.json'), '{}');
    write(path.join(erp, 'storefront/package.json'), '{}');
    write(path.join(erp, 'storefront/server.mjs'), '');
    write(path.join(erp, 'src/lib/storefront/a.ts'), '');
    write(path.join(erp, 'package.json'), '{"version":"1.0.0"}');
    git(dir, ['init', '-q', erp]);
    git(erp, ['add', '-A']);
    git(erp, ['commit', '-q', '-m', 'one']);
    write(path.join(erp, 'package.json'), '{"version":"2.0.0"}');
    git(erp, ['commit', '-q', '-am', 'two']);
    write(path.join(erp, 'dist/.source-commit'), git(erp, ['rev-parse', erpBuiltFrom]));
    stub(bin, 'npm', 'echo "npm noise"; [ -z "$STUB_NPM_FAILS" ] || { echo "npm says why"; exit 1; }; mkdir -p node_modules\n');
    stub(bin, 'npx', 'echo "Future Flag Warning"; mkdir -p build\n');
    return spawnSync('bash', [path.join(ROOT, 'deploy/storefront/storefront.sh'), 'package', '--out', path.join(dir, 'out')], {
      encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, SOURCE_DIR: erp, TMPDIR: dir, STUB_NPM_FAILS: '', ...extraEnv },
    });
  }

  it('refuses to build the site from a source the running ERP was not built from', () => {
    const run = buildSite('HEAD~1');
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('its update did not finish. Nothing was changed on the site.');
    expect(existsSync(path.join(dir, 'out')) && spawnSync('ls', [path.join(dir, 'out')], { encoding: 'utf8' }).stdout).toBe('');
    expect(buildSite('HEAD~1', { ALLOW_ERP_MISMATCH: '1' }).status).toBe(0);
  });

  it('builds quietly when the ERP is up to date, and says why when npm fails', () => {
    const run = buildSite('HEAD');
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout + run.stderr).not.toMatch(/npm noise|Future Flag Warning/);
    const failed = buildSite('HEAD', { STUB_NPM_FAILS: '1' });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('npm says why');
    expect(failed.stderr).toContain('The storefront build failed; nothing was changed.');
  });
});

describe('upgrade_rehearsal_messages_v12', () => {
  const empty = (): RehearsalSnapshot => ({ totals: new Map(), labels: new Map(), sections: new Set(), rowCounts: new Map(), notValid: new Map(), unavailable: [] });
  const h = (status: HealthStatus['status'], count: number): HealthStatus => ({ status, count });

  it('says which findings were there last night, before the update, and which were not', () => {
    const after = new Map([['old_one', h('warning', 1)], ['grown', h('warning', 3)], ['brand_new', h('warning', 1)]]);
    const lastNight = new Map([['old_one', h('warning', 1)], ['grown', h('warning', 2)]]);
    const { notices, problems } = compareRehearsal(empty(), empty(), null, after, lastNight);
    expect(problems).toEqual([]);
    expect(notices[0]).toContain('the same last night, before this update');
    expect(notices[1]).toContain('DIFFERENT from last night (warning, 2 issue(s))');
    expect(notices[2]).toContain('a new check of this version');
    expect(compareRehearsal(empty(), empty(), null, after).notices[0]).toBe('health check old_one after the upgrade: warning, 1 issue(s)');
  });

  it('knows a column the migrations are about to add from a real failure', () => {
    const failed = (code: string) => new Error('Failed query: select 1', { cause: Object.assign(new Error('column "version" does not exist'), { code }) });
    expect(isMissingFromSchema(failed('42703'))).toBe(true);
    expect(isMissingFromSchema(failed('42P01'))).toBe(true);
    expect(isMissingFromSchema(failed('57014'))).toBe(false);
    expect(isMissingFromSchema(new Error('connection refused'))).toBe(false);
  });
});

describe('go_live_verify_status_v12', () => {
  const script = read(path.join(ROOT, 'scripts/go-live-verify.sh'));
  const status = (counts: string) => spawnSync('bash', ['-c', `${counts}\n${script.slice(script.indexOf('# ---------- Summary'))}`], { encoding: 'utf8' });

  it('asks for the [WARN] lines only when there are some', () => {
    expect(status('PASS=30 FAIL=0 WARN=0').stdout).toContain('READY. Every check passed; nothing to do.');
    expect(status('PASS=29 FAIL=0 WARN=1').stdout).toContain('READY, with 1 warning(s)');
    expect(status('PASS=29 FAIL=1 WARN=0').status).toBe(1);
  });
});
