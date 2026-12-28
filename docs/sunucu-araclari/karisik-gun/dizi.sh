S=$S; for t in 6 7 21 22 23 24 31 32; do bash $S/fuzz/kos.sh $t 80 > $S/fuzz/k$t.log 2>&1; echo "== $t"; head -1 $S/fuzz/k$t.log; python3 $S/fuzz/bak.py $t 2>&1 | grep -E '^red|!!|Error|bozuk'; done
