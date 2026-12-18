#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
export SITE_ADDRESS=pos.invalid ACME_EMAIL=test@pos.invalid POSTGRES_PASSWORD=fixture APP_DB_PASSWORD=fixture2
unset JWT_SECRET
if ./compose-injected.sh config -q >/dev/null 2>&1; then exit 1; fi
for key in JWT_SECRET PLATFORM_2FA_KEY POS_SECRET_KEY PERSONNEL_DATA_KEY POS_SESSION_SECRET; do
  export "$key=fixture-only-not-a-real-secret-over-thirty-two-$key"
done
./compose-injected.sh config -q
