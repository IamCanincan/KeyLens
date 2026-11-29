#!/bin/sh
# Compare the SPKI of two DER certificates: re-signing must keep the key.
set -eu
for f in "$@"; do
	printf '%s ' "$f"
	openssl x509 -inform DER -in "$f" -pubkey -noout | openssl sha256 | sed 's/^.*= //'
done
