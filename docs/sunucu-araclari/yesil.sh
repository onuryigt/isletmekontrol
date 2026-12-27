# yesil.sh <40 haneli sha>: testler bitene kadar bekler
R=repos/onuryigt/isletmekontrol
for i in $(seq 160); do
 o=$(gh api "$R/commits/$1/check-runs?per_page=100" -q '.check_runs[]|(.conclusion // .status)+" "+.name+" "+(.id|tostring)' 2>/dev/null)
 if echo "$o" | grep -qE '^(failure|cancelled|timed_out)'; then echo KIRMIZI; echo "$o"|grep -E '^(failure|cancelled|timed_out)'; exit 1; fi
 [ $(echo "$o"|grep -c '^success') -ge 19 ] && ! echo "$o"|grep -qE '^(in_progress|queued|pending)' && { echo "YESIL $1"; exit 0; }
 sleep 40
done; echo SURE DOLDU
