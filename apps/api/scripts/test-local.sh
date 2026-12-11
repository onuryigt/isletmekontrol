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

rm -rf "$DATA_DIR" "$SOCK_DIR"
mkdir -p "$DATA_DIR" "$SOCK_DIR"
"$PG_BIN/initdb" -D "$DATA_DIR" -U postgres --auth=trust >/dev/null
"$PG_BIN/pg_ctl" -D "$DATA_DIR" -o "-p $PORT -k $SOCK_DIR -c listen_addresses=localhost" -l "$PWD/.pgtest/pg.log" -w start >/dev/null
trap '"$PG_BIN/pg_ctl" -D "$DATA_DIR" -m fast stop >/dev/null' EXIT

TEST_ADMIN_URL="postgresql://postgres@localhost:$PORT/postgres" npx jest --runInBand "$@"
