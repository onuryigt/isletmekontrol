#!/usr/bin/env bash
# Fresh installations only. The process supervisor supplies secrets, never CLI arguments.
set -eu
cd "$(dirname "$0")"
export API_ENV_FILE=/dev/null
for key in JWT_SECRET PLATFORM_2FA_KEY POS_SECRET_KEY PERSONNEL_DATA_KEY POS_SESSION_SECRET; do
  value=${!key:-}
  if (( ${#value} < 32 )); then
    echo "$key en az 32 karakter olmalı" >&2
    exit 1
  fi
done
exec docker compose --env-file /dev/null -f docker-compose.yml -f docker-compose.injected.yml "$@"
