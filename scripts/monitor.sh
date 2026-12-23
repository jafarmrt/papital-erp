#!/bin/bash
# scripts/monitor.sh — v10.0.6 (O-03, TD-1021): health, disk, backup age and event queue alerts of one server.
#
# Run every five minutes by cron (scripts/install-ops-cron.sh). Each run checks:
#   app      GET /health/ready answers 200
#   disk     use of the file systems holding APP_DIR and BACKUP_DIR stays below MONITOR_DISK_PERCENT (default 85)
#   backup   the last good daily backup (BACKUP_DIR/.last_daily_ok, written by backup.sh) is younger than
#            MONITOR_BACKUP_MAX_AGE_HOURS (default 26)
#   offsite  the same for its off-server copy (.last_offsite_ok), only when BACKUP_RCLONE_REMOTE is set
#   events   /metrics (read with METRICS_TOKEN): no unresolved dead-letter event and no outbox event stuck in
#            processing, and the queue gauges were read (src/middleware/metrics.ts)
#   media    v11 (O7): the copy of the media library (scripts/backup-media-offsite.sh, its report MEDIA_OFFSITE_REPORT,
#            default APP_DIR/logs/media-offsite.json), only when MEDIA_RCLONE_REMOTE is set: the last night failed, the
#            last complete copy is older than MONITOR_BACKUP_MAX_AGE_HOURS, or no copy after that long of monitoring
#   monthly  package 10: the report of the monthly backup (scripts/backup-monthly.sh, BACKUP_MONTHLY_REPORT, default
#            APP_DIR/logs/backup-monthly.json): the last run failed, or its last good run ended more than
#            36 hours ago (a long upload may take the job well into the day); no report at all is a problem only when the
#            cron file runs backup-monthly.sh and 36 hours have passed since the monitor first saw that. To turn the
#            check off, take the job out of the cron file and delete its report
#   nightly  v10.3.24 (TD-1350): the report of the nightly backup check (NIGHTLY_VERIFY_REPORT, default
#            APP_DIR/logs/nightly-verify.json, written by scripts/nightly-verify.sh): a night that could not be checked
#            or found something worse than the last healthy night, or a report older than 36 hours, the same verdict as
#            the «بررسی شبانهٔ پشتیبان» card (src/lib/system/nightlyVerify.ts); no report at all is a problem only when
#            the cron file (MONITOR_CRON_FILE, default /etc/cron.d/papital-erp) runs nightly-verify.sh and the monitor
#            has run for 36 hours
#   site     v12 phase 10 (launch pack part 7; owner's decision 24 of V12_SITE_NEXT_START_PLAN.md): the shop site's own
#            service (deploy/storefront, unit papital-storefront) answers GET /healthz with 200 and «ok». It is probed at
#            MONITOR_SITE_URL; with that unset, at http://127.0.0.1:3100/healthz while the site's unit file
#            (MONITOR_SITE_UNIT, default /etc/systemd/system/papital-storefront.service) exists, so a server without the
#            site checks nothing; MONITOR_SITE_URL=off turns the check off
# A check that starts failing sends one alert, a failing check is sent again every MONITOR_REPEAT_HOURS (default 6),
# and a check that recovers sends one «resolved» line. All changes of one run go in one message. The alert texts are
# Persian (scripts/ops/monitor-messages.fa.txt); what this script prints on the terminal is English.
#
# Alert channels (from the environment or APP_DIR/.env; any that is configured is used):
#   ALERT_BOT_TOKEN + ALERT_CHAT_ID [+ ALERT_BOT_API]   a bot of a Telegram-style API: Bale by default
#                                                       (https://tapi.bale.ai), or https://api.telegram.org
#   ALERT_BOT2_TOKEN + ALERT_BOT2_CHAT_ID [+ ALERT_BOT2_API]   v10.0.15 (TD-1001): a second bot with the same
#                                                       rules, e.g. Telegram besides Bale; each bot is sent on its own
#   ALERT_SMTP_URL + ALERT_SMTP_USER + ALERT_SMTP_PASSWORD + ALERT_EMAIL_TO   e-mail through an SMTP server,
#                                                       e.g. smtps://smtp.gmail.com:465 with an app password
# With no channel configured the alerts are only printed (and the run exits 2 so the cron log shows it).
# State lives in MONITOR_STATE_DIR (default APP_DIR/logs/monitor-state). Exit 0 when every check passes, 1 otherwise.
# v10.3.24 (TD-1388): the metrics token, the bot tokens and the SMTP password go to curl through its standard input
# (curl -K -), never on its command line, where every user of the server could read them in the process list.
set -uo pipefail
umask 077

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
MESSAGES_FILE="${MONITOR_MESSAGES_FILE:-$APP_DIR/scripts/ops/monitor-messages.fa.txt}"

