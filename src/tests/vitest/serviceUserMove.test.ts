// @vitest-environment node
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

// Package 10 (server upkeep): scripts/move-service-user.sh gives an earlier install the user a new install has. The change
// itself, its way back and a failed start run with real systemd in CI (linux-install); here are the parts a drift would break.
const ROOT = path.resolve(__dirname, '../../..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const isRoot = process.getuid?.() === 0;
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const HARDENING = /^(UMask|NoNewPrivileges|Private\w+|Protect\w+|Restrict\w+|Lock\w+|Capability\w+|SystemCall\w+|ReadWritePaths|ReadOnlyPaths)=.*$/gm;

describe('service_user_move: the layout of a new install, reached from an earlier one', () => {
  it('the drop-in has the same limits as the unit install.sh writes', () => {
    const unit = [...read('install.sh').matchAll(HARDENING)].map(m => m[0]).sort();
    const dropin = [...read('scripts/move-service-user.sh').matchAll(HARDENING)].map(m => m[0]).sort();
    expect(unit.length).toBeGreaterThan(8);
    expect(dropin).toEqual(unit);
  });

  it('the folders it hands over are those install.sh gives the service user', () => {
    const install = read('install.sh'), move = read('scripts/move-service-user.sh');
    for (const key of ['LOG_DIR', 'ATTACHMENTS_DIR', 'MEDIA_DIR', 'BACKUP_DIR']) {
      expect(install, key).toContain(key);
      expect(move, key).toContain(`env_value ${key}`);
    }
    for (const dir of ['public/uploads', '.attachments', 'media-library', 'logs', '/var/backups/erp']) {
      expect(install, dir).toContain(dir);
      expect(move, dir).toContain(dir);
    }
  });

  it('an unknown option is refused, and without root nothing starts', () => {
    const script = path.join(ROOT, 'scripts/move-service-user.sh');
    expect(spawnSync('bash', [script, '--aply'], { encoding: 'utf8' }).status).toBe(2);
    const asOther = isRoot ? spawnSync('bash', [script], { encoding: 'utf8', uid: 65534, gid: 65534 }) : spawnSync('bash', [script], { encoding: 'utf8' });
    expect(asOther.status).not.toBe(0);
    if (!isRoot) expect(asOther.stdout).toContain('Run it as root');
  });

  it('jobs update.sh runs as the service user read the rclone configuration of that user', () => {
    const update = read('update.sh');
    const body = update.slice(update.indexOf('as_service_user() {'), update.indexOf('\n}', update.indexOf('as_service_user() {')) + 2);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'as-user-'));
    dirs.push(dir);
    // runuser and id stand in for root's, so the function runs the same without root
    fs.writeFileSync(path.join(dir, 'runuser'), '#!/bin/bash\nshift 3\nexec "$@"\n', { mode: 0o755 });
    fs.writeFileSync(path.join(dir, 'id'), '#!/bin/bash\necho 0\n', { mode: 0o755 });
    const home = (user: string) => spawnSync('bash', ['-c', `${body}\nUPDATE_SERVICE_USER=${user}\nas_service_user sh -c 'echo "$HOME"'`],
      { encoding: 'utf8', env: { ...process.env, HOME: '/caller', PATH: `${dir}:${process.env.PATH}` } }).stdout.trim();
    const daemonHome = spawnSync('sh', ['-c', 'getent passwd daemon | cut -d: -f6'], { encoding: 'utf8' }).stdout.trim();
    expect(home('daemon')).toBe(daemonHome);
    expect(home('root')).toBe('/caller');
  });
});
