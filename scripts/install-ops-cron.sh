#!/usr/bin/env bash
# v10.0.3 (TD-1020): installs the operations schedule of a Linux server in one cron file:
#   - scripts/backup.sh every day at BACKUP_HOUR:BACKUP_MINUTE (server time; default 02:30) — the local backup and,
#     when BACKUP_RCLONE_REMOTE is set in .env, its encrypted off-server copy (scripts/backup-offsite.sh);
#   - scripts/monitor.sh every five minutes — health, disk, backup age and event queue alerts (v10.0.6);
#   - scripts/nightly-verify.sh every day at NIGHTLY_VERIFY_HOUR:NIGHTLY_VERIFY_MINUTE (default 04:00) as root — restores
#     the latest good backup into a drill copy and checks its accounts and stock (v10.2.16, O-04); root, because
#     creating the drill database needs `sudo -u postgres` unless .env sets RESTORE_ADMIN_URL. It starts at least 60
#     minutes after the backup, so it never checks a backup still being written;
#   - scripts/backup-media-offsite.sh every day at MEDIA_OFFSITE_HOUR:MEDIA_OFFSITE_MINUTE (default 01:00) — the encrypted
#     off-server copy of the media library's new files (v10.2.31); it does nothing until .env sets MEDIA_RCLONE_REMOTE;
#   - scripts/backup-monthly.sh every day at BACKUP_MONTHLY_HOUR:BACKUP_MONTHLY_MINUTE (default 05:30, after the nightly
#     check) — keeps the first good backup of each Jalali month (package 10); the other nights it only looks.
# install.sh runs it; on a server installed earlier run it once by hand:
#   sudo bash scripts/install-ops-cron.sh [service-user]
# The file is rewritten as a whole: a time variable not given keeps the time the existing file has, else takes the
# default; the times it wrote are printed. The output of the five jobs goes to APP_DIR/logs/backup.log,
# APP_DIR/logs/monitor.log, APP_DIR/logs/nightly-verify.log, APP_DIR/logs/media-offsite.log and
# APP_DIR/logs/backup-monthly.log.
set -euo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
RUN_USER="${1:-${RUN_USER:-$(id -un)}}"
CRON_FILE="${CRON_FILE:-/etc/cron.d/papital-erp}"
LOG_DIR="$APP_DIR/logs"

# minute and hour of a job in the existing file ("" when it has none)
existing_time() {
  [ -f "$CRON_FILE" ] || return 0
  awk -v job="$1" '$0 !~ /^#/ && index($0, job) { print $1, $2; exit }' "$CRON_FILE" 2>/dev/null || true
}
read -r OLD_BACKUP_MINUTE OLD_BACKUP_HOUR <<< "$(existing_time /scripts/backup.sh)" || true
read -r OLD_CHECK_MINUTE OLD_CHECK_HOUR <<< "$(existing_time /scripts/nightly-verify.sh)" || true
read -r OLD_MEDIA_MINUTE OLD_MEDIA_HOUR <<< "$(existing_time /scripts/backup-media-offsite.sh)" || true
read -r OLD_MONTHLY_MINUTE OLD_MONTHLY_HOUR <<< "$(existing_time /scripts/backup-monthly.sh)" || true
# a time taken from the file or the default, said aloud
pick_time() {
  local name="$1" old="$2" default="$3"
  if [ -n "${!name+x}" ]; then echo "${!name}"; return; fi
  if [ -n "$old" ]; then echo "Note: $name not given, the existing $old is kept" >&2; echo "$old"; return; fi
  echo "Note: $name not given, the default $default is written" >&2
  echo "$default"
}
BACKUP_HOUR="$(pick_time BACKUP_HOUR "${OLD_BACKUP_HOUR:-}" 2)"
BACKUP_MINUTE="$(pick_time BACKUP_MINUTE "${OLD_BACKUP_MINUTE:-}" 30)"
NIGHTLY_VERIFY_HOUR="$(pick_time NIGHTLY_VERIFY_HOUR "${OLD_CHECK_HOUR:-}" 4)"
NIGHTLY_VERIFY_MINUTE="$(pick_time NIGHTLY_VERIFY_MINUTE "${OLD_CHECK_MINUTE:-}" 0)"
MEDIA_OFFSITE_HOUR="$(pick_time MEDIA_OFFSITE_HOUR "${OLD_MEDIA_HOUR:-}" 1)"
MEDIA_OFFSITE_MINUTE="$(pick_time MEDIA_OFFSITE_MINUTE "${OLD_MEDIA_MINUTE:-}" 0)"
BACKUP_MONTHLY_HOUR="$(pick_time BACKUP_MONTHLY_HOUR "${OLD_MONTHLY_HOUR:-}" 5)"
BACKUP_MONTHLY_MINUTE="$(pick_time BACKUP_MONTHLY_MINUTE "${OLD_MONTHLY_MINUTE:-}" 30)"

