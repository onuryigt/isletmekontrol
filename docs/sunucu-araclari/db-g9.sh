D=$(mktemp -d /var/tmp/pgPG9XXX); chown postgres $D; B=$(ls -d /usr/lib/postgresql/*/bin|tail -1)
su postgres -c "$B/initdb -D $D/d --locale=C.utf8 -E UTF8 -A trust >/dev/null && $B/pg_ctl -D $D/d -o '-p 54800 -c fsync=off -k $D' -w start -l $D/log >/dev/null || tail -5 $D/log"
cd $1/apps/api; shift
for i in $(seq ${N:-1}); do TZ=UTC TEST_ADMIN_URL=postgresql://postgres@localhost:54800/postgres nice npx jest --selectProjects db --runInBand --runTestsByPath "$@" 2>&1 | grep -vE "^ *at " | cat; done
su postgres -c "$B/pg_ctl -D $D/d -m immediate stop >/dev/null"; rm -rf $D
