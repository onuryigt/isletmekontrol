S=/calisma; E=$(git -C $S/y-bul log -20 --author=Onur --format=%ae|head -1); export GIT_AUTHOR_NAME="Onur Yiğit" GIT_COMMITTER_NAME="Onur Yiğit" GIT_AUTHOR_EMAIL=$E GIT_COMMITTER_EMAIL=$E; cd $S/s-g14
for b in "$@"; do git merge -q -m "${b#*|}" ${b%%|*} > /tmp/m.log 2>&1; C=$(git diff --name-only --diff-filter=U); echo "== $b: $C"; if [ -n "$C" ]; then L=$(echo "$C" | grep /locales/); [ -n "$L" ] && python3 $S/y/birles.py $L && python3 $S/y/tekil.py $L && git add $L; if echo "$C" | grep -q sureler.json; then python3 - <<'E'
import re,json
p='apps/api/test/sureler.json'; s=re.sub(r"<<<<<<<[^\n]*\n|=======\n|>>>>>>>[^\n]*\n","",open(p).read()); s=re.sub(r'(\d)\n( ")',r'\1,\n\2',s); s=re.sub(r',\n}','\n}',s); d=json.loads(s); open(p,'w').write(json.dumps(d,indent=1,ensure_ascii=False)+'\n')
E
git add apps/api/test/sureler.json; fi; D=$(git diff --name-only --diff-filter=U); [ -n "$D" ] && { git diff | head -500; exit; }; git commit -q --no-edit; fi; done; git log --oneline -7 | cat
