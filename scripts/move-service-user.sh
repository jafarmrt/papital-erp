#!/usr/bin/env bash
# scripts/move-service-user.sh — package 10 (server upkeep): gives an install that runs as root the layout a new install
# has since v11.4: the service, its backups and its monitor run as their own system user.
#
#   sudo bash scripts/move-service-user.sh              check only: says what would change and what stands in the way
#   sudo bash scripts/move-service-user.sh --apply      makes the change (the application is down for a few seconds)
#   sudo bash scripts/move-service-user.sh --rollback   puts the earlier layout back, at any later time
#
# What --apply does, in this order:
#   1. checks everything the check does, and stops with nothing changed when one of them stands in the way;
#   2. makes the user (SERVICE_USER, default papital; home /var/lib/papital), copies root's rclone configuration to it,
#      lets it read .env through its group and tries, as that user, node, the code, the database and the backup remote,
#      all while the service still runs untouched;
#   3. rewrites the cron file for that user (scripts/install-ops-cron.sh, the times stay);
#   4. stops the service, gives the user the folders the app writes (logs, uploads, attachments, media library,
#      backups), adds the systemd drop-in papital-erp.service.d/service-user.conf and starts the service again;
#   5. waits for /health/startup. Any failure from step 2 on puts the earlier layout back by itself;
#   6. takes one daily backup as the new user, its off-server copy included, to prove tonight's will work.
# No data is changed, moved or deleted: only owners, one drop-in, the cron file and the mode of .env. The unit file, the
# database, nginx, SSH and the shop site's service are not touched.
#
# Environment: APP_DIR, SERVICE_USER, STARTUP_TIMEOUT (seconds, default 300); MOVE_STATE_DIR (default
# /var/lib/papital-erp/service-user-move) keeps what --rollback needs and the log.
set -euo pipefail
umask 022

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
# without links, like the folders below: a folder of the app is told from its code by its path
GIVEN_DIR="$APP_DIR"
APP_DIR="$(readlink -f "$APP_DIR")"
NEW_USER="${SERVICE_USER:-papital}"
SERVICE_NAME="papital-erp"
UNIT_DIR="${SYSTEMD_UNIT_DIR:-/etc/systemd/system}"
UNIT_FILE="$UNIT_DIR/$SERVICE_NAME.service"
DROPIN="$UNIT_DIR/$SERVICE_NAME.service.d/service-user.conf"
STATE_DIR="${MOVE_STATE_DIR:-/var/lib/papital-erp/service-user-move}"
SAVED="$STATE_DIR/before"
CRON_FILE="${CRON_FILE:-/etc/cron.d/papital-erp}"
ROOT_HOME="$(getent passwd root | cut -d: -f6)"
MODE=check
case "${1:-}" in
  '') ;;
  --apply) MODE=apply ;;
  --rollback) MODE=rollback ;;
  *) echo "Usage: sudo bash scripts/move-service-user.sh [--apply | --rollback]" >&2; exit 2 ;;
esac

