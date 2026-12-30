# birleşik kopyayı kurar: e365 + web-551
S=/tmp/claude-0/s/973493848732/scratchpad; cd $S/e365; for f in apps/web/scripts/sync-*.mjs; do node $f >/dev/null; done
cd apps/api && npx prisma generate >/dev/null 2>&1; python3 $S/goc.py npx prisma migrate deploy 2>&1 | tail -1; python3 $S/goc.py node scripts/apply-app-role.js | tail -1
cd ../web; VITE_BRAND='Roof POS' NODE_OPTIONS=--max-old-space-size=4500 npx vite build --outDir $S/web-551 --emptyOutDir 2>&1 | tail -1
kill $(cat $S/api5.pid); sleep 2; cd ../api; python3 $S/api5-ac.py; for i in $(seq 60); do curl -sf http://127.0.0.1:3905/health/ready && break; sleep 2; done; bash $S/durum-kur.sh 4922 3905 $(cat $S/web-501.pid) $(cat $S/api5.pid)