log() { echo "[$(date)] $*"; }

# v11 (O5): read as the service reads it (node --env-file: the last line wins, «export», inline comments), one reader
# for every script (scripts/env-file.sh)
# shellcheck source=scripts/env-file.sh
source "$(dirname "${BASH_SOURCE[0]}")/env-file.sh"
env_file_value() { env_file_get "$APP_DIR/.env" "$1"; }
setting() {
  local key="$1" fallback="${2:-}" value
  value="${!key:-}"
  [ -n "$value" ] || value="$(env_file_value "$key")"
  echo "${value:-$fallback}"
}
whole_number() { case "$1" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }
# a value inside double quotes of a curl config file (curl -K): a backslash and a double quote are escaped
curl_quote() { local v="${1//\\/\\\\}"; printf '"%s"' "${v//\"/\\\"}"; }

PORT_VALUE="$(setting PORT 3000)"
BASE_URL="$(setting MONITOR_URL "http://127.0.0.1:${PORT_VALUE}")"
BASE_URL="${BASE_URL%/}"
METRICS_TOKEN_VALUE="$(setting METRICS_TOKEN)"
DISK_LIMIT="$(setting MONITOR_DISK_PERCENT 85)"
MAX_AGE_HOURS="$(setting MONITOR_BACKUP_MAX_AGE_HOURS 26)"
REPEAT_HOURS="$(setting MONITOR_REPEAT_HOURS 6)"
BACKUP_DIR_VALUE="$(setting BACKUP_DIR /var/backups/erp)"
# a relative folder is under APP_DIR, whichever directory cron, update.sh or a shell starts from (v10.3.24)
case "$BACKUP_DIR_VALUE" in /*) ;; *) BACKUP_DIR_VALUE="$APP_DIR/$BACKUP_DIR_VALUE" ;; esac
OFFSITE_REMOTE="$(setting BACKUP_RCLONE_REMOTE)"
MEDIA_REMOTE="$(setting MEDIA_RCLONE_REMOTE)"
MEDIA_REPORT="$(setting MEDIA_OFFSITE_REPORT "$APP_DIR/logs/media-offsite.json")"
case "$MEDIA_REPORT" in /*) ;; *) MEDIA_REPORT="$APP_DIR/$MEDIA_REPORT" ;; esac
MONTHLY_REPORT="$(setting BACKUP_MONTHLY_REPORT "$APP_DIR/logs/backup-monthly.json")"
case "$MONTHLY_REPORT" in /*) ;; *) MONTHLY_REPORT="$APP_DIR/$MONTHLY_REPORT" ;; esac
STATE_DIR="$(setting MONITOR_STATE_DIR "$APP_DIR/logs/monitor-state")"
BOT_TOKEN="$(setting ALERT_BOT_TOKEN)"
BOT_CHAT="$(setting ALERT_CHAT_ID)"
BOT_API="$(setting ALERT_BOT_API https://tapi.bale.ai)"
BOT2_TOKEN="$(setting ALERT_BOT2_TOKEN)"
BOT2_CHAT="$(setting ALERT_BOT2_CHAT_ID)"
BOT2_API="$(setting ALERT_BOT2_API https://tapi.bale.ai)"
SMTP_URL="$(setting ALERT_SMTP_URL)"
SMTP_USER="$(setting ALERT_SMTP_USER)"
SMTP_PASSWORD="$(setting ALERT_SMTP_PASSWORD)"
EMAIL_TO="$(setting ALERT_EMAIL_TO)"
NIGHTLY_REPORT="$(setting NIGHTLY_VERIFY_REPORT "$APP_DIR/logs/nightly-verify.json")"
CRON_FILE_VALUE="$(setting MONITOR_CRON_FILE /etc/cron.d/papital-erp)"
SITE_URL="$(setting MONITOR_SITE_URL)"
SITE_UNIT="$(setting MONITOR_SITE_UNIT /etc/systemd/system/papital-storefront.service)"
for n in "$DISK_LIMIT" "$MAX_AGE_HOURS" "$REPEAT_HOURS"; do
  whole_number "$n" || { log "ERROR: MONITOR_DISK_PERCENT, MONITOR_BACKUP_MAX_AGE_HOURS and MONITOR_REPEAT_HOURS must be whole numbers"; exit 1; }
done
[ -f "$MESSAGES_FILE" ] || { log "ERROR: alert texts not found: $MESSAGES_FILE"; exit 1; }
mkdir -p "$STATE_DIR" || { log "ERROR: cannot create $STATE_DIR"; exit 1; }

NOW="$(date +%s)"
[ -f "$STATE_DIR/first_run" ] || echo "$NOW" > "$STATE_DIR/first_run"
FIRST_RUN="$(cat "$STATE_DIR/first_run" 2>/dev/null || echo "$NOW")"
whole_number "$FIRST_RUN" || FIRST_RUN="$NOW"

# Persian digits of a whole number, without sed or the locale (cron runs with LANG=C)
FA_DIGITS=("$(printf '\xdb\xb0')" "$(printf '\xdb\xb1')" "$(printf '\xdb\xb2')" "$(printf '\xdb\xb3')" "$(printf '\xdb\xb4')"
  "$(printf '\xdb\xb5')" "$(printf '\xdb\xb6')" "$(printf '\xdb\xb7')" "$(printf '\xdb\xb8')" "$(printf '\xdb\xb9')")
persian_digits() {
  local n="$1" out="" i
  for ((i = 0; i < ${#n}; i++)); do out+="${FA_DIGITS[${n:i:1}]}"; done
  echo "$out"
}

# Alert text of KEY with its arguments; a whole-number argument is written in Persian digits
text() {
  local key="$1" template arg out
  shift
  template="$(grep -E "^${key}\|" "$MESSAGES_FILE" | head -1 | cut -d'|' -f2-)"
  [ -n "$template" ] || template="$key %s %s"
  out="$template"
  for arg in "$@"; do
    if whole_number "$arg"; then arg="$(persian_digits "$arg")"; fi
    out="${out/\%s/$arg}"
  done
  echo "${out//\%s/}"
}

LINES=()      # alert lines of this run
FAILED=0
# record ID STATUS(ok|fail) KEY [ARGS...]: compares with the stored state and queues an alert line on a change
record() {
  local id="$1" status="$2" key="$3" file since last_alert
  shift 3
  file="$STATE_DIR/check_${id//[^a-zA-Z0-9_]/_}"
  if [ "$status" = "ok" ]; then
    if [ -f "$file" ]; then
      read -r since last_alert < "$file" || true
      rm -f "$file"
      # a failure that was never sent needs no «resolved» line
      if [ "${last_alert:-0}" != "0" ]; then
        LINES+=("$(text resolved "$(text "$key" "$@")")")
        log "RESOLVED $id"
      fi
    fi
    return 0
  fi
  FAILED=1
  since="$NOW"; last_alert=0
  [ ! -f "$file" ] || read -r since last_alert < "$file" || true
  whole_number "${since:-}" || since="$NOW"
  whole_number "${last_alert:-}" || last_alert=0
  if [ "$last_alert" = "0" ]; then
    LINES+=("$(text "$key" "$@")")
    PENDING_IDS+=("$file")
    log "PROBLEM $id ($key)"
  elif [ $((NOW - last_alert)) -ge $((REPEAT_HOURS * 3600)) ]; then
    LINES+=("$(text still "$(text "$key" "$@")")")
    PENDING_IDS+=("$file")
    log "STILL FAILING $id ($key)"
  fi
  echo "$since $last_alert" > "$file"
}
PENDING_IDS=()

# --- app ---
APP_CODE="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$BASE_URL/health/ready" 2>/dev/null)"
APP_CODE="${APP_CODE:-000}"
if [ "$APP_CODE" = "200" ]; then record app ok app_ok; else record app fail app_down "HTTP $APP_CODE"; fi

# --- shop site (v12 phase 10, launch pack part 7) ---
# the site's settings file is root's only, so its port is not read here: a site on another port than 3100 (or another
# STOREFRONT_HOST) names its address in MONITOR_SITE_URL. The body is read from curl's output, not a temp file, and only
# http(s) is asked; redirects are not followed, so a public address is given with https.
if [ -z "$SITE_URL" ] && [ -f "$SITE_UNIT" ]; then SITE_URL="http://127.0.0.1:3100/healthz"; fi
if [ -n "$SITE_URL" ] && [ "${SITE_URL,,}" != "off" ]; then
  SITE_OUT="$(curl -s -m 10 --proto =http,https --max-filesize 4096 -w '\n%{http_code}' "$SITE_URL" 2>/dev/null)"
  SITE_RC=$?
  SITE_CODE="${SITE_OUT##*$'\n'}"
  SITE_BODY="${SITE_OUT%$'\n'*}"
  SITE_BODY="${SITE_BODY%$'\n'}"
  whole_number "$SITE_CODE" || SITE_CODE="000"
  # with no answer at all, curl's exit code tells a stopped service (7) from a timeout (28) or a bad certificate (60)
  if [ "$SITE_CODE" = "000" ]; then SITE_CODE="000, curl $SITE_RC"; fi
  if [ "$SITE_CODE" = "200" ] && [ "$SITE_BODY" = "ok" ]; then record site ok site_ok; else record site fail site_down "HTTP $SITE_CODE"; fi
elif [ -f "$STATE_DIR/check_site" ]; then
  # the check was turned off (or the site removed) while it stood: its old record would otherwise come back weeks later
  # as a «still» reminder or a stale «resolved»
  rm -f "$STATE_DIR/check_site"
  log "site check is off; its open record was cleared"
fi

# --- disk ---
declare -A SEEN_FS=()
for dir in "$APP_DIR" "$BACKUP_DIR_VALUE"; do
  probe="$dir"
  while [ ! -e "$probe" ] && [ "$probe" != "/" ]; do probe="$(dirname "$probe")"; done
  line="$(df -P "$probe" 2>/dev/null | awk 'NR == 2 { print $6 " " $5 }')"
  mount="${line%% *}"; used="${line##* }"; used="${used%\%}"
  if [ -z "$line" ] || ! whole_number "$used"; then
    record "disk_$dir" fail disk_unreadable "$dir"
    continue
  fi
  [ -z "${SEEN_FS[$mount]:-}" ] || continue
  SEEN_FS[$mount]=1
  if [ "$used" -ge "$DISK_LIMIT" ]; then record "disk_$mount" fail disk_full "$mount" "$used"; else record "disk_$mount" ok disk_ok "$mount"; fi
done

# --- backup age ---
# check_age ID STATUS_FILE KEY_PREFIX: a missing file counts only after MAX_AGE_HOURS of monitoring
check_age() {
  local id="$1" status_file="$2" prefix="$3" stamp age_hours
  stamp="$(awk 'NR == 1 { print $1 }' "$status_file" 2>/dev/null)"
  if whole_number "${stamp:-}"; then
    age_hours=$(( (NOW - stamp) / 3600 ))
    if [ $((NOW - stamp)) -gt $((MAX_AGE_HOURS * 3600)) ]; then record "$id" fail "${prefix}_stale" "$age_hours"; else record "$id" ok "${prefix}_ok"; fi
  elif [ $((NOW - FIRST_RUN)) -gt $((MAX_AGE_HOURS * 3600)) ]; then
    record "$id" fail "${prefix}_missing"
  else
    record "$id" ok "${prefix}_ok"
  fi
}
check_age backup "$BACKUP_DIR_VALUE/.last_daily_ok" backup
[ -z "$OFFSITE_REMOTE" ] || check_age offsite "$BACKUP_DIR_VALUE/.last_offsite_ok" offsite

# --- media library copy (v11, O7) ---
# the report is one JSON line written by backup-media-offsite.sh: state ok|failed|off, at and lastOkAt in epoch seconds
media_field() { sed -n "s/.*\"$1\":\"\{0,1\}\([a-z0-9]*\).*/\1/p" "$MEDIA_REPORT" 2>/dev/null | head -1; }
if [ -n "$MEDIA_REMOTE" ]; then
  if [ -f "$MEDIA_REPORT" ]; then
    MEDIA_STATE="$(media_field state)"
    MEDIA_LAST_OK="$(media_field lastOkAt)"
    MEDIA_AT="$(media_field at)"
    if [ "$MEDIA_STATE" = "failed" ]; then
      record media fail media_failed
    elif whole_number "${MEDIA_LAST_OK:-}"; then
      if [ $((NOW - MEDIA_LAST_OK)) -gt $((MAX_AGE_HOURS * 3600)) ]; then
        record media fail media_stale $(( (NOW - MEDIA_LAST_OK) / 3600 ))
      else
        record media ok media_ok
      fi
    elif [ "$MEDIA_STATE" = "off" ] && whole_number "${MEDIA_AT:-}"; then
      # written before the remote was set: no copy yet
      if [ $((NOW - MEDIA_AT)) -gt $((MAX_AGE_HOURS * 3600)) ]; then record media fail media_missing; else record media ok media_ok; fi
    else
      record media fail media_unreadable
    fi
  elif [ $((NOW - FIRST_RUN)) -gt $((MAX_AGE_HOURS * 3600)) ]; then
    record media fail media_missing
  else
    record media ok media_ok
  fi
