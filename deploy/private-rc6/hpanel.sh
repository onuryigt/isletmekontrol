#!/usr/bin/env bash
# Yalnız mevcut Hostinger test sanal sunucusu. Eski Docker projesi çalışır kalır.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
name=test.theroofoffice.com
site=/etc/nginx/sites-available/$name
fail() { echo "Durdu. $*" >&2; exit 1; }
[[ $EUID == 0 && $(uname -m) == x86_64 && -t 0 ]] || fail "VPS kök terminali ve x86_64 gerekli."
[[ -f "$site" && ! -L "$site" && "$site" -ef "/etc/nginx/sites-enabled/$name" ]] || fail "Test sitesinin Nginx dosyası beklenenden farklı."
exec 9>/run/lock/ik-rc6.lock
flock -n 9 || fail "Başka bir kurulum açık."
nginx -t
docker compose config -q
tmp=$(mktemp -d /root/ik-rc6.XXXXXXXX)
echo "Nginx yedeği $tmp/original"
cp -p "$site" "$tmp/original"
python3 nginx.py "$tmp/original" > "$tmp/next"
if [[ -n "$(docker compose ps -aq kasa)" ]]; then
  fail "RC6 konteyneri zaten mevcut. Hesap ve veri değişmedi."
fi
if ss -H -lnt 'sport = :8106' | grep -q .; then fail "8106 kullanımda."; fi
echo "Örnek kasa hazırlanıyor. Mevcut test sunucusu çalışıyor."
bash setup.sh
docker compose exec -T -e RC6_LOCAL_CHECK=1 kasa node --test deploy/private-rc6/server.test.mjs
curl -fsS --max-time 8 -H "Host: $name" -H 'X-Forwarded-Proto: https' http://127.0.0.1:8106/giris | grep -q 'Kasaya giriş yap'
cmp -s "$site" "$tmp/original" || fail "Kurulum sırasında yapılandırma değişti."
rollback() {
  echo 'Doğrulama tamamlanamadı. Önceki yönlendirme geri yükleniyor.'
  cp -p "$tmp/original" "$site"
  nginx -t && systemctl reload nginx
}
trap rollback EXIT
trap 'exit 1' INT TERM HUP
cat "$tmp/next" > "$site"
nginx -t
systemctl reload nginx
sleep 2
check=(curl --noproxy '*' --max-time 10 --resolve "$name:443:127.0.0.1" -sS)
"${check[@]}" -f "https://$name/giris" | grep -q 'Kasaya giriş yap'
[[ $("${check[@]}" -o /dev/null -w '%{http_code}' "https://$name/") == 303 ]]
for route in /satis /satis/paket /m/kurye /api/pos/terminal /api/pos/stream /assets/main.js; do
  [[ $("${check[@]}" -o /dev/null -w '%{http_code}' "https://$name$route") == 401 ]] || fail "Erişim kontrolü $route"
done
trap - EXIT INT TERM HUP
echo "RC6 hazır. https://$name/"
