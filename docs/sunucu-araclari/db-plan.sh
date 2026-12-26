# db-plan.sh <port> <autovacuum on|off> <log>
S=/calisma
D=$(mktemp -d /var/tmp/pgPLXXX); chown postgres $D; B=$(ls -d /usr/lib/postgresql/*/bin|tail -1)
su postgres -c "$B/initdb -D $D/d --locale=C.utf8 -E UTF8 -A trust >/dev/null"
cat >> $D/d/postgresql.conf <<C
shared_preload_libraries='auto_explain'
auto_explain.log_min_duration=1500
auto_explain.log_analyze=off
auto_explain.log_nested_statements=on
log_min_messages=log
autovacuum=$2
autovacuum_naptime=${4:-60}
log_parameter_max_length=0
auto_explain.log_parameter_max_length=0
C
su postgres -c "$B/pg_ctl -D $D/d -o '-p $1 -c fsync=off -k $D' -w start -l $D/log >/dev/null"
cd $S/s-hiz/apps/api; TZ=UTC TEST_ADMIN_URL=postgresql://postgres@localhost:$1/postgres nice npx jest --selectProjects db --runInBand --runTestsByPath test/zz-olcum.e2e-spec.ts > $3 2>&1
cp $D/log $3.pg; su postgres -c "$B/pg_ctl -D $D/d -m immediate stop >/dev/null"; rm -rf $D
