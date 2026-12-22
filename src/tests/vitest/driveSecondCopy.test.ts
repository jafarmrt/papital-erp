// @vitest-environment node
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { describe, expect, it } from 'vitest';

// Package 10 (server upkeep): scripts/ops/drive-second-copy.gs runs in the owner's Google account. Here it runs against a
// made-up Drive that has only the calls the script uses.
const CODE = fs.readFileSync(path.resolve(__dirname, '../../../scripts/ops/drive-second-copy.gs'), 'utf8');
const HOUR = 3_600_000;

class FakeFile {
  trashed = false;
  constructor(public name: string, public size: number, public created: number, private drive: FakeDrive) {}
  isTrashed() { return this.trashed; }
  getName() { return this.name; }
  getSize() { return this.size; }
  getDateCreated() { return new Date(this.created); }
  makeCopy(name: string, folder: FakeFolder) {
    this.drive.copies += 1;
    if (this.drive.failAtCopy === this.drive.copies) throw new Error('quota');
    const f = new FakeFile(name, this.drive.shortCopies ? this.size - 1 : this.size, this.drive.now, this.drive);
    folder.files.push(f);
    return f;
  }
}
const iterator = <T,>(items: T[]) => { let i = 0; return { hasNext: () => i < items.length, next: () => items[i++] }; };
class FakeFolder {
  trashed = false;
  files: FakeFile[] = [];
  folders: FakeFolder[] = [];
  constructor(public name: string) {}
  isTrashed() { return this.trashed; }
  setTrashed(v: boolean) { this.trashed = v; }
  getName() { return this.name; }
  setName(v: string) { this.name = v; }
  getFiles() { return iterator(this.files); }
  getFolders() { return iterator([...this.folders]); }
  createFolder(name: string) { const f = new FakeFolder(name); this.folders.push(f); return f; }
}
class FakeDrive {
  now = 0;
  copies = 0;
  failAtCopy = 0;
  shortCopies = false;
  top: FakeFolder[] = [];
  mails: string[] = [];
  triggers: string[] = [];
  getFoldersByName(name: string) { return iterator(this.top.filter(f => f.name === name)); }
  createFolder(name: string) { const f = new FakeFolder(name); this.top.push(f); return f; }
}

interface Script { secondCopy(now: Date): { message: string; problem: string | null }; dailyRun(): void; setup(): void; daysToKeep(days: string[]): Record<string, boolean> }

function load(drive: FakeDrive): Script {
  const context: Record<string, unknown> = {
    DriveApp: drive,
    MailApp: { sendEmail: (_to: string, _subject: string, body: string) => { drive.mails.push(body); } },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
    ScriptApp: {
      getProjectTriggers: () => drive.triggers.map(name => ({ getHandlerFunction: () => name })),
      deleteTrigger: () => { drive.triggers.pop(); },
      newTrigger: (name: string) => ({ timeBased: () => ({ everyDays: () => ({ atHour: () => ({ create: () => { drive.triggers.push(name); } }) }) }) }),
    },
    console: { log: () => undefined, error: () => undefined },
  };
  vm.runInNewContext(CODE, context);
  return context as unknown as Script;
}

/** The nightly set of the server, uploaded at a time */
function upload(drive: FakeDrive, at: number, files = 4) {
  let source = drive.top.find(f => f.name === 'papital-erp-backup');
  if (!source) { source = new FakeFolder('papital-erp-backup'); drive.top.push(source); }
  for (let i = 0; i < files; i += 1) source.files.push(new FakeFile(`x${at}-${i}`, 100 + i, at + i * 60_000, drive));
}
const second = (drive: FakeDrive) => (drive.top.find(f => f.name === 'papital-erp-second-copy')?.folders ?? []).filter(f => !f.trashed);
const at = (iso: string) => new Date(iso);

