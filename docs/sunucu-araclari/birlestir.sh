# kullanım: birlestir.sh N  — test, sürüm ve içerik denetimiyle birleştirir
R=repos/onuryigt/isletmekontrol; n=$1; cd /home/user/isletmekontrol
git fetch -q origin +test/pos:refs/remotes/origin/test/pos +pull/$n/head:refs/pr/$n
h=$(git rev-parse refs/pr/$n); live=$(gh api $R/pulls/$n --jq .head.sha)
c=$(gh api "$R/commits/$h/check-runs?per_page=100" --jq '"\([.check_runs[]|select(.conclusion=="success")]|length) \([.check_runs[]|select(.conclusion!="success" and .conclusion!="skipped")]|length)"'); set -- $c
echo "$n ${h:0:8} ok=$1 bad=$2"; [ "$h" = "$live" ] && [ "$2" = 0 ] && [ "$1" -ge 15 ] || { echo DUR; exit 1; }
t=$(git merge-tree --write-tree origin/test/pos $h) || { echo CAKISMA; exit 1; }
title=$(gh api $R/pulls/$n --jq .title); gh api -X POST $R/pulls/$n/ccr/ready_for_review >/dev/null; sleep 2
gh api -X PUT $R/pulls/$n/merge -f merge_method=merge -f sha=$h -f commit_title="$title (#$n)" --jq '"\(.merged) \(.sha[0:8])"'; sleep 5
git fetch -q origin +test/pos:refs/remotes/origin/test/pos; [ "$(git rev-parse origin/test/pos^{tree})" = "$t" ] && echo "agac ayni" || echo FARKLI
