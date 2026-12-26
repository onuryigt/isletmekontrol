# kullanım: tuket.sh <klasör> <temel>  -> değişen dosyalar ve onları doğrudan kullananlarda tür denetimi
cd $1 || exit 1
python3 - "$2" > /var/tmp/tuket.$$ <<'P'
import subprocess,re,os,sys
g=lambda *a:subprocess.check_output(['git',*a],text=True).split()
ok=lambda f:f.startswith('apps/api/') and f.endswith('.ts') and '/locales/' not in f and os.path.exists(f)
d={f[9:] for f in g('diff','--name-only',sys.argv[1]) if ok(f)};out=set(d)
for f in g('ls-files','apps/api/src','apps/api/test'):
    if not ok(f): continue
    for m in re.findall(r"from '(\.[^']+)'",open(f).read()):
        if os.path.normpath(os.path.join(os.path.dirname(f[9:]),m))+'.ts' in d: out.add(f[9:]);break
print('\n'.join(sorted(out)))
P
echo "$(wc -l < /var/tmp/tuket.$$) dosya"; cd apps/api; NODE_PATH=$1/node_modules nice node /calisma/tur.js $(cat /var/tmp/tuket.$$) 2>&1 | tail -20; rm -f /var/tmp/tuket.$$
# Kurulum dosyası (BAGIMLI) değişirse otomatik yayın Onur'un komutunu bekler; uyar.
B=$(git -C "$1" diff --name-only "$2" -- .dockerignore deploy/docker-compose.yml deploy/Caddyfile deploy/api.Dockerfile deploy/web.Dockerfile deploy/roofpos/deneme); [ -z "$B" ] || echo "DİKKAT, otomatik yayını durduran dosya değişti: $B"
python3 /calisma/y/ciftanahtar.py "$1" | tail -8
