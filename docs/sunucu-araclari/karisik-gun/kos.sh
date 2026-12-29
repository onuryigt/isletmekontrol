S=/tmp/claude-0/s/973493848732/scratchpad; export CIKTI=$S/fuzz TOHUM=$1 ADET=${2:-40}
cp $S/fuzz/zz-gun.e2e-spec.ts $S/e365/apps/api/test/; timeout 580 bash $S/y/db-g9.sh $S/e365 test/zz-gun.e2e-spec.ts > /tmp/zg$1.log 2>&1; sed 's/\x1b\[[0-9;]*m//g' /tmp/zg$1.log | grep -E "✓|✕|rror:|Beklenen" | head -5; rm $S/e365/apps/api/test/zz-gun.e2e-spec.ts
