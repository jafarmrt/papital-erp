#!/bin/bash
# scripts/backup-monthly.sh — package 10 (server upkeep): keeps one backup of every Jalali month longer than the daily ones.
#
#   scripts/backup-monthly.sh            (install-ops-cron.sh runs it every night, after the nightly backup check)
#
# The daily backups live 30 days. This script keeps the first good daily backup of each Jalali month (Tehran time):
#   - as erp_monthly_<date>_<time> in BACKUP_DIR/monthly, the newest BACKUP_MONTHLY_KEEP (default 12) of them;
#   - the first backup of Farvardin as erp_yearly_<date>_<time>: the state at the end of the year. It is never deleted
#     by a script.
# The kept files are hard links of the daily ones (a copy when the disk refuses a link), so they take no extra room
# until the daily files age out, and scripts/backup.sh neither knows nor deletes them. A daily backup that the nightly
# check (scripts/nightly-verify.sh) tried to restore and could not is never kept; the next night's is taken instead.
# With BACKUP_RCLONE_REMOTE set, each kept backup also goes to the encrypted remote through scripts/backup-offsite.sh
# (BACKUP_MONTHLY_OFFSITE_DAYS, default 400 days; a yearly one 36500 days); a failed upload is tried again every night.
#
# Settings, from the environment or APP_DIR/.env: BACKUP_DIR, BACKUP_RCLONE_REMOTE, NIGHTLY_VERIFY_REPORT and
#   BACKUP_MONTHLY_KEEP          monthly backups kept on the server (default 12)
#   BACKUP_MONTHLY_OFFSITE_DAYS  days a monthly copy stays on the remote (default 400)
#   BACKUP_MONTHLY_REPORT        the JSON report of the last run (default APP_DIR/logs/backup-monthly.json)
# Exit 0 when the month has its backup (and its copy on the remote, when there is one), 1 otherwise.
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"

log() { echo "[$(date)] $*"; }

