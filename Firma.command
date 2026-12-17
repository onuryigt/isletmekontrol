#!/bin/bash
# Explicit opt-in only. Never inherit credentials, database URLs or preview configuration.
set -eu
umask 077
cd "$(dirname "$0")"
if [ "$(uname -s)" != Darwin ]; then echo 'Bu dosya macOS içindir.'; exit 1; fi
exec /usr/bin/env -i HOME="$HOME" USER="${USER:-}" TMPDIR="${TMPDIR:-/tmp}" PATH=/usr/bin:/bin:/usr/sbin:/sbin LANG=en_US.UTF-8 /bin/bash ./Kasa.command --firma