fi

# --- monthly backup (package 10) ---
# one JSON line written by backup-monthly.sh every night, also on the nights with nothing to keep
if [ -f "$MONTHLY_REPORT" ]; then
  MONTHLY_STATE="$(sed -n 's/.*"state":"\([a-z]*\)".*/\1/p' "$MONTHLY_REPORT" 2>/dev/null | head -1)"
  MONTHLY_LAST_OK="$(sed -n 's/.*"lastOkAt":\([0-9]*\).*/\1/p' "$MONTHLY_REPORT" 2>/dev/null | head -1)"
  if [ "$MONTHLY_STATE" = "failed" ] && [ -z "$MONTHLY_LAST_OK" ] && [ $((NOW - FIRST_RUN)) -le $((36 * 3600)) ] \
      && grep -q '"error":"no-backup"' "$MONTHLY_REPORT" 2>/dev/null; then
    # a new server: the job ran before the first daily backup, which the backup check above waits for too
    record monthly ok monthly_ok
  elif [ "$MONTHLY_STATE" = "failed" ]; then
    record monthly fail monthly_failed
  elif [ "$MONTHLY_STATE" != "ok" ] || ! whole_number "${MONTHLY_LAST_OK:-}"; then
    record monthly fail monthly_unreadable
  elif [ $((NOW - MONTHLY_LAST_OK)) -gt $((36 * 3600)) ]; then
    record monthly fail monthly_stale $(( (NOW - MONTHLY_LAST_OK) / 3600 ))
  else
    record monthly ok monthly_ok
  fi
  rm -f "$STATE_DIR/monthly_awaited"
