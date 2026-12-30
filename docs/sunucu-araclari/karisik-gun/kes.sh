S=/tmp/claude-0/s/973493848732/scratchpad; export TOHUM=$1 ADET=${2:-8}
cp $S/fuzz/zz-kesinti.e2e-spec.ts $S/a-yetki/apps/api/test/; timeout 560 bash $S/y/db-g9.sh $S/a-yetki test/zz-kesinti.e2e-spec.ts > /tmp/zk$1.log 2>&1 </dev/null; sed 's/\x1b\[[0-9;]*m//g' /tmp/zk$1.log | grep -E "^ZZ|✕|rror:|error TS" | cut -c1-1500 | head -${3:-30}; rm $S/a-yetki/apps/api/test/zz-kesinti.e2e-spec.ts
