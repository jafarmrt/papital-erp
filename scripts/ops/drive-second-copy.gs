/**
 * scripts/ops/drive-second-copy.gs: package 10 (server upkeep): a second copy of the off-server backups, made by the
 * owner's own Google account. It runs in Google Apps Script (script.google.com), not on the server; the setup is in
 * docs/OFFSITE_BACKUP.md, step 5.
 *
 * Once a day it looks at the folder the server uploads its encrypted backups to. Once a week it copies the newest
 * backup into a folder of its own, and it sends an e-mail to the account's owner when no new backup has arrived or a
 * copy failed. The server's access to Drive (rclone, scope drive.file) covers only the files the server made itself,
 * so the copies made here are outside it. The files stay encrypted: this script never opens them.
 *
 * Run «setup» once by hand; it starts the daily run.
 */
var SOURCE_FOLDER = 'papital-erp-backup';
var COPY_FOLDER = 'papital-erp-second-copy';
var STALE_HOURS = 48;
var COPY_EVERY_DAYS = 7;
var KEEP_WEEKS = 5;
var KEEP_MONTHS = 12;
/** The files of a night are uploaded one after another; a longer pause than this separates two nights. A night can hold
 *  two backups (the monthly one follows the daily one): both are copied then */
var PAUSE_HOURS = 6;
/** A backup has at least its dump, its manifest, its attachments and its settings file */
var MIN_FILES = 4;
var HOUR = 3600 * 1000;

/** Run once by hand: starts the daily run and does the first one now */
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dailyRun') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailyRun').timeBased().everyDays(1).atHour(9).create();
  dailyRun();
}

function dailyRun() {
  try {
    var result = secondCopy(new Date());
    console.log(result.message);
    if (result.problem) notify(result.problem);
  } catch (e) {
    console.error(e);
    notify('نسخهٔ دوم پشتیبان ساخته نشد: ' + (e && e.message ? e.message : e));
    throw e;
  }
}

function notify(text) {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'پشتیبان پاپیتال نیاز به بررسی دارد',
    text + '\n\nاین نامه را اسکریپت «نسخهٔ دوم پشتیبان» در حساب گوگل شما فرستاده است. راهنما: docs/OFFSITE_BACKUP.md، گام ۵.');
}

function foldersNamed(name) {
  var it = DriveApp.getFoldersByName(name), found = [];
  while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) found.push(f); }
  return found;
}

/** The folder of the copies; several of that name is an error, so copies are never spread or pruned in the wrong one */
function copyFolder() {
  var found = foldersNamed(COPY_FOLDER);
  if (found.length > 1) throw new Error('بیش از یک پوشه با نام ' + COPY_FOLDER + ' در درایو هست.');
  return found[0] || DriveApp.createFolder(COPY_FOLDER);
}

/** The copies kept so far, newest first; a folder is named by its day (yyyy-MM-dd) */
function listCopies(folder) {
  var it = folder.getFolders(), out = [];
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed() && /^\d{4}-\d{2}-\d{2}$/.test(f.getName())) out.push({ day: f.getName(), folder: f });
  }
  return out.sort(function (a, b) { return a.day < b.day ? 1 : -1; });
}

/** The days to keep: the newest KEEP_WEEKS copies and the first copy of each of the newest KEEP_MONTHS months */
function daysToKeep(days) {
  var sorted = days.slice().sort().reverse(), keep = {}, firstOf = {};
  sorted.slice(0, KEEP_WEEKS).forEach(function (d) { keep[d] = true; });
  sorted.forEach(function (d) { firstOf[d.slice(0, 7)] = d; });
  Object.keys(firstOf).sort().reverse().slice(0, KEEP_MONTHS).forEach(function (m) { keep[firstOf[m]] = true; });
  return keep;
}

function secondCopy(now) {
  // several when the server's access was set up again: rclone does not see the folder an earlier access made
  var sources = foldersNamed(SOURCE_FOLDER);
  if (!sources.length) return { message: 'no source folder', problem: 'پوشهٔ ' + SOURCE_FOLDER + ' در درایو پیدا نشد؛ سرور هنوز پشتیبانی به این حساب نفرستاده یا پوشه پاک شده است.' };
  var files = [], newest = 0;
  sources.forEach(function (source) {
    var it = source.getFiles();
    while (it.hasNext()) {
      var f = it.next();
      if (f.isTrashed()) continue;
      // the time of the upload; the file's own date is the one it had on the server
      var made = f.getDateCreated().getTime();
      files.push({ file: f, made: made });
      if (made > newest) newest = made;
    }
  });
  var problem = null;
  if (!newest || now.getTime() - newest > STALE_HOURS * HOUR) {
    problem = newest
      ? 'آخرین پشتیبان ' + Math.floor((now.getTime() - newest) / HOUR) + ' ساعت پیش به درایو رسیده است. سرور یا ارسال پشتیبان آن را بررسی کنید.'
      : 'پوشهٔ پشتیبان در درایو خالی است.';
    return { message: 'no recent backup', problem: problem };
  }

  var target = copyFolder();
  var copies = listCopies(target);
  if (copies.length && now.getTime() - new Date(copies[0].day + 'T00:00:00Z').getTime() < COPY_EVERY_DAYS * 24 * HOUR) {
    return { message: 'the copy of ' + copies[0].day + ' is recent enough', problem: null };
  }

  var set = [];
  files.sort(function (a, b) { return b.made - a.made; }).every(function (x) {
    if (set.length && set[set.length - 1].made - x.made > PAUSE_HOURS * HOUR) return false;
    return set.push(x);
  });
  if (set.length < MIN_FILES) return { message: 'incomplete set', problem: 'آخرین پشتیبان در درایو کامل نیست (' + set.length + ' پرونده).' };
  // what a run that stopped half way left behind
  var left = target.getFolders();
  while (left.hasNext()) { var p = left.next(); if (/^partial-/.test(p.getName())) p.setTrashed(true); }
  var day = now.toISOString().slice(0, 10);
  var folder = target.createFolder('partial-' + day);
  set.forEach(function (x) {
    var copy = x.file.makeCopy(x.file.getName(), folder);
    if (copy.getSize() !== x.file.getSize()) throw new Error('اندازهٔ یکی از پرونده‌های نسخهٔ دوم با اصل آن یکی نیست.');
  });
  // named by its day only when every file is there
  folder.setName(day);

  var all = listCopies(target), keep = daysToKeep(all.map(function (c) { return c.day; }));
  all.forEach(function (c) { if (!keep[c.day]) c.folder.setTrashed(true); });
  return { message: 'copied ' + set.length + ' files as ' + day, problem: null };
}
