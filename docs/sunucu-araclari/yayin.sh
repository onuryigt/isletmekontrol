# yayin.sh <40 haneli sha>: yeşilse yayın dalını ilerletir, kurulmasını bekler
S=/calisma
bash $S/y/yesil.sh $1 | tee -a /dev/stderr | grep -q YESIL || exit 1
cd $S/kanal; git push -q origin $1:refs/heads/release/roofpos && echo ILERLEDI && bash $S/y/izle.sh ${1:0:12}
