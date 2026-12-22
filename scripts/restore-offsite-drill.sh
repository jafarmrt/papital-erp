#!/bin/bash
# scripts/restore-offsite-drill.sh — package 10 (server upkeep): the restore drill of the off-server copy.
#
#   sudo bash scripts/restore-offsite-drill.sh                     the newest copy, with the rclone configuration of this server
#   sudo bash scripts/restore-offsite-drill.sh --kept-passwords    the same, with the two crypt passwords typed in
#   … [--kind daily|monthly|yearly]                                which copy (default daily)
#
# The nightly check restores the backup that is still on this server. This drill proves the other half: that the newest
# copy on the encrypted remote is complete, can be decrypted and restores. It downloads that copy into a private folder,
# restores it into a drill database with scripts/restore.sh (the live database is never touched), checks that the .env
# copy holds this server's ERP_SECRETS_KEY, and removes everything it downloaded.
# --kept-passwords asks for the two passwords the owner keeps off this server and uses only them: it proves that the
# copy could be opened on a new server when this one is gone. They are typed unseen and never written to a log, a
# command line or the server's own rclone configuration.
# Run it twice a year. Exit 0 when the copy restores; the time of the last good drill is in
# APP_DIR/logs/offsite-drill.json. Settings: BACKUP_RCLONE_REMOTE, RCLONE_CONFIG, BACKUP_DIR, as backup-offsite.sh.
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
KEPT=0
KIND=daily
while [ $# -gt 0 ]; do
  case "$1" in
    --kept-passwords) KEPT=1 ;;
    --kind) shift; KIND="${1:-}" ;;
    *) echo "Usage: sudo bash scripts/restore-offsite-drill.sh [--kept-passwords] [--kind daily|monthly|yearly]" >&2; exit 2 ;;
  esac
  shift
done
case "$KIND" in daily|monthly|yearly) ;; *) echo "--kind must be daily, monthly or yearly" >&2; exit 2 ;; esac

log()  { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }
fail() { log "Off-server drill FAILED: $*"; exit 1; }

# shellcheck source=scripts/env-file.sh
source "$(dirname "${BASH_SOURCE[0]}")/env-file.sh"
setting() {
  local key="$1" fallback="${2:-}" value
  value="${!key:-}"
  [ -n "$value" ] || value="$(env_file_get "$APP_DIR/.env" "$key")"
  echo "${value:-$fallback}"
}
REMOTE="$(setting BACKUP_RCLONE_REMOTE)"
[ -n "$REMOTE" ] || fail "BACKUP_RCLONE_REMOTE is not set in $APP_DIR/.env: there is no off-server copy (docs/OFFSITE_BACKUP.md)"
case "$REMOTE" in *:*) ;; *) fail "BACKUP_RCLONE_REMOTE must be an rclone remote such as papital-crypt: (got $REMOTE)" ;; esac
command -v rclone >/dev/null 2>&1 || fail "rclone is not installed (sudo apt-get install rclone)"

