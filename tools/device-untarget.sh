#!/system/bin/sh
# Control experiment: rebuild /data/misc/keystore/.kl-target-uids without the
# Play Integrity participants (GMS 10101 / Vending 10099 / GSF 10148) so their
# key requests fall back to the real TEE. The hook reloads on IN_MOVED_TO.
# Restore with: /data/adb/modules/keylens/bin/keylens-core targets refresh
set -e
KS=/data/misc/keystore
OLD="$KS/.kl-target-uids"
TMP="/data/local/tmp/.kl-target-uids.new"
{ echo 0; grep -v -E '^(10099|10101|10148)$' "$OLD" | grep -E '^[0-9]+$' | sort -n | uniq; } > "$TMP"
chown keystore:keystore "$TMP"
chmod 600 "$TMP"
chcon u:object_r:keystore_data_file:s0 "$TMP"
mv "$TMP" "$OLD"
echo "control: uids now $(wc -l < "$OLD") entries, gms/vending removed"
