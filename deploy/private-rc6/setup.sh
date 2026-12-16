#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
docker compose build kasa
read -rp 'RC6 kullanıcı adı: ' username
read -rsp 'Yeni RC6 şifresi (en az 14 karakter): ' pass
echo
read -rsp 'Şifre tekrar: ' repeat
echo
printf '%s\n' "$username" "$pass" "$repeat" | docker compose run --rm -T --no-deps kasa node deploy/private-rc6/owner.mjs
unset pass repeat
docker compose up -d --wait --wait-timeout 240