# The off-server copy is made by the owner of the backup folder (the service user), with that user's rclone configuration.
# A configuration can name programs rclone runs, so rclone always runs as that user here, never as root, in a work
# folder of that user; root only reads what comes out of it.
BACKUP_ROOT="$(setting BACKUP_DIR /var/backups/erp)"
case "$BACKUP_ROOT" in /*) ;; *) BACKUP_ROOT="$APP_DIR/$BACKUP_ROOT" ;; esac
ME="$(id -un)"
OWNER="$(stat -c %U "$BACKUP_ROOT" 2>/dev/null || echo "$ME")"
OWNER_HOME="$(getent passwd "$OWNER" | cut -d: -f6)"
[ -n "$OWNER_HOME" ] || fail "$BACKUP_ROOT belongs to no user of this server"
[ "$OWNER" = "$ME" ] || [ "$(id -u)" -eq 0 ] || fail "run this drill with sudo"
as_owner() {
  if [ "$OWNER" != "$ME" ]; then runuser -u "$OWNER" -- env HOME="$OWNER_HOME" "$@"; else "$@"; fi
}
CONFIG="$(setting RCLONE_CONFIG)"
CONFIG="${CONFIG:-$OWNER_HOME/.config/rclone/rclone.conf}"
as_owner test -f "$CONFIG" && as_owner test -r "$CONFIG" || fail "$OWNER has no readable rclone configuration at $CONFIG (run this drill with sudo)"

APP_DIR="$(cd "$APP_DIR" && pwd)"
cd /
WORK_ROOT="$(setting OFFSITE_DRILL_TMP /var/tmp)"
OWN_DIR="" WORK_DIR=""
trap 'rm -rf ${WORK_DIR:+"$WORK_DIR"} ${OWN_DIR:+"$OWN_DIR"}' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
OWN_DIR="$(mktemp -d "$WORK_ROOT/offsite-drill.XXXXXX")"
WORK_DIR="$(as_owner mktemp -d "$WORK_ROOT/offsite-drill.XXXXXX")"
# a private copy: rclone writes a renewed Google token back into the file it uses, and the drill must not change the
# server's own configuration
export RCLONE_CONFIG="$WORK_DIR/rclone.conf"
# write_config: standard input becomes the private configuration
# shellcheck disable=SC2016 # the $ belongs to the inner shell
write_config() { as_owner sh -c 'umask 077; cat > "$1"' config "$RCLONE_CONFIG"; }
as_owner cat "$CONFIG" | write_config
run_rclone() { as_owner env RCLONE_CONFIG="$RCLONE_CONFIG" rclone "$@"; }

REMOTE_NAME="${REMOTE%%:*}"
REMOTE_TYPE="$(run_rclone listremotes --long 2>/dev/null | awk -v n="$REMOTE_NAME:" '$1 == n { print $2 }' | head -1)"
[ "$REMOTE_TYPE" = "crypt" ] || fail "rclone has no crypt remote named $REMOTE_NAME in $CONFIG"

if [ "$KEPT" -eq 1 ]; then
  read -r -s -p "First crypt password (password): " PASS1; echo
  read -r -s -p "Second crypt password (password2, salt): " PASS2; echo
  [ -n "$PASS1" ] || fail "no password was typed"
  # rclone keeps a password «obscured»; it is read from standard input, never from the command line
  OBSCURED1="$(printf '%s' "$PASS1" | run_rclone obscure -)"
  OBSCURED2=""
  [ -z "$PASS2" ] || OBSCURED2="$(printf '%s' "$PASS2" | run_rclone obscure -)"
  unset PASS1 PASS2
  # the passwords of this server are taken out of the private copy and the typed ones put in; they reach awk through its
  # environment, which only its own user reads, because rclone can turn an obscured password back
  as_owner cat "$CONFIG" | SECTION="[$REMOTE_NAME]" P1="$OBSCURED1" P2="$OBSCURED2" awk '
    BEGIN { section = ENVIRON["SECTION"]; p1 = ENVIRON["P1"]; p2 = ENVIRON["P2"] }
    /^\[/ { inside = ($0 == section) }
    inside && /^[ \t]*password2?[ \t]*=/ { next }
    { print }
    $0 == section { print "password = " p1; if (p2 != "") print "password2 = " p2 }' | write_config
fi

case "$REMOTE" in *:) SOURCE="$REMOTE" ;; *) SOURCE="${REMOTE%/}/" ;; esac
LISTING="$(run_rclone lsf "$SOURCE" --max-depth 1 --files-only --include "erp_${KIND}_*.dump.gz" 2> "$OWN_DIR/rclone.err")" \
  || { tail -5 "$OWN_DIR/rclone.err"; fail "the remote $REMOTE could not be read"; }
NEWEST="$(printf '%s\n' "$LISTING" | grep -E "^erp_${KIND}_[0-9]{8}_[0-9]{6}\.dump\.gz$" | LC_ALL=C sort | tail -1 || true)"
if [ -z "$NEWEST" ]; then
  [ "$KEPT" -eq 0 ] || fail "no $KIND backup could be read on $REMOTE with the typed passwords: they are not the ones the copies were made with, or there is no copy yet (run the drill without --kept-passwords to tell the two apart)"
  fail "there is no $KIND backup on $REMOTE"
fi
NAME="${NEWEST%.dump.gz}"
FREE_KB="$(df -Pk "$WORK_DIR" | awk 'NR == 2 { print $4 }')"
NEED_BYTES="$(run_rclone lsl "$SOURCE" --max-depth 1 --include "${NAME}*" 2>/dev/null | awk '{ s += $1 } END { printf "%d", s }')"
# the copy, its dump unpacked once more by restore.sh, and a margin
[ "$FREE_KB" -gt $(( NEED_BYTES / 1024 * 3 + 524288 )) ] || fail "not enough room in $WORK_ROOT for the copy ($(( NEED_BYTES / 1048576 )) MB)"
log "Downloading $NAME from $REMOTE ($(( NEED_BYTES / 1048576 )) MB)"
run_rclone copy "$SOURCE" "$WORK_DIR/copy" --max-depth 1 --include "${NAME}*" --log-level ERROR || fail "$NAME could not be downloaded or decrypted"
for part in .dump.gz .manifest .env; do as_owner test -s "$WORK_DIR/copy/$NAME$part" || fail "$NAME$part is missing on $REMOTE"; done

# the key that reads the stored third-party passwords must be in the copy; neither value is ever printed
LIVE_KEY="$(env_file_get "$APP_DIR/.env" ERP_SECRETS_KEY)"
as_owner cat "$WORK_DIR/copy/$NAME.env" > "$OWN_DIR/copy.env"
COPY_KEY="$(env_file_get "$OWN_DIR/copy.env" ERP_SECRETS_KEY)"
[ -n "$COPY_KEY" ] || fail "the .env of $NAME holds no ERP_SECRETS_KEY"
[ "$COPY_KEY" = "$LIVE_KEY" ] || fail "the ERP_SECRETS_KEY of $NAME is not the one this server uses"
log "The .env of the copy holds this server's ERP_SECRETS_KEY"

# shellcheck disable=SC2097,SC2098 # APP_DIR is the same for both
TMPDIR="$OWN_DIR" RESTORE_MODE=drill APP_DIR="$APP_DIR" bash "$APP_DIR/scripts/restore.sh" "$WORK_DIR/copy/$NAME.dump.gz" \
  || fail "$NAME came back from $REMOTE but did not pass the restore drill (above)"

RESULT="$(printf '{"version":1,"at":%s,"backup":"%s","keptPasswords":%s}' "$(date +%s)" "$NAME" "$([ "$KEPT" -eq 1 ] && echo true || echo false)")"
LOG_OWNER="$(stat -c %U "$APP_DIR/logs" 2>/dev/null || id -un)"
# written as the owner of logs/, so root never writes by path in a folder of the service user
write_result() { if [ "$(id -u)" -eq 0 ] && [ "$LOG_OWNER" != root ]; then runuser -u "$LOG_OWNER" -- "$@"; else "$@"; fi; }
# shellcheck disable=SC2016
printf '%s\n' "$RESULT" | write_result sh -c 'umask 022; cat > "$1.tmp" && mv -f "$1.tmp" "$1"' drill "$APP_DIR/logs/offsite-drill.json" \
  || log "WARNING: the time of this drill could not be written to $APP_DIR/logs"
log "SUCCESS: $NAME was downloaded from $REMOTE, decrypted$([ "$KEPT" -eq 0 ] || echo ' with the typed passwords') and restores completely"