# shellcheck source=scripts/env-file.sh
source "$(dirname "${BASH_SOURCE[0]}")/env-file.sh"
setting() {
  local key="$1" fallback="${2:-}" value
  value="${!key:-}"
  [ -n "$value" ] || value="$(env_file_get "$APP_DIR/.env" "$key")"
  echo "${value:-$fallback}"
}
absolute() { case "$1" in /*) echo "$1" ;; *) echo "$APP_DIR/$1" ;; esac; }

BACKUP_ROOT="$(absolute "$(setting BACKUP_DIR /var/backups/erp)")"
KEPT_DIR="$BACKUP_ROOT/monthly"
KEEP="$(setting BACKUP_MONTHLY_KEEP 12)"
OFFSITE_DAYS="$(setting BACKUP_MONTHLY_OFFSITE_DAYS 400)"
REMOTE="$(setting BACKUP_RCLONE_REMOTE)"
REPORT="$(absolute "$(setting BACKUP_MONTHLY_REPORT "$APP_DIR/logs/backup-monthly.json")")"
NIGHTLY_REPORT="$(absolute "$(setting NIGHTLY_VERIFY_REPORT "$APP_DIR/logs/nightly-verify.json")")"
mkdir -p "$(dirname "$REPORT")"

LAST_OK_AT="$(sed -n 's/.*"lastOkAt":\([0-9][0-9]*\).*/\1/p' "$REPORT" 2>/dev/null | head -1 || true)"
KEPT_NAME=""
# report <state> <error code>: state ok or failed; the code names the failure
report() {
  local state="$1" code="${2:-}" now tmp
  now="$(date +%s)"
  [ "$state" != "ok" ] || LAST_OK_AT="$now"
  tmp="$(mktemp "$(dirname "$REPORT")/.backup-monthly.XXXXXX")"
  printf '{"version":1,"state":"%s","at":%s,"lastOkAt":%s,"backup":"%s","error":"%s"}\n' \
    "$state" "$now" "${LAST_OK_AT:-null}" "$KEPT_NAME" "$code" > "$tmp"
  chmod 644 "$tmp"
  mv "$tmp" "$REPORT"
}
fail() { log "Monthly backup FAILED: $2"; report failed "$1"; exit 1; }
whole_number() { [[ "$1" =~ ^[0-9]{1,6}$ ]] && [ $((10#$1)) -ge 1 ]; }
whole_number "$KEEP" || fail bad-setting "BACKUP_MONTHLY_KEEP must be a whole number of 1 or more"
whole_number "$OFFSITE_DAYS" || fail bad-setting "BACKUP_MONTHLY_OFFSITE_DAYS must be a whole number of 1 or more"
KEEP=$((10#$KEEP)); OFFSITE_DAYS=$((10#$OFFSITE_DAYS))

# one run at a time: an upload can outlast a night. The lock is in this user's own backup folder
[ -d "$BACKUP_ROOT" ] || fail no-backup "$BACKUP_ROOT does not exist: no daily backup has run yet"
mkdir -p "$KEPT_DIR"
chmod 700 "$KEPT_DIR"
if command -v flock >/dev/null 2>&1; then
  exec 9>"$KEPT_DIR/.lock"
  flock -n 9 || { log "Another run is still working; this run is skipped"; exit 0; }
fi

NODE="$(env_file_node)" || fail no-node "node was not found (the Jalali month is read with it)"
# «<year> <month>» of the Jalali calendar in Tehran for a time in epoch seconds
jalali_month() {
  # shellcheck disable=SC2016 # the $ is JavaScript run by node, not the shell
  "$NODE" -e '
    const f = new Intl.DateTimeFormat("en-u-ca-persian-nu-latn", { timeZone: "Asia/Tehran", year: "numeric", month: "numeric" });
    const p = Object.fromEntries(f.formatToParts(new Date(Number(process.argv[1]) * 1000)).map((x) => [x.type, x.value]));
    const y = parseInt(p.year, 10), m = parseInt(p.month, 10);
    if (!(y > 1300 && y < 1600 && m >= 1 && m <= 12)) process.exit(1);
    console.log(`${y} ${m}`);' "$1"
}

# ---------- the last good daily backup ----------
MARKER="$BACKUP_ROOT/.last_daily_ok"
stamp="" name=""
[ -f "$MARKER" ] && read -r stamp name < "$MARKER" || true
if ! [[ "$stamp" =~ ^[0-9]+$ ]] || ! [[ "$name" =~ ^erp_daily_([0-9]{8}_[0-9]{6})$ ]] || [ ! -f "$BACKUP_ROOT/$name.dump.gz" ]; then
  fail no-backup "no finished daily backup named by $MARKER"
fi
SUFFIX="${BASH_REMATCH[1]}"
# the time in the name of a kept backup, as backup.sh wrote it (server time), in epoch seconds
kept_epoch() {
  local s="${1##*/}"
  s="${s#erp_monthly_}"; s="${s#erp_yearly_}"; s="${s%%.*}"
  date -d "${s:0:4}-${s:4:2}-${s:6:2} ${s:9:2}:${s:11:2}:${s:13:2}" +%s
}
# an old marker says nothing about this month: without a backup of the last two days there is nothing to report as good
[ $(( $(date +%s) - stamp )) -le 172800 ] || fail stale-backup "the last finished daily backup, $name, is more than two days old"
# by the time in its name, like the kept ones it is compared with
MONTH="$(jalali_month "$(kept_epoch "$SUFFIX")")" || fail no-calendar "the Jalali month of $name could not be read"
# base paths of the complete kept backups of a kind, oldest first (the dump is written last)
kept_backups() { find "$KEPT_DIR" -maxdepth 1 -type f -name "erp_$1_*.dump.gz" 2>/dev/null | LC_ALL=C sort | sed 's/\.dump\.gz$//'; }

HAVE=""
while IFS= read -r base; do
  [ -n "$base" ] || continue
  if [ "$(jalali_month "$(kept_epoch "$base")")" = "$MONTH" ]; then HAVE="$base"; fi
done <<< "$(kept_backups monthly; kept_backups yearly)"

# ---------- keep this month's ----------
if [ -z "$HAVE" ]; then
  # the nightly check restored this very backup and it did not pass: it is not worth keeping
  # shellcheck disable=SC2016 # the $ is JavaScript run by node, not the shell
  if [ "$("$NODE" -e '
      let r; try { r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); } catch { process.exit(0); }
      if (r && r.backupFile === process.argv[2] && r.failure === "restore") process.stdout.write("bad");' "$NIGHTLY_REPORT" "$name.dump.gz" 2>/dev/null || true)" = "bad" ]; then
    fail not-restorable "the nightly check could not restore $name; the next good backup is kept instead"
  fi
  gunzip -t "$BACKUP_ROOT/$name.dump.gz" 2>/dev/null || fail damaged "$name.dump.gz does not read back; the next good backup is kept instead"
  KIND=monthly
  [ "${MONTH#* }" != "1" ] || KIND=yearly
  HAVE="$KEPT_DIR/erp_${KIND}_${SUFFIX}"
  # the dump last: it is what makes the set count as complete
  for part in .manifest _uploads.tar.gz _attachments.tar.gz .dump.gz; do
    [ -f "$BACKUP_ROOT/$name$part" ] || continue
    rm -f "$HAVE$part"
    if ! ln "$BACKUP_ROOT/$name$part" "$HAVE$part" 2>/dev/null; then
      { cp -p "$BACKUP_ROOT/$name$part" "$HAVE$part.part" && mv "$HAVE$part.part" "$HAVE$part"; } \
        || { rm -f "$HAVE$part.part"; fail copy-failed "$name$part could not be kept in $KEPT_DIR"; }
    fi
  done
  log "Kept $name as $(basename "$HAVE") (Jalali month ${MONTH/ //})"
else
  log "The month ${MONTH/ //} already has its backup: $(basename "$HAVE")"
fi
KEPT_NAME="$(basename "$HAVE")"
gunzip -t "$HAVE.dump.gz" 2>/dev/null || fail damaged "$KEPT_NAME.dump.gz does not read back"

# the newest KEEP monthly backups stay, whatever their age; yearly ones are never deleted
while IFS= read -r base; do
  [ -n "$base" ] || continue
  rm -f "$base.dump.gz" "$base.manifest" "${base}_uploads.tar.gz" "${base}_attachments.tar.gz" "$base.offsite_ok"
  log "Removed the oldest monthly backup $(basename "$base") ($KEEP are kept)"
done <<< "$(kept_backups monthly | head -n "-$KEEP")"

# ---------- the encrypted off-server copy ----------
if [ -z "$REMOTE" ]; then
  log "WARNING: no off-server copy of the monthly backup: BACKUP_RCLONE_REMOTE is not set in $APP_DIR/.env (docs/OFFSITE_BACKUP.md)"
  report ok
  exit 0
fi
UPLOAD_FAILED=0
while IFS= read -r base; do
  [ -n "$base" ] && [ ! -f "$base.offsite_ok" ] || continue
  days="$OFFSITE_DAYS"
  case "${base##*/}" in erp_yearly_*) days=36500 ;; esac
  # past its days off the server: the retention would take it away right after the upload
  [ $(( $(date +%s) - $(kept_epoch "$base") )) -lt $((days * 86400)) ] || continue
  # BACKUP_DIR: the status file of this upload stays in monthly/, so it never stands in for the daily copy's
  if APP_DIR="$APP_DIR" BACKUP_DIR="$KEPT_DIR" BACKUP_RCLONE_REMOTE="$REMOTE" OFFSITE_RETENTION_DAYS="$days" \
      bash "$(dirname "${BASH_SOURCE[0]}")/backup-offsite.sh" "$base"; then
    date +%s > "$base.offsite_ok"
  else
    UPLOAD_FAILED=1
  fi
done <<< "$(kept_backups monthly; kept_backups yearly)"
[ "$UPLOAD_FAILED" -eq 0 ] || fail offsite-failed "the off-server copy failed; it is tried again next night (the backup on this server is kept)"
report ok
log "Monthly backup complete: $KEPT_NAME is on this server and on the remote"
