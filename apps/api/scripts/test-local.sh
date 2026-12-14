#!/usr/bin/env bash
# Yerelde, geçici bir PostgreSQL kümesiyle bütün testleri çalıştırır.
# PostgreSQL 16 sunucu dosyaları (initdb, pg_ctl) kurulu olmalı.
# Docker kullanıyorsanız bunun yerine: docker compose up -d db ve
# TEST_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
set -euo pipefail
if [ "$(id -u)" = "0" ]; then echo "initdb root olarak çalışmaz; normal kullanıcıyla çalıştırın." >&2; exit 1; fi
cd "$(dirname "$0")/.."

PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
DATA_DIR="$PWD/.pgtest/data"
SOCK_DIR="$PWD/.pgtest/sock"
PORT="${PG_PORT:-54329}"
# Saat dilimi: CI ve üretim veritabanı UTC'dir. TZ verilmemişse (macOS'ta
# genelde verilmez ve sistem dilimi kullanılır) Node ve geçici küme UTC'de
# çalışır. Başka dilimi denemek için açıkça verin: TZ=Europe/Istanbul.
# Kümenin dilimi ayrıca PG_TZ ile değiştirilebilir (varsayılan: TZ).
export TZ="${TZ:-UTC}"
PG_TZ="${PG_TZ:-$TZ}"

rm -rf "$DATA_DIR" "$SOCK_DIR"
mkdir -p "$DATA_DIR" "$SOCK_DIR"
"$PG_BIN/initdb" -D "$DATA_DIR" -U postgres --auth=trust >/dev/null
"$PG_BIN/pg_ctl" -D "$DATA_DIR" -o "-p $PORT -k $SOCK_DIR -c listen_addresses=localhost -c timezone=$PG_TZ" -l "$PWD/.pgtest/pg.log" -w start >/dev/null
trap '"$PG_BIN/pg_ctl" -D "$DATA_DIR" -m fast stop >/dev/null' EXIT

TEST_ADMIN_URL="postgresql://postgres@localhost:$PORT/postgres" npx jest --runInBand "$@"
