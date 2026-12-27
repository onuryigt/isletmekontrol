#!/usr/bin/env bash
# Veritabanı denemelerini verilen anda çalıştırır: gün, hafta, ay ve yıl
# dönümlerinde kırılan denemeyi o gece gelmeden bulur. İstanbul UTC+3'tür;
# UTC 21.00–24.00 arasında orada ertesi gündür.
#
#   bash scripts/saat-taramasi.sh "2027-01-31 21:05:00" --shard=1/8
#   bash scripts/saat-taramasi.sh "2027-01-31 21:05:00" --runTestsByPath test/bonus.e2e-spec.ts
#
# An UTC'dir; ondan sonrası jest'e gider. PostgreSQL 16 sunucu dosyaları ve
# "faketime" paketi kurulu olmalı. root olarak çalışmaz (initdb izin vermez).
set -euo pipefail
if [ "$(id -u)" = "0" ]; then echo "initdb root olarak çalışmaz; normal kullanıcıyla çalıştırın." >&2; exit 1; fi
AN="${1:?Kullanım: saat-taramasi.sh \"2027-01-31 21:05:00\" [jest seçenekleri]}"; shift
cd "$(dirname "$0")/.."

PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
FAKETIME_LIB="${FAKETIME_LIB:-$(ls /usr/lib/*/faketime/libfaketime.so.1 2>/dev/null | head -1)}"
[ -n "$FAKETIME_LIB" ] || { echo "faketime bulunamadı: apt-get install faketime" >&2; exit 1; }
PORT="${PG_PORT:-54330}"
WORK="$(mktemp -d /tmp/saat-XXXXXX)"
export TZ=UTC

# Sabit fark: sunucu ile denemeler aynı anı görür, saat ikisinde de akar.
FARK="$(( $(date -ud "$AN" +%s) - $(date +%s) ))"
[ "$FARK" -lt 0 ] || FARK="+$FARK"
sahte() { env LD_PRELOAD="$FAKETIME_LIB" FAKETIME="$FARK" FAKETIME_DONT_FAKE_MONOTONIC=1 "$@"; }

"$PG_BIN/initdb" -D "$WORK/data" -U postgres --auth=trust >/dev/null
trap '"$PG_BIN/pg_ctl" -D "$WORK/data" -m fast stop >/dev/null; rm -rf "$WORK"' EXIT
sahte "$PG_BIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=localhost -c timezone=UTC" -l "$WORK/pg.log" -w start >/dev/null </dev/null

echo "Denemelerin saati: $(sahte date -u '+%Y-%m-%d %H:%M:%S UTC')"
sahte env NODE_OPTIONS="--require $PWD/scripts/saat-taramasi-motor.cjs" \
  TEST_ADMIN_URL="postgresql://postgres@localhost:$PORT/postgres" \
  npx jest --runInBand --selectProjects db "$@"