LOG_FILE=""
# never fails: when nothing takes the output any more, it and that of every later command goes to the log file alone
log() {
  echo "[$(date '+%H:%M:%S')] $*" 2>/dev/null && return 0
  [ -n "$LOG_FILE" ] || return 0
  exec >> "$LOG_FILE" 2>&1
  echo "[$(date '+%H:%M:%S')] $*" || true
}
die()  { log "ERROR: $*"; exit 1; }
[ "$(id -u)" -eq 0 ] || die "Run it as root: sudo bash $APP_DIR/scripts/move-service-user.sh"
cd "$APP_DIR" || die "Application directory not found: $APP_DIR"
[ -f .env ] && [ ! -L .env ] || die "$APP_DIR/.env not found (or it is a link)"
command -v systemctl >/dev/null 2>&1 || die "systemd is required"
command -v runuser >/dev/null 2>&1 || die "runuser is required (apt-get install -y util-linux)"
command -v flock >/dev/null 2>&1 || die "flock is required (apt-get install -y util-linux)"
# shellcheck source=scripts/update-steps.sh
source scripts/update-steps.sh
# shellcheck source=scripts/ops-lock.sh
source scripts/ops-lock.sh
env_value() { env_file_get "$APP_DIR/.env" "$1"; }
absolute() { case "$1" in /*) echo "$1" ;; *) echo "$APP_DIR/$1" ;; esac; }

APP_PORT="$(env_value PORT)"; APP_PORT="${APP_PORT:-3000}"
CURRENT_USER="$(update_service_user "$SERVICE_NAME")"
user_home() { getent passwd "$1" | cut -d: -f6; }
# a command as the new user with that user's own home (rclone reads its configuration there), as cron runs it
as_new_user() { runuser -u "$NEW_USER" -- env HOME="$(user_home "$NEW_USER")" "$@"; }

# ---------- the folders the app writes, each once, links resolved ----------
# The same list as install.sh; links are followed here because only root wrote in these folders until now
STATE_DIRS=()
MISSING_DIRS=()
STATE_PROBLEMS=()
collect_state_dirs() {
  local raw dir owner seen
  for raw in "$(env_value LOG_DIR)" logs public/uploads "$(env_value UPLOADS_DIR)" public/uploads/.attachments \
    "$(env_value ATTACHMENTS_DIR)" media-library "$(env_value MEDIA_DIR)" "$BACKUP_ROOT"; do
    [ -n "$raw" ] || continue
    dir="$(absolute "$raw")"
    if [ ! -e "$dir" ] && [ ! -L "$dir" ]; then
      # not there yet: the new user could not make it in a folder of root, so --apply makes it, as install.sh does
      dir="$(readlink -m "$dir")"
      for seen in "${STATE_DIRS[@]}" "${MISSING_DIRS[@]}"; do case "$dir/" in "$seen"/*) continue 2 ;; esac; done
      MISSING_DIRS+=("$dir")
      continue
    fi
    if [ -L "$dir" ] && [ "$(stat -c %U "$dir")" != root ]; then STATE_PROBLEMS+=("$dir is a link root did not make"); continue; fi
    dir="$(readlink -f "$dir")"
    if [ ! -d "$dir" ]; then STATE_PROBLEMS+=("$dir is not a folder"); continue; fi
    # never a folder that holds more than the app's own files
    case "$APP_DIR/" in "${dir%/}/"*) STATE_PROBLEMS+=("$dir holds the application itself"); continue ;; esac
    case "$dir" in
      /|/bin|/boot|/dev|/etc|/home|/lib|/lib64|/media|/mnt|/opt|/proc|/root|/run|/sbin|/srv|/sys|/tmp|/usr|/var|/var/backups|/var/lib|/var/log|/etc/*|/usr/*|/boot/*|/proc/*|/sys/*|/dev/*)
        STATE_PROBLEMS+=("$dir is a folder of the system, not of the app"); continue ;;
    esac
    owner="$(stat -c %U "$dir")"
    case "$owner" in root|"$NEW_USER") ;; *) STATE_PROBLEMS+=("$dir belongs to $owner"); continue ;; esac
    for seen in "${STATE_DIRS[@]}"; do case "$dir/" in "$seen"/*) continue 2 ;; esac; done
    STATE_DIRS+=("$dir")
  done
}
BACKUP_ROOT="$(env_value BACKUP_DIR)"; BACKUP_ROOT="$(absolute "${BACKUP_ROOT:-/var/backups/erp}")"

# ---------- what the service needs to read ----------
CODE_PATHS=()
for p in dist node_modules drizzle scripts src public package.json tsconfig.json; do [ ! -e "$p" ] || CODE_PATHS+=("$p"); done
# code the user <1> cannot read (the folders of the app's own files left out), at most 1000 lines
unreadable_code() {
  local user="$1" dir prune=()
  for dir in "${STATE_DIRS[@]}"; do case "$dir" in "$APP_DIR"/*) prune+=(-path "${dir#"$APP_DIR"/}" -o) ;; esac; done
  runuser -u "$user" -- find "${CODE_PATHS[@]}" \( "${prune[@]}" -false \) -prune -o ! -type l \( ! -readable -o -type d ! -executable \) -print 2>/dev/null | head -1000 || true
}
# code every user may write (a zip or an odd umask leaves it so): root runs some of it every night
writable_code() {
  local dir prune=()
  for dir in "${STATE_DIRS[@]}"; do case "$dir" in "$APP_DIR"/*) prune+=(-path "$dir" -o) ;; esac; done
  find "$APP_DIR" -xdev \( "${prune[@]}" -false \) -prune -o ! -type l -perm /o=w "$@" 2>/dev/null || true
}
# the backup jobs of the cron file that are running now, by script name
running_jobs() {
  local job
  for job in backup backup-media-offsite backup-monthly; do
    ! pgrep -f "^([^ ]*/)?bash ($APP_DIR|$GIVEN_DIR)/scripts/$job\.sh( |\$)" >/dev/null 2>&1 || echo "$job.sh"
  done
}
unit_node() { sed -nE 's/^[[:space:]]*ExecStart[[:space:]]*=[[:space:]]*([^[:space:]]+).*/\1/p' "$UNIT_FILE" | tail -1; }

