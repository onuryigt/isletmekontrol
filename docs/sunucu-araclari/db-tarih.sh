#!/bin/bash
# Sınır: sahte saatte statement_timeout ve lock_timeout güvenilir değil (baglanti-payi, report-file-ready, pos-kasa-gun-gecis kırılır).
# Kullanım: db-tarih.sh <'YYYY-MM-DD HH:MM' UTC> <port> <worktree> <test/…>  Saat sahte: hem Postgres hem testler o anda başlar ve akar.
FARK=$(( $(date -u -d "$1" +%s) - $(date -u +%s) )); P=$2; W=$3; shift 3
FT="env LD_PRELOAD=/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1 FAKETIME=$(printf '%+d' $FARK)s FAKETIME_DONT_FAKE_MONOTONIC=1 NO_FAKE_STAT=1"
D=$(mktemp -d /var/tmp/pgTRXXX); chown postgres $D; B=$(ls -d /usr/lib/postgresql/*/bin|tail -1)
su postgres -c "$B/initdb -D $D/d --locale=C.utf8 -E UTF8 -A trust >/dev/null && $FT $B/pg_ctl -D $D/d -o '-p $P -c fsync=off -c max_wal_size=96MB -c min_wal_size=32MB -c synchronous_commit=off -k $D' -w start -l $D/log >/dev/null || tail -5 $D/log"
sed "s/FARK/$FARK/g" $(dirname $0)/saat-kaydir.sql > $D/k.sql; chown postgres $D/k.sql; su postgres -c "$B/psql -q -h 127.0.0.1 -p $P -d template1 -v ON_ERROR_STOP=1 -f $D/k.sql"
echo "saat: $($FT date -u) / $(su postgres -c "$B/psql -h 127.0.0.1 -p $P -Atc 'select now()'")"
cd $W/apps/api; TZ=UTC TEST_ADMIN_URL=postgresql://postgres@localhost:$P/postgres nice $FT npx jest --selectProjects db --runInBand --runTestsByPath "$@" 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -vE "^ *at "
su postgres -c "$B/pg_ctl -D $D/d -m immediate stop >/dev/null"; find $D -delete
