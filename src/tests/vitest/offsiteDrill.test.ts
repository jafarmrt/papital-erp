// @vitest-environment node
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

// Package 10 (server upkeep): the restore drill of the off-server copy. The real script runs with a fake rclone and a fake
// restore.sh; the restore itself is covered by the restore tests. Test names are English.
const ROOT = path.resolve(__dirname, '../../..');
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

// the remote opens only with the passwords its copies were made with, as a crypt remote does
const FAKE_RCLONE = `#!/bin/bash
echo "$*" >> "$FAKE_LOG"
echo "\${AS_USER:-root} $1" >> "$FAKE_LOG.users"
opens() { grep -qx 'password = ob:first' "$RCLONE_CONFIG" && grep -qx 'password2 = ob:second' "$RCLONE_CONFIG"; }
case "$1" in
  listremotes) echo "papital-crypt: crypt" ;;
  obscure) printf 'ob:'; cat ;;
  lsf) opens && ls "$FAKE_REMOTE_DIR"; true ;;
  lsl) for f in "$FAKE_REMOTE_DIR"/*; do printf '%9d x x %s\\n' "$(stat -c %s "$f")" "\${f##*/}"; done ;;
  copy) mkdir -p "$3"; cp "$FAKE_REMOTE_DIR"/\${7%\\*}* "$3/" ;;
  *) exit 1 ;;
esac
`;
const NEWEST = 'erp_daily_20261222_023000';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'offsite-drill-'));
  dirs.push(dir);
  const p = { app: path.join(dir, 'app'), remote: path.join(dir, 'remote'), bin: path.join(dir, 'bin'), work: path.join(dir, 'work'), config: path.join(dir, 'rclone.conf'), log: path.join(dir, 'calls') };
  for (const d of [path.join(p.app, 'logs'), path.join(p.app, 'scripts'), p.remote, p.bin, p.work]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(p.bin, 'rclone'), FAKE_RCLONE, { mode: 0o755 });
  fs.writeFileSync(path.join(p.app, 'scripts/restore.sh'), 'echo "$RESTORE_MODE $1" > "$APP_DIR/restored"; [ ! -f "$APP_DIR/bad" ]\n');
  fs.writeFileSync(path.join(p.app, '.env'), 'ERP_SECRETS_KEY=live-key\nBACKUP_RCLONE_REMOTE=papital-crypt:\n');
  fs.writeFileSync(p.config, '[papital-crypt]\ntype = crypt\nremote = gdrive:x\npassword = ob:first\npassword2 = ob:second\n');
  for (const name of ['erp_daily_20261221_023000', NEWEST]) {
    for (const part of ['.dump.gz', '.manifest', '_uploads.tar.gz']) fs.writeFileSync(path.join(p.remote, name + part), 'x');
    fs.writeFileSync(path.join(p.remote, `${name}.env`), 'ERP_SECRETS_KEY=live-key\n');
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env, PATH: `${p.bin}:${process.env.PATH}`, APP_DIR: p.app, RCLONE_CONFIG: p.config, BACKUP_DIR: path.join(dir, 'backups'),
    OFFSITE_DRILL_TMP: p.work, FAKE_REMOTE_DIR: p.remote, FAKE_LOG: p.log,
  };
  delete env.BACKUP_RCLONE_REMOTE;
  const run = (args: string[] = [], input = '') => {
    const r = spawnSync('bash', [path.join(ROOT, 'scripts/restore-offsite-drill.sh'), ...args], { encoding: 'utf8', env, input });
    // whatever happens, nothing it downloaded stays behind
    expect(fs.readdirSync(p.work)).toEqual([]);
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };
  return { ...p, run, result: path.join(p.app, 'logs/offsite-drill.json') };
}