# ---------- the backup remote ----------
REMOTES=()
for key in BACKUP_RCLONE_REMOTE MEDIA_RCLONE_REMOTE; do
  value="$(env_value "$key")"
  [ -z "$value" ] || REMOTES+=("${value%%:*}:")
done
ROOT_RCLONE_CONFIG="$ROOT_HOME/.config/rclone/rclone.conf"
# remote_answers <user> <home>: every remote of .env can be listed by that user
remote_answers() {
  local r
  for r in "${REMOTES[@]}"; do
    timeout 120 runuser -u "$1" -- env HOME="$2" rclone lsf "$r" --max-depth 1 >/dev/null 2>&1 || return 1
  done
}

# ---------- the check ----------
STOPS=0
line_ok()   { log "  ok    $*"; }
line_note() { log "  note  $*"; }
line_stop() { log "  STOP  $*"; STOPS=$((STOPS + 1)); }
run_check() {
  local probe_user node_bin bad dir size p
  log "Checking $APP_DIR (nothing is changed)"
  [ -f "$UNIT_FILE" ] || { line_stop "no unit file $UNIT_FILE"; return 0; }
  line_ok "the service runs as $CURRENT_USER; it would run as $NEW_USER"
  # files other users may read are what the new user may read; before it exists, «nobody» stands in for it
  probe_user=nobody
  if id "$NEW_USER" >/dev/null 2>&1; then
    probe_user="$NEW_USER"
    [ "$(id -u "$NEW_USER")" -ne 0 ] || line_stop "$NEW_USER is root"
    if id -nG "$NEW_USER" | tr ' ' '\n' | grep -qxE 'root|sudo|wheel|admin|adm|docker|lxd|disk'; then line_stop "$NEW_USER is in a group with rights over the server"; fi
    case "$(user_home "$NEW_USER")" in ''|/|/root|/nonexistent) line_stop "$NEW_USER has no home folder of its own" ;; esac
  fi
  if curl -fsS -m 10 "http://localhost:$APP_PORT/health/startup" >/dev/null 2>&1; then line_ok "the application answers on port $APP_PORT"
  else line_stop "the application does not answer as started on port $APP_PORT: put that right first"; fi
  if [ -e "$APP_DIR/$UPDATE_SWAP_MARKER_NAME" ]; then line_stop "an earlier update stopped half way; run update.sh first"; fi
  node_bin="$(unit_node)"
  if runuser -u "$probe_user" -- "$node_bin" --version >/dev/null 2>&1; then line_ok "node: $node_bin"
  else line_stop "another user cannot run $node_bin (a node inside root's home?)"; fi
  if ! runuser -u "$probe_user" -- test -x "$APP_DIR"; then line_stop "another user cannot enter $APP_DIR"
  else
    bad="$(unreadable_code "$probe_user" | grep -c . || true)"
    if [ "$bad" -eq 0 ]; then line_ok "the code is readable"; else line_note "$bad file(s) of the code are readable by root only; --apply makes them readable (the code is public)"; fi
  fi
  [ -z "$(writable_code -print -quit)" ] || line_note "some of the code is writable by every user; --apply takes that away"
  for p in "${STATE_PROBLEMS[@]}"; do line_stop "$p"; done
  for dir in "${STATE_DIRS[@]}"; do
    size="$(du -sh "$dir" 2>/dev/null | cut -f1 || true)"
    line_ok "goes to $NEW_USER: $dir (${size:-?})"
  done
  for dir in "${MISSING_DIRS[@]}"; do line_ok "would be made for $NEW_USER: $dir"; done
  bad="$(running_jobs | tr '\n' ' ')"
  [ -z "$bad" ] || line_stop "running now: ${bad% }; run this again when it has finished"
  if [ -n "$(env_value RCLONE_CONFIG)" ]; then
    line_stop "RCLONE_CONFIG is set in .env; put that file at $ROOT_RCLONE_CONFIG and remove the line first"
  elif [ "${#REMOTES[@]}" -eq 0 ]; then
    line_note "no off-server copy is set in .env (docs/OFFSITE_BACKUP.md)"
  elif [ ! -f "$ROOT_RCLONE_CONFIG" ]; then line_stop "the off-server copy is set in .env but $ROOT_RCLONE_CONFIG is missing"
  elif remote_answers root "$ROOT_HOME"; then line_ok "the off-server remote answers; its configuration would be copied to $NEW_USER"
  else line_stop "the off-server remote does not answer now; check: rclone lsf ${REMOTES[0]}"; fi
  if [ -f "$CRON_FILE" ]; then line_ok "$CRON_FILE would run its jobs as $NEW_USER"; else line_note "no $CRON_FILE yet; it would be written"; fi
  # a job of an older hand-written schedule would go on writing root's files into the folders of the new user
  if grep -lsE '/scripts/(backup|monitor|backup-media-offsite)\.sh' /var/spool/cron/crontabs/* /etc/crontab 2>/dev/null | grep -q .; then
    line_stop "root's own crontab also runs a backup or monitor script; remove that line first (crontab -e)"
  fi
}

# ---------- going back ----------
restart_and_verify() {
  systemctl daemon-reload
  systemctl restart "$SERVICE_NAME" || return 1
  bash scripts/verify-startup.sh "$APP_PORT" "${STARTUP_TIMEOUT:-300}"
}
# put_back [untouched]: «untouched» when the service was never stopped, so it is not restarted either
put_back() {
  local rc=0 kind a b path
  log "Putting the earlier layout back ..."
  [ "${1:-}" = untouched ] || systemctl stop "$SERVICE_NAME" 2>/dev/null || true
  rm -f "$DROPIN"
  rmdir "$(dirname "$DROPIN")" 2>/dev/null || true
  systemctl daemon-reload || rc=1
  while IFS='|' read -r kind a b path; do
    case "$kind" in
      # what is inside was not handed over yet when the service was never stopped (the cron file gives logs/ itself)
      dir) if [ -d "$path" ] && [ ! -L "$path" ]; then
             if [ "${1:-}" = untouched ]; then chown -h "$a" "$path" || rc=1; else chown -R -h "$a" "$path" || rc=1; fi
             chmod "$b" "$path" || rc=1
           fi ;;
      env) chown "$a" "$APP_DIR/.env" || rc=1; chmod "$b" "$APP_DIR/.env" || rc=1 ;;
      made) if [ -d "$path" ] && [ ! -L "$path" ]; then chown -R -h root:root "$path" || rc=1; fi ;;
      # a server that had no schedule before keeps one when it is put back by hand later: backups never stop by it
      cron) if [ "$a" = yes ] || [ "$MODE" = rollback ]; then APP_DIR="$APP_DIR" bash scripts/install-ops-cron.sh root >/dev/null 2>&1 || rc=1; else rm -f "$CRON_FILE"; fi ;;
    esac
  done < "$SAVED"
  if [ "${1:-}" != untouched ] && ! restart_and_verify; then
    log "ERROR: the service did not start: journalctl -u $SERVICE_NAME -n 50"
    return 1
  fi
  [ "$rc" -eq 0 ] || { log "WARNING: part of the earlier layout could not be put back (see above); the service runs as root"; return 1; }
  mv -f "$SAVED" "$SAVED.undone"
  rm -f "$SAVED.running"
  log "The service runs as root, as before. (The user $NEW_USER and its own copy of the rclone configuration stay; root's was not changed.)"
}

# start_log <name>: from here on everything also goes to a log. A dropped SSH session or a closed pipe must not stop the
# run half way: HUP and PIPE are ignored, and the log goes on without the terminal. Ctrl-C reaches the log writer too: it
# lives on, to show how the earlier layout is put back
start_log() {
  [ ! -L "$STATE_DIR" ] || die "$STATE_DIR is a link"
  # a parent that is there keeps its mode: it may be a folder of the system
  [ -d "$(dirname "$STATE_DIR")" ] || install -d -m 700 "$(dirname "$STATE_DIR")"
  install -d -m 700 "$STATE_DIR"
  trap '' HUP PIPE
  LOG_FILE="$STATE_DIR/$1-$(date +%Y%m%d-%H%M%S).log"
  ( umask 077; : > "$LOG_FILE" )
  # (the log writer lets go of the update lock it inherits, or the backup of step 5 would wait for this very run)
  exec > >(trap '' INT TERM; exec 9>&-; exec tee -a --output-error=warn "$LOG_FILE") 2>&1
}

take_lock() {
  ( umask 022; : >> "$APP_DIR/$UPDATE_LOCK_NAME" )
  exec 9>"$APP_DIR/$UPDATE_LOCK_NAME"
  flock -w 10 9 || die "An update is running. Nothing was changed; run this again when it has finished."
  ops_wait_idle "$APP_DIR" "${UPDATE_OPS_WAIT_SECONDS:-1800}" || die "A backup or restore is still running. Nothing was changed; run this again later."
}

if [ "$MODE" = rollback ]; then
  [ -f "$SAVED" ] || die "There is nothing to put back ($SAVED does not exist)."
  take_lock
  start_log rollback
  trap '' INT TERM
  put_back
  exit $?
fi

if [ "$CURRENT_USER" = "$NEW_USER" ] && [ ! -f "$SAVED.running" ]; then
  log "The service already runs as $NEW_USER. Nothing to do."
  exit 0
fi
[ "$CURRENT_USER" = root ] || [ "$CURRENT_USER" = "$NEW_USER" ] || die "The service runs as $CURRENT_USER, not root; this script does not change that."
[ ! -f "$SAVED.running" ] || die "An earlier --apply stopped half way. Put the earlier layout back first: sudo bash scripts/move-service-user.sh --rollback"
[ "$MODE" != apply ] || start_log move
collect_state_dirs
run_check
if [ "$STOPS" -gt 0 ]; then
  log "$STOPS thing(s) stand in the way (STOP above). Nothing was changed."
  exit 1
fi
if [ "$MODE" = check ]; then
  log "Ready. Nothing was changed. To make the change: sudo bash scripts/move-service-user.sh --apply"
  exit 0
fi

# ---------- --apply ----------
take_lock

{
  echo "env|$(stat -c '%u:%g|%a' .env)|.env"
  if [ -f "$CRON_FILE" ]; then echo "cron|yes||"; else echo "cron|no||"; fi
  for dir in "${STATE_DIRS[@]}"; do echo "dir|$(stat -c '%u:%g|%a' "$dir")|$dir"; done
  for dir in "${MISSING_DIRS[@]}"; do echo "made|||$dir"; done
} > "$SAVED.new"
mv -f "$SAVED.new" "$SAVED"
: > "$SAVED.running"
APPLIED=0
TOUCHED=untouched
on_exit() {
  local rc=$?
  trap '' INT TERM
  if [ "$APPLIED" -eq 0 ]; then
    log "The change did not finish."
    if put_back "$TOUCHED"; then log "Nothing is different from before. Log: $LOG_FILE"; else log "Run: sudo bash scripts/move-service-user.sh --rollback    Log: $LOG_FILE"; fi
    [ "$rc" -ne 0 ] || rc=1
  fi
  exit "$rc"
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

log "[1/5] The user $NEW_USER, its rclone configuration and its read access to .env"
if ! id "$NEW_USER" >/dev/null 2>&1; then
  useradd --system --user-group --home-dir "/var/lib/$NEW_USER" --no-create-home --shell /usr/sbin/nologin "$NEW_USER"
fi
NEW_GROUP="$(id -gn "$NEW_USER")"
NEW_HOME="$(user_home "$NEW_USER")"
[ -n "$NEW_HOME" ] || die "$NEW_USER has no home folder"
[ -d "$NEW_HOME" ] || install -d -m 750 -o "$NEW_USER" -g "$NEW_GROUP" "$NEW_HOME"
if [ "${#REMOTES[@]}" -gt 0 ]; then
  # written by the user itself, so root never writes by path into its home; one it changed after root's was last changed
  # (its access was set up again) is kept
  # shellcheck disable=SC2016 # the $ belongs to the inner shell
  runuser -u "$NEW_USER" -- sh -c '
    umask 077; f="$1/.config/rclone/rclone.conf"
    if [ -s "$f" ] && [ "$(stat -c %Y "$f")" -gt "$2" ]; then echo "  (its own newer $f is kept)"; exit 0; fi
    mkdir -p "$1/.config/rclone" && cat > "$f"' conf "$NEW_HOME" "$(stat -L -c %Y "$ROOT_RCLONE_CONFIG")" < "$ROOT_RCLONE_CONFIG"
fi
chown "root:$NEW_GROUP" .env
chmod 640 .env
if [ -n "$(unreadable_code "$NEW_USER")" ]; then
  # only the code, never the folders of the app's own files
  prune=()
  for dir in "${STATE_DIRS[@]}"; do case "$dir" in "$APP_DIR"/*) prune+=(-path "${dir#"$APP_DIR"/}" -o) ;; esac; done
  find "${CODE_PATHS[@]}" \( "${prune[@]}" -false \) -prune -o ! -type l -exec chmod o+rX {} +
fi
# as install.sh does: the new user must not be able to change what root runs
writable_code -exec chmod o-w {} +
[ -z "$(writable_code -print -quit)" ] || die "some of the code stays writable by every user"

log "[2/5] Trying node, the code, the database and the remote as $NEW_USER (the service still runs untouched)"
NODE_BIN="$(unit_node)"
[ -z "$(unreadable_code "$NEW_USER")" ] || die "$NEW_USER cannot read the code"
# shellcheck disable=SC2016 # the $ is JavaScript run by node, not the shell
as_new_user "$NODE_BIN" --env-file="$APP_DIR/.env" -e '
  const { Client } = require(process.argv[1] + "/node_modules/pg");
  const e = process.env;
  const c = new Client(e.SQL_HOST ? { host: e.SQL_HOST, user: e.SQL_USER, password: e.SQL_PASSWORD, database: e.SQL_DB_NAME } : { connectionString: e.DATABASE_URL });
  c.connect().then(() => c.query("SELECT 1")).then(() => c.end()).catch((err) => { console.error(err.code || err.message); process.exit(1); });' "$APP_DIR" \
  || die "$NEW_USER could not reach the database"
if [ "${#REMOTES[@]}" -gt 0 ]; then remote_answers "$NEW_USER" "$NEW_HOME" || die "$NEW_USER could not reach the off-server remote"; fi

log "[3/5] The cron file"
APP_DIR="$APP_DIR" CRON_FILE="$CRON_FILE" bash scripts/install-ops-cron.sh "$NEW_USER"
# a backup of root that started in these seconds waits for this run and would then write root's files among the new user's
bad="$(running_jobs | tr '\n' ' ')"
[ -z "$bad" ] || die "${bad% } started just now; run this again when it has finished"
# a monitor run root started a moment ago finishes first, or it would leave root's files behind
for _ in $(seq 1 30); do pgrep -f "^([^ ]*/)?bash ($APP_DIR|$GIVEN_DIR)/scripts/monitor\.sh( |\$)" >/dev/null 2>&1 || break; sleep 2; done

