#!/bin/sh
# Exercise the actual WebUI command dispatch with an isolated module directory.
set -eu
repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' 0
trap 'exit 1' 1 2 15
export fixture
mkdir "$fixture/bin"
cp "$repo/native/automation/webui.sh" "$fixture/webui.sh"
cat >"$fixture/common.sh" <<'STUB'
KL_TARGET_LIST=$fixture/targets
KL_TARGETS=$fixture/target-uids
KL_HAL=$fixture/hal
KL_IDS=$fixture/ids
kl_migrate_home() { :; }
kl_write_hal_info() { echo identity >>"$fixture/refresh"; }
kl_resolve_target_uids() {
  [ "$1" = "$KL_TARGETS" ] || return 1
  echo targets >>"$fixture/refresh"
}
STUB
cat >"$fixture/bin/keylens-core" <<'STUB'
#!/bin/sh
[ "$KEYLENS_MODDIR" = "$fixture" ] || exit 2
printf '%s\n' "$@" >"$fixture/argv"
case "$1" in
  v4-backups) printf 'old backup\t1\t3\n' ;;
  v4-backup-create) printf 'created=1\nname=saved\nfiles=3\n' ;;
  v4-backup-delete) printf 'deleted=1\nname=%s\n' "$2" ;;
  v4-backup-restore)
    case "$2" in
      broken) echo 'restore failed' >&2; exit 3 ;;
      'old backup') refresh=write ;;
      partial) refresh=keep ;;
      pre-restore) refresh=clear ;;
      *) exit 2 ;;
    esac
    printf 'restored=1\nname=%s\npre_restore=snapshot\nrefresh_identity=%s\n' "$2" "$refresh"
    ;;
  *) exit 2 ;;
esac
STUB
chmod +x "$fixture/bin/keylens-core"

webui() { sh "$fixture/webui.sh" "$@"; }

[ "$(webui backups)" = "$(printf 'old backup\t1\t3')" ]
[ "$(cat "$fixture/argv")" = v4-backups ]
webui backup-create >"$fixture/stdout"
grep -qx 'files=3' "$fixture/stdout"
[ "$(cat "$fixture/argv")" = v4-backup-create ]
webui backup-delete 'old backup' >"$fixture/stdout"
[ "$(cat "$fixture/argv")" = "$(printf 'v4-backup-delete\nold backup')" ]
grep -qx 'name=old backup' "$fixture/stdout"
[ ! -e "$fixture/refresh" ]
echo 'ok   backup commands preserve the core response and argument boundaries'

: >"$fixture/targets"
rc=0
webui backup-restore broken >"$fixture/stdout" 2>"$fixture/stderr" || rc=$?
[ "$rc" -eq 3 ]
[ ! -s "$fixture/stdout" ]
grep -qx 'restore failed' "$fixture/stderr"
[ ! -e "$fixture/refresh" ]
webui backup-restore 'old backup' >"$fixture/stdout"
[ "$(cat "$fixture/argv")" = "$(printf 'v4-backup-restore\nold backup')" ]
grep -qx 'pre_restore=snapshot' "$fixture/stdout"
[ "$(cat "$fixture/refresh")" = "$(printf 'identity\ntargets')" ]
webui backup-restore partial >"$fixture/stdout"
[ "$(cat "$fixture/refresh")" = "$(printf 'identity\ntargets\ntargets')" ]
rm "$fixture/refresh" "$fixture/targets"
touch "$fixture/hal" "$fixture/ids" "$fixture/target-uids"
webui backup-restore pre-restore >"$fixture/stdout"
grep -qx 'restored=1' "$fixture/stdout"
for path in hal ids target-uids refresh; do
  [ ! -e "$fixture/$path" ]
done
echo 'ok   restore refreshes Android state only after success and clears absent snapshot fields'