elif [ -f "$CRON_FILE_VALUE" ] && grep -v '^[[:space:]]*#' "$CRON_FILE_VALUE" 2>/dev/null | grep -q 'backup-monthly\.sh'; then
  # scheduled: its first night has until 36 hours after the monitor first saw the job (the job is newer than the monitor)
  AWAITED="$(cat "$STATE_DIR/monthly_awaited" 2>/dev/null || true)"
  if ! whole_number "${AWAITED:-}"; then
    # not there yet, or not readable (left by a run of another user): the wait starts now
    AWAITED="$NOW"
    rm -f "$STATE_DIR/monthly_awaited"
    echo "$NOW" > "$STATE_DIR/monthly_awaited"
  fi
  if [ $((NOW - AWAITED)) -gt $((36 * 3600)) ]; then record monthly fail monthly_missing; fi
else
  # no job and no report: what an earlier job left would come back as a stale alert or «resolved» when it is set again
  rm -f "$STATE_DIR/monthly_awaited" "$STATE_DIR/check_monthly"
fi

# --- event queue (only while the app answers; a down app is already the app alert) ---
metric() { echo "$METRICS" | awk -v n="$1" '$1 == n { printf "%d", $2; found = 1 } END { if (!found) exit 1 }'; }
if [ "$APP_CODE" = "200" ]; then
  if [ -z "$METRICS_TOKEN_VALUE" ]; then
    record events fail events_unreadable "METRICS_TOKEN"
  elif ! METRICS="$(curl -fsS -m 15 -K - "$BASE_URL/metrics" 2>/dev/null <<< "header = $(curl_quote "X-Metrics-Token: $METRICS_TOKEN_VALUE")")"; then
    record events fail events_unreadable "/metrics"
  else
    UP="$(metric erp_queue_metrics_up)" || UP=""
    DLQ="$(metric erp_dead_letter_unresolved)" || DLQ=""
    STUCK="$(metric erp_outbox_stuck)" || STUCK=""
    if [ "$UP" != "1" ] || ! whole_number "$DLQ" || ! whole_number "$STUCK"; then
      record events fail events_unreadable "erp_queue_metrics_up"
    elif [ "$DLQ" -gt 0 ] || [ "$STUCK" -gt 0 ]; then
      record events fail events_bad "$DLQ" "$STUCK"
    else
      record events ok events_ok
    fi
    echo "$METRICS" | grep -E '^erp_' > "$STATE_DIR/metrics.last" 2>/dev/null || true
  fi