describe('offsite_restore_drill: the newest off-server copy is downloaded and restored', () => {
  it('restores the newest copy in drill mode and writes the time of the drill', () => {
    const s = setup();
    const r = s.run();
    expect(r.status, r.out).toBe(0);
    expect(fs.readFileSync(path.join(s.app, 'restored'), 'utf8')).toMatch(new RegExp(`^drill .*/${NEWEST}\\.dump\\.gz\\n$`));
    expect(JSON.parse(fs.readFileSync(s.result, 'utf8'))).toMatchObject({ backup: NEWEST, keptPasswords: false });
    expect(r.out).not.toContain('live-key');
  });

  it('with the kept passwords only the typed ones are used, and they reach no command line and no output', () => {
    const s = setup();
    const config = fs.readFileSync(s.config, 'utf8');
    // every awk is recorded with its arguments: rclone can turn an obscured password back
    fs.writeFileSync(path.join(s.bin, 'awk'), `#!/bin/bash\necho "$*" >> "${s.log}"\nexec /usr/bin/awk "$@"\n`, { mode: 0o755 });
    const good = s.run(['--kept-passwords'], 'first\nsecond\n');
    expect(good.status, good.out).toBe(0);
    expect(JSON.parse(fs.readFileSync(s.result, 'utf8'))).toMatchObject({ keptPasswords: true });
    expect(fs.readFileSync(s.log, 'utf8')).not.toMatch(/first|second|ob:/);
    expect(good.out).not.toMatch(/ob:|\bfirst\b/);
    fs.rmSync(s.result);
    const wrong = s.run(['--kept-passwords'], 'first\nother\n');
    expect(wrong.status).toBe(1);
    expect(wrong.out).toContain('with the typed passwords');
    expect(fs.existsSync(s.result)).toBe(false);
    expect(fs.readFileSync(s.config, 'utf8')).toBe(config);
  });

  it('root runs rclone, and reads and writes its configuration, only as the owner of the backups', () => {
    const s = setup();
    // stand-ins for root's own commands: this process counts as root and the backups as another user's
    const shim = (name: string, body: string) => fs.writeFileSync(path.join(s.bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    shim('id', 'case "$*" in -u) echo 0 ;; -un) echo root ;; *) exec /usr/bin/id "$@" ;; esac');
    shim('stat', 'case "$*" in *backups) echo daemon ;; *logs) echo root ;; *) exec /usr/bin/stat "$@" ;; esac');
    shim('runuser', '[ "$2" = daemon ] || exit 1\nshift 3\nAS_USER=daemon exec "$@"');
    // whoever names a file of the owner on a command line is recorded: root must not open one by its path
    for (const tool of ['cat', 'sh', 'mktemp', 'test']) {
      shim(tool, `case "$*" in *rclone.conf*|*/copy/*) echo "\${AS_USER:-root} ${tool}" >> "$FAKE_LOG.users" ;; esac\nexec /usr/bin/${tool} "$@"`);
    }
    for (const args of [[], ['--kept-passwords']]) {
      const r = s.run(args, 'first\nsecond\n');
      expect(r.status, r.out).toBe(0);
    }
    const users = fs.readFileSync(`${s.log}.users`, 'utf8').trim().split('\n');
    expect(users).toContain('daemon cat');
    expect(users).toContain('daemon sh');
    expect(users.filter(l => !l.startsWith('daemon '))).toEqual([]);
  });

  it('a copy without its .env, with another secrets key or that does not restore fails the drill', () => {
    const missing = setup();
    fs.rmSync(path.join(missing.remote, `${NEWEST}.env`));
    expect(missing.run().out).toContain(`${NEWEST}.env is missing`);
    const other = setup();
    fs.writeFileSync(path.join(other.remote, `${NEWEST}.env`), 'ERP_SECRETS_KEY=other\n');
    expect(other.run().out).toContain('is not the one this server uses');
    const bad = setup();
    fs.writeFileSync(path.join(bad.app, 'bad'), '');
    expect(bad.run().out).toContain('did not pass the restore drill');
    for (const s of [missing, other, bad]) expect(fs.existsSync(s.result)).toBe(false);
  });

  it('an unknown option or kind stops before anything is read', () => {
    const s = setup();
    expect(s.run(['--kind', 'weekly']).status).toBe(2);
    expect(s.run(['--apply']).status).toBe(2);
    expect(fs.existsSync(s.log)).toBe(false);
  });
});