# a whole number up to MAX, read as decimal (08 and 09 are hours, not bad octal)
decimal_in_range() {
  local name="$1" value="$2" max="$3"
  # at most two digits, so a huge number never wraps into range
  case "$value" in ''|*[!0-9]*|???*) echo "ERROR: $name must be 0-$max" >&2; exit 1 ;; esac
  value=$((10#$value))
  [ "$value" -le "$max" ] || { echo "ERROR: $name must be 0-$max" >&2; exit 1; }
  echo "$value"
}
BACKUP_HOUR="$(decimal_in_range BACKUP_HOUR "$BACKUP_HOUR" 23)"
BACKUP_MINUTE="$(decimal_in_range BACKUP_MINUTE "$BACKUP_MINUTE" 59)"
NIGHTLY_VERIFY_HOUR="$(decimal_in_range NIGHTLY_VERIFY_HOUR "$NIGHTLY_VERIFY_HOUR" 23)"
NIGHTLY_VERIFY_MINUTE="$(decimal_in_range NIGHTLY_VERIFY_MINUTE "$NIGHTLY_VERIFY_MINUTE" 59)"
MEDIA_OFFSITE_HOUR="$(decimal_in_range MEDIA_OFFSITE_HOUR "$MEDIA_OFFSITE_HOUR" 23)"
MEDIA_OFFSITE_MINUTE="$(decimal_in_range MEDIA_OFFSITE_MINUTE "$MEDIA_OFFSITE_MINUTE" 59)"
BACKUP_MONTHLY_HOUR="$(decimal_in_range BACKUP_MONTHLY_HOUR "$BACKUP_MONTHLY_HOUR" 23)"
BACKUP_MONTHLY_MINUTE="$(decimal_in_range BACKUP_MONTHLY_MINUTE "$BACKUP_MONTHLY_MINUTE" 59)"
# the check restores the backup the daily job last finished: it starts 60 minutes or more after the backup starts
GAP=$(( ((NIGHTLY_VERIFY_HOUR * 60 + NIGHTLY_VERIFY_MINUTE) - (BACKUP_HOUR * 60 + BACKUP_MINUTE) + 1440) % 1440 ))
if [ "$GAP" -lt 60 ]; then
  echo "ERROR: the nightly check must start at least 60 minutes after the daily backup (backup $(printf '%02d:%02d' "$BACKUP_HOUR" "$BACKUP_MINUTE"), check $(printf '%02d:%02d' "$NIGHTLY_VERIFY_HOUR" "$NIGHTLY_VERIFY_MINUTE"))" >&2
  exit 1
fi
id "$RUN_USER" >/dev/null 2>&1 || { echo "ERROR: user $RUN_USER does not exist" >&2; exit 1; }
[ -f "$APP_DIR/scripts/backup.sh" ] || { echo "ERROR: $APP_DIR/scripts/backup.sh not found" >&2; exit 1; }

# package 10: an older guide says «root» here. Once the service has a user of its own its jobs stay with that user: root's
# would leave files in that user's folders it cannot read
SERVICE_OWNER="$(systemctl show -p User --value papital-erp 2>/dev/null || true)"
if [ "$RUN_USER" = root ] && [ -n "$SERVICE_OWNER" ] && [ "$SERVICE_OWNER" != root ] && id "$SERVICE_OWNER" >/dev/null 2>&1; then
  echo "Note: the service runs as $SERVICE_OWNER, so its jobs are written for $SERVICE_OWNER, not root" >&2
  RUN_USER="$SERVICE_OWNER"
  # what root's jobs left in that user's folders goes to it too: a job that cannot open its log, lock or marker fails every
  # night. Links are not followed, and only what root owns changes hands
  BACKUP_FOLDER="${BACKUP_DIR:-}"
  if [ -z "$BACKUP_FOLDER" ] && [ -f "$(dirname "${BASH_SOURCE[0]}")/env-file.sh" ]; then
    # shellcheck source=scripts/env-file.sh
    source "$(dirname "${BASH_SOURCE[0]}")/env-file.sh"
    BACKUP_FOLDER="$(env_file_get "$APP_DIR/.env" BACKUP_DIR)"
  fi
  BACKUP_FOLDER="${BACKUP_FOLDER:-/var/backups/erp}"
  case "$BACKUP_FOLDER" in /*) ;; *) BACKUP_FOLDER="$APP_DIR/$BACKUP_FOLDER" ;; esac
  for dir in "$LOG_DIR" "$BACKUP_FOLDER"; do
    if [ "$(id -u)" -eq 0 ] && [ -d "$dir" ] && [ ! -L "$dir" ] && [ "$(stat -c %U "$dir")" = "$RUN_USER" ]; then
      chown -R -h --from=root "$RUN_USER" "$dir"
    fi
  done
fi

mkdir -p "$LOG_DIR"
# the jobs run as RUN_USER; the log directory must be writable by it (it already is when install.sh made it)
if [ "$(id -u)" -eq 0 ] && [ "$RUN_USER" != "root" ]; then chown "$RUN_USER" "$LOG_DIR" 2>/dev/null || true; fi

# v11 (phase 5.3, TD-1354): the nightly check runs as root, and its output goes to a log in the folder of RUN_USER, who
# could put a link there; the log is written by RUN_USER, never opened by root
NIGHTLY_LOG_TO=">> ${LOG_DIR}/nightly-verify.log 2>&1"
if [ "$RUN_USER" != "root" ]; then
  NIGHTLY_LOG_TO="2>&1 | runuser -u ${RUN_USER} -- tee -a ${LOG_DIR}/nightly-verify.log >/dev/null"
fi

TMP_FILE="$(mktemp)"
trap 'rm -f "$TMP_FILE"' EXIT
# v11 (O3): each job runs through bash, so a script whose executable bit a zip archive dropped still runs (a cron job of
# a file without it failed with «Permission denied» every night, the monitor too, and nothing said so)
cat > "$TMP_FILE" <<CRON
# Papital ERP operations schedule (scripts/install-ops-cron.sh). Rewritten by that script; edit it there.
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
${BACKUP_MINUTE} ${BACKUP_HOUR} * * * ${RUN_USER} bash ${APP_DIR}/scripts/backup.sh >> ${LOG_DIR}/backup.log 2>&1
*/5 * * * * ${RUN_USER} bash ${APP_DIR}/scripts/monitor.sh >> ${LOG_DIR}/monitor.log 2>&1
${NIGHTLY_VERIFY_MINUTE} ${NIGHTLY_VERIFY_HOUR} * * * root bash ${APP_DIR}/scripts/nightly-verify.sh ${NIGHTLY_LOG_TO}
${MEDIA_OFFSITE_MINUTE} ${MEDIA_OFFSITE_HOUR} * * * ${RUN_USER} bash ${APP_DIR}/scripts/backup-media-offsite.sh >> ${LOG_DIR}/media-offsite.log 2>&1
${BACKUP_MONTHLY_MINUTE} ${BACKUP_MONTHLY_HOUR} * * * ${RUN_USER} bash ${APP_DIR}/scripts/backup-monthly.sh >> ${LOG_DIR}/backup-monthly.log 2>&1
CRON
# cron ignores files in /etc/cron.d that are writable by others or not owned by root
chmod 644 "$TMP_FILE"
mkdir -p "$(dirname "$CRON_FILE")"
mv "$TMP_FILE" "$CRON_FILE"
trap - EXIT
echo "Installed $CRON_FILE: daily backup at $(printf '%02d:%02d' "$BACKUP_HOUR" "$BACKUP_MINUTE") and monitor every 5 minutes as $RUN_USER, nightly backup check at $(printf '%02d:%02d' "$NIGHTLY_VERIFY_HOUR" "$NIGHTLY_VERIFY_MINUTE") as root, media library copy at $(printf '%02d:%02d' "$MEDIA_OFFSITE_HOUR" "$MEDIA_OFFSITE_MINUTE") and monthly backup at $(printf '%02d:%02d' "$BACKUP_MONTHLY_HOUR" "$BACKUP_MONTHLY_MINUTE") as $RUN_USER"
# the older single-purpose file of GO_LIVE_CHECKLIST.md 6.1 would run a second backup every night
OLD_FILE="$(dirname "$CRON_FILE")/papital-erp-backup"
if [ -f "$OLD_FILE" ]; then
  rm -f "$OLD_FILE"
  echo "Removed the older $OLD_FILE (its backup job is in $CRON_FILE now)"
fi