fi

# --- nightly backup check (v10.3.24, TD-1350) ---
# the verdict of nightlyVerifyVerdict (src/lib/system/nightlyVerify.ts) from the report: «failed <reason>», «worse <n>»,
# «stale <hours>», «ok» or «unreadable»; a failed night stays failed however old its report is
# shellcheck disable=SC2016 # the $ is JavaScript run by node, not the shell
NIGHTLY_VERDICT_JS='
const fs = require("fs");
let r;
try { r = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch { console.log("unreadable"); process.exit(0); }
const finished = Date.parse(r && r.finishedAt);
if (!r || r.version !== 1 || !Number.isFinite(finished) || typeof r.restoreOk !== "boolean" || !Array.isArray(r.worse)) { console.log("unreadable"); process.exit(0); }
const hours = Math.floor((Date.now() - finished) / 3600000);
if (r.failure) console.log(`failed ${r.failure}`);
else if (!r.restoreOk) console.log("failed restore");
else if (r.health === null || r.invariants === null) console.log("failed check");
else if (Date.now() - finished > 36 * 3600000) console.log(`stale ${hours}`);
else if (r.worse.length > 0) console.log(`worse ${r.worse.length}`);
else console.log("ok");
'
if [ -f "$NIGHTLY_REPORT" ]; then
  if ! command -v node >/dev/null 2>&1; then
    log "WARNING: node not found; the nightly backup check report is not read"
    record nightly fail nightly_unreadable
  else
    read -r NIGHTLY_STATUS NIGHTLY_ARG <<< "$(node -e "$NIGHTLY_VERDICT_JS" "$NIGHTLY_REPORT" 2>/dev/null || echo unreadable)" || true
    case "${NIGHTLY_STATUS:-unreadable}" in
      ok) record nightly ok nightly_ok ;;
      failed) record nightly fail nightly_failed ;;
      worse) record nightly fail nightly_worse "${NIGHTLY_ARG:-0}" ;;
      stale) record nightly fail nightly_stale "${NIGHTLY_ARG:-0}" ;;
      *) record nightly fail nightly_unreadable ;;
    esac
  fi
