#!/system/bin/sh
# Early boot: make the runtime boot properties agree with the attestation record
# the software TA will emit.  The property table lives in common.sh so the boot
# script, service.sh and the WebUI's props-apply all write the same values.

MODDIR=${0%/*}
. "$MODDIR/common.sh" 2>/dev/null || exit 0
kl_migrate_home

ensure_seed || exit 0
if kl_props_disabled; then
  exit 0
fi
kl_apply_props