log "[4/5] Stopping the service, handing over the folders, starting it as $NEW_USER"
STOPPED_AT="$(date +%s)"
TOUCHED=""
systemctl stop "$SERVICE_NAME"
for dir in "${STATE_DIRS[@]}"; do chown -R -h "$NEW_USER:$NEW_GROUP" "$dir"; done
for dir in "${MISSING_DIRS[@]}"; do
  mode=750
  [ "$dir" != "$BACKUP_ROOT" ] || mode=700
  install -d -m "$mode" -o "$NEW_USER" -g "$NEW_GROUP" "$dir"
done
for dir in "${STATE_DIRS[@]}" "${MISSING_DIRS[@]}"; do
  as_new_user sh -c 'f="$1/.write-test.$$"; : > "$f" && rm -f "$f"' test "$dir" || die "$NEW_USER cannot write in $dir"
done
install -d -m 755 "$(dirname "$DROPIN")"
cat > "$DROPIN" <<UNIT
# written by scripts/move-service-user.sh; the same options install.sh gives a new install
[Service]
User=$NEW_USER
Group=$NEW_GROUP
UMask=0027
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
UNIT
restart_and_verify || die "the service did not start as $NEW_USER: journalctl -u $SERVICE_NAME -n 50"
RUNS_AS="$(ps -o user= -p "$(systemctl show -p MainPID --value "$SERVICE_NAME")" 2>/dev/null | tr -d ' ' || true)"
[ "$RUNS_AS" = "$NEW_USER" ] || die "the service runs as ${RUNS_AS:-an unknown user}, not $NEW_USER"
APPLIED=1
rm -f "$SAVED.running"
log "The service runs as $NEW_USER (it was down for $(( $(date +%s) - STOPPED_AT )) seconds)."

log "[5/5] One backup as $NEW_USER, to prove tonight's will work"
# the daily backup waits while an update holds this lock
flock -u 9
exec 9>&-
BACKUP_RC=0
( trap - PIPE; as_new_user env APP_DIR="$APP_DIR" bash scripts/backup.sh ) || BACKUP_RC=$?
case "$BACKUP_RC" in
  0) log "DONE. The service, its backups and its monitor run as $NEW_USER." ;;
  3) log "DONE, but the off-server copy of this backup failed (above). The backup on this server is complete; run it again later: sudo -u $NEW_USER -H bash $APP_DIR/scripts/backup.sh" ;;
  *) log "The service runs as $NEW_USER, but the backup FAILED (above). Send the lines above, or go back with --rollback." ;;
esac
log "To go back at any time: cd $APP_DIR && sudo bash scripts/move-service-user.sh --rollback"
[ "$BACKUP_RC" -eq 0 ]