elif [ -f "$CRON_FILE_VALUE" ] && grep -v '^[[:space:]]*#' "$CRON_FILE_VALUE" 2>/dev/null | grep -q 'nightly-verify\.sh' \
    && [ $((NOW - FIRST_RUN)) -gt $((36 * 3600)) ]; then
  # scheduled, but no night has written its report (it stopped before writing one, e.g. without node_modules/.bin/tsx)
  record nightly fail nightly_missing
else
  record nightly ok nightly_ok
fi

# --- send ---
[ "${#LINES[@]}" -gt 0 ] || exit "$FAILED"
HOST="$(hostname 2>/dev/null || echo server)"
MESSAGE="$(text title "$HOST")"
for l in "${LINES[@]}"; do MESSAGE+=$'\n'"• $l"; done

SENT=0; CHANNELS=0
# send_bot TOKEN CHAT API NAME: one Telegram-style bot; a failure is logged and the other channels still run
send_bot() {
  [ -n "$1" ] && [ -n "$2" ] || return 0
  CHANNELS=$((CHANNELS + 1))
  if curl -fsS -m 20 -o /dev/null -X POST -K - \
      --data-urlencode "chat_id=${2}" --data-urlencode "text=${MESSAGE}" <<< "url = $(curl_quote "${3%/}/bot${1}/sendMessage")"; then
    SENT=1
  else
    log "WARNING: the bot alert could not be sent ($4)"
  fi
}
send_bot "$BOT_TOKEN" "$BOT_CHAT" "$BOT_API" "bot 1"
send_bot "$BOT2_TOKEN" "$BOT2_CHAT" "$BOT2_API" "bot 2"
if [ -n "$SMTP_URL" ] && [ -n "$EMAIL_TO" ]; then
  CHANNELS=$((CHANNELS + 1))
  MAIL_FILE="$(mktemp)"
  {
    echo "From: ${SMTP_USER:-papital-erp}"
    echo "To: $EMAIL_TO"
    echo "Subject: =?UTF-8?B?$(text title "$HOST" | base64 -w0)?="
    echo "MIME-Version: 1.0"
    echo "Content-Type: text/plain; charset=UTF-8"
    echo "Content-Transfer-Encoding: 8bit"
    echo
    echo "$MESSAGE"
  } > "$MAIL_FILE"
  if curl -fsS -m 30 --ssl-reqd --url "$SMTP_URL" -K - \
      --mail-from "${SMTP_USER}" --mail-rcpt "$EMAIL_TO" --upload-file "$MAIL_FILE" >/dev/null <<< "user = $(curl_quote "${SMTP_USER}:${SMTP_PASSWORD}")"; then
    SENT=1
  else
    log "WARNING: the e-mail alert could not be sent"
  fi
  rm -f "$MAIL_FILE"
fi

if [ "$CHANNELS" -eq 0 ]; then
  log "WARNING: no alert channel configured (ALERT_BOT_TOKEN/ALERT_CHAT_ID, ALERT_BOT2_TOKEN/ALERT_BOT2_CHAT_ID or ALERT_SMTP_URL/ALERT_EMAIL_TO); ${#LINES[@]} alert line(s) not sent"
  exit 2
fi
if [ "$SENT" -eq 1 ]; then
  # the failures queued in this run were sent: their next reminder waits MONITOR_REPEAT_HOURS
  for f in "${PENDING_IDS[@]}"; do
    [ -f "$f" ] || continue
    read -r since _ < "$f" || true
    echo "${since:-$NOW} $NOW" > "$f"
  done
  log "Alert sent: ${#LINES[@]} line(s)"
else
  log "ERROR: no alert channel accepted the message; it is sent again on the next run"
  exit 2
fi
exit "$FAILED"