describe('drive_second_copy: a weekly copy of the newest backup in a folder of the owner', () => {
  it('copies only the files of the newest night, once a week', () => {
    const drive = new FakeDrive();
    const script = load(drive);
    upload(drive, at('2026-12-21T02:35:00Z').getTime());
    upload(drive, at('2026-12-22T02:35:00Z').getTime());
    expect(script.secondCopy(at('2026-12-22T06:00:00Z')).problem).toBeNull();
    expect(second(drive).map(f => f.name)).toEqual(['2026-12-22']);
    expect(second(drive)[0].files.map(f => f.name).sort()).toEqual([0, 1, 2, 3].map(i => `x${at('2026-12-22T02:35:00Z').getTime()}-${i}`));
    upload(drive, at('2026-12-28T02:35:00Z').getTime());
    script.secondCopy(at('2026-12-28T06:00:00Z'));
    expect(second(drive)).toHaveLength(1);
    upload(drive, at('2026-12-29T02:35:00Z').getTime());
    script.secondCopy(at('2026-12-29T06:00:00Z'));
    expect(second(drive).map(f => f.name)).toEqual(['2026-12-22', '2026-12-29']);
  });

  it('a slow night, and the monthly backup after the daily one, are copied whole; the night before is not', () => {
    const drive = new FakeDrive();
    const script = load(drive);
    upload(drive, at('2026-12-21T02:35:00Z').getTime());
    upload(drive, at('2026-12-22T02:35:00Z').getTime());
    upload(drive, at('2026-12-22T05:34:00Z').getTime());
    script.secondCopy(at('2026-12-22T09:00:00Z'));
    expect(second(drive)[0].files).toHaveLength(8);
    const slow = new FakeDrive();
    const source = slow.createFolder('papital-erp-backup');
    ['02:35', '03:00', '06:40', '06:41'].forEach((t, i) => source.files.push(new FakeFile(`s${i}`, 9, at(`2026-12-22T${t}:00Z`).getTime(), slow)));
    expect(load(slow).secondCopy(at('2026-12-22T09:00:00Z')).problem).toBeNull();
    expect(second(slow)[0].files).toHaveLength(4);
  });

  it('keeps five weekly copies and the first copy of each of twelve months', () => {
    const drive = new FakeDrive();
    const script = load(drive);
    for (let day = 0; day < 500; day += 1) {
      const t = at('2026-01-01T02:35:00Z').getTime() + day * 24 * HOUR;
      drive.top = drive.top.filter(f => f.name !== 'papital-erp-backup');
      upload(drive, t);
      script.secondCopy(new Date(t + 4 * HOUR));
    }
    const days = second(drive).map(f => f.name).sort();
    expect(new Set(days.map(d => d.slice(0, 7))).size).toBe(12);
    expect(days.length).toBeLessThanOrEqual(17);
    expect(days.length).toBeGreaterThanOrEqual(15);
  });

  it('a copy that stops half way or has another size never counts, and the next run makes a whole one', () => {
    const drive = new FakeDrive();
    const script = load(drive);
    upload(drive, at('2026-12-22T02:35:00Z').getTime());
    drive.failAtCopy = 3;
    expect(() => script.secondCopy(at('2026-12-22T06:00:00Z'))).toThrow('quota');
    expect(second(drive).map(f => f.name)).toEqual(['partial-2026-12-22']);
    drive.failAtCopy = 0;
    drive.shortCopies = true;
    expect(() => script.secondCopy(at('2026-12-22T07:00:00Z'))).toThrow();
    drive.shortCopies = false;
    script.secondCopy(at('2026-12-22T08:00:00Z'));
    expect(second(drive).map(f => f.name)).toEqual(['2026-12-22']);
    expect(second(drive)[0].files).toHaveLength(4);
  });

  it('says so when no backup arrived for two days, the folder is missing or a set is not whole; nothing is copied or removed', () => {
    const drive = new FakeDrive();
    const script = load(drive);
    expect(script.secondCopy(at('2026-12-22T06:00:00Z')).problem).not.toBeNull();
    upload(drive, at('2026-12-19T02:35:00Z').getTime());
    expect(script.secondCopy(at('2026-12-22T06:00:00Z')).problem).toContain('75');
    upload(drive, at('2026-12-22T02:35:00Z').getTime(), 3);
    expect(script.secondCopy(at('2026-12-22T06:00:00Z')).problem).not.toBeNull();
    expect(second(drive)).toEqual([]);
  });

  it('a second folder of the server (its access set up again) is read too; two folders of copies stop the run', () => {
    const drive = new FakeDrive();
    const script = load(drive);
    upload(drive, at('2026-12-01T02:35:00Z').getTime());
    const again = new FakeFolder('papital-erp-backup');
    drive.top.push(again);
    const t = at('2026-12-22T02:35:00Z').getTime();
    again.files.push(...[0, 1, 2, 3].map(i => new FakeFile(`n${i}`, 5, t + i, drive)));
    script.secondCopy(at('2026-12-22T06:00:00Z'));
    expect(second(drive)[0].files.map(f => f.name).sort()).toEqual(['n0', 'n1', 'n2', 'n3']);
    drive.createFolder('papital-erp-second-copy');
    expect(() => script.secondCopy(at('2026-12-22T07:00:00Z'))).toThrow('papital-erp-second-copy');
  });

  it('setup starts one daily run however often it is pressed, and a problem reaches the owner by e-mail', () => {
    const drive = new FakeDrive();
    const script = load(drive);
    script.setup();
    script.setup();
    expect(drive.triggers).toEqual(['dailyRun']);
    expect(drive.mails).toHaveLength(2);
    expect(drive.mails[0]).toContain('papital-erp-backup');
  });
});
