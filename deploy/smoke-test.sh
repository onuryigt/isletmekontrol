#!/usr/bin/env bash
# Üretim kurulumunun uçtan uca denemesi (CI'da ve elle). Gerçek alan adı
# istemez: SITE_ADDRESS=localhost ile Caddy kendi yerel sertifikasını kullanır.
#
#   deploy/smoke-test.sh            # imajları derler ve dener
#   SMOKE_NO_BUILD=1 deploy/...     # var olan imajlarla
#
# Sırasıyla dener:
#   1. tek komutla kurulum (veritabanı, migration, API, web, yedek)
#   2. HTTP -> HTTPS yönlendirmesi, web kabuğu, güvenlik başlıkları, /api sağlık
#   3. kayıt ve giriş (gerçek veritabanı, kısıtlı uygulama rolü)
#   4. yedek alma ve geçici veritabanında geri yükleme denemesi (satır sayıları birebir)
#   5. felaket provası: veritabanı silinir, yedekten geri yüklenir, aynı kişi giriş yapar
# Bitince her şeyi (birimler dahil) siler. Web, makinenin 80/443'ü yerine
# SMOKE_HTTP_PORT / SMOKE_HTTPS_PORT'a (varsayılan 18080 / 18443) bağlanır;
# istekler yine https://localhost/... adresine gider (curl --connect-to).
set -euo pipefail
cd "$(dirname "$0")"

PROJECT="isletme-deneme"
HTTP_PORT="${SMOKE_HTTP_PORT:-18080}"
HTTPS_PORT="${SMOKE_HTTPS_PORT:-18443}"
WORK="$(mktemp -d)"
mkdir -p "$WORK/backups" "$WORK/keys"
pw() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

cat > "$WORK/test.env" <<ENV
SITE_ADDRESS=localhost
ACME_EMAIL=deneme@example.com
POSTGRES_PASSWORD=$(pw)
APP_DB_PASSWORD=$(pw)
BACKUP_HOST_DIR=$WORK/backups
BACKUP_KEYS_DIR=$WORK/keys
BACKUP_ON_START=false
API_ENV_FILE=$WORK/api.env
IMAGE_TAG=${IMAGE_TAG:-latest}
HTTP_PORT=$HTTP_PORT
HTTPS_PORT=$HTTPS_PORT
ENV
cp api.env.example "$WORK/api.env"
sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(pw)/" "$WORK/api.env"

dc() { docker compose -p "$PROJECT" --env-file "$WORK/test.env" -f docker-compose.yml "$@"; }
cleanup() {
  local code=$?
  if [[ $code -ne 0 ]]; then
    echo "---- servis günlükleri ----"
    dc ps -a || true
    dc logs --no-color --tail 80 || true
  fi
  # Yedek dosyaları root'a ait: önce kapsayıcının içinden silinir.
  dc exec -T backup sh -c 'rm -rf /backups/* /backups/.son-basarili-yedek' >/dev/null 2>&1 || true
  dc down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$WORK" 2>/dev/null || true
  exit $code
}
trap cleanup EXIT

ok() { echo "  ✓ $*"; }
fail() { echo "  ✗ $*" >&2; exit 1; }
C=(curl -sS -k --max-time 10 --connect-to "localhost:443:127.0.0.1:$HTTPS_PORT")

wait_ready() {
  for _ in $(seq 1 90); do
    if "${C[@]}" -o /dev/null -w '%{http_code}' https://localhost/api/health/ready 2>/dev/null | grep -q 200; then return 0; fi
    sleep 2
  done
  fail "API 180 saniyede hazır olmadı"
}

echo "1) Kurulum"
if [[ -z "${SMOKE_NO_BUILD:-}" ]]; then dc build; fi
dc up -d
wait_ready
[[ "$(docker inspect -f '{{.State.ExitCode}}' "$(dc ps -aq migrate)")" == "0" ]] || fail "migrate servisi hata verdi"
ok "servisler ayakta, migration tamam"

echo "2) Web ve HTTPS"
code="$(curl -sS --connect-to "localhost:80:127.0.0.1:$HTTP_PORT" -o /dev/null -w '%{http_code} %{redirect_url}' http://localhost/panel)"
[[ "$code" == 308\ https://localhost/panel ]] || fail "HTTP yönlendirmesi beklenmedik: $code"
ok "HTTP -> HTTPS yönlendirmesi"
"${C[@]}" https://localhost/ | grep -q '<div id="root">' || fail "web kabuğu gelmedi"
"${C[@]}" https://localhost/panel/ayarlar | grep -q '<div id="root">' || fail "uygulama yolu index.html'e düşmedi"
"${C[@]}" https://localhost/fiyatlar | grep -q '<div id="root">' || fail "fiyat sayfası index.html'e düşmedi"
ok "web kabuğu ve uygulama yolları"
robots="$("${C[@]}" https://localhost/robots.txt)"
grep -q '^Disallow: /panel' <<<"$robots" || fail "robots.txt paneli kapatmıyor"
grep -q '^Sitemap: https://localhost/sitemap.xml' <<<"$robots" || fail "robots.txt site haritasını göstermiyor"
sitemap="$("${C[@]}" https://localhost/sitemap.xml)"
grep -q '<loc>https://localhost/fiyatlar</loc>' <<<"$sitemap" || fail "site haritasında fiyat sayfası yok"
plans="$("${C[@]}" https://localhost/api/billing/plans)"
grep -q '"monthlyPerBranchKurus"' <<<"$plans" || fail "fiyat sayfasının kullandığı /api/billing/plans yanıt vermedi"
ok "robots.txt, site haritası ve herkese açık fiyat ucu"
headers="$("${C[@]}" -D - -o /dev/null https://localhost/)"
for h in strict-transport-security x-content-type-options x-frame-options; do
  grep -qi "^$h:" <<<"$headers" || fail "güvenlik başlığı yok: $h"
done
grep -qi '^permissions-policy: camera=(), microphone=(), geolocation=(self)' <<<"$headers" || fail "ana sayfa kamera kısıtı eksik"
for route in panel/ayarlar m/qr satis uye; do
  scan_headers="$("${C[@]}" -D - -o /dev/null "https://localhost/$route")"
  grep -qi '^permissions-policy: camera=(self), microphone=(), geolocation=(self)' <<<"$scan_headers" || fail "$route kamera kuralı eksik"
done
ok "güvenlik başlıkları"
[[ "$("${C[@]}" https://localhost/api/health)" == '{"status":"ok"}' ]] || fail "/api/health"
ok "API sağlık ucu /api altında"
"${C[@]}" -D "$WORK/h.txt" -o /dev/null https://localhost/api/health
grep -qiE '^x-request-id: [0-9a-f-]{36}' "$WORK/h.txt" || fail "istek no (X-Request-Id) yanıtta yok"
ok "istek no API yanıtında"
cfg="$("${C[@]}" https://localhost/runtime-config.js)"
grep -q 'window.__APP_ERROR_DSN__="";' <<<"$cfg" || fail "runtime-config.js beklenmedik: $cfg"
grep -q 'window.__APP_RELEASE__=' <<<"$cfg" || fail "runtime-config.js sürüm yok"
ok "web çalışma ayarları (hata takibi kapalı)"
# Günlük dosyaya alınır: uzun günlükte `grep -q` erken çıkınca boru kapanır ve pipefail adımı düşürür.
dc logs --no-color api > "$WORK/api.log" 2>&1 || true
grep -q '"context":"Bootstrap"' "$WORK/api.log" || fail "API günlüğü JSON değil"
ok "API günlüğü JSON"

echo "3) Kayıt ve giriş"
EMAIL="deneme.$(date +%s)@example.com"
PASS="Deneme-parola-12345"
body="$(printf '{"fullName":"Deneme Sahip","email":"%s","phone":"0532%07d","password":"%s","businessName":"Deneme Kafe","acceptTerms":true,"acceptPrivacyNotice":true}' "$EMAIL" "$RANDOM" "$PASS")"
code="$("${C[@]}" -o "$WORK/signup.json" -w '%{http_code}' -H 'Content-Type: application/json' -d "$body" https://localhost/api/auth/signup)"
[[ "$code" == "201" ]] || fail "kayıt $code: $(cat "$WORK/signup.json")"
ok "kayıt"
login() {
  "${C[@]}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" https://localhost/api/auth/login
}
[[ "$(login)" == "200" ]] || fail "giriş"
ok "giriş"

echo "4) Yedek ve geri yükleme denemesi"
dc exec -T backup yedek simdi
dc exec -T backup yedek saglik || fail "yedek sağlık kontrolü"
FILE="$(dc exec -T backup sh -c 'ls -1t /backups/isletme_*.dump | head -1' | tr -d '\r')"
[[ -f "$WORK/backups/$(basename "$FILE").sha256" ]] || fail "özet dosyası yok"
ok "yedek alındı: $(basename "$FILE")"
dc exec -T -e RESTORE_COMPARE_URL="$(dc exec -T backup printenv BACKUP_DATABASE_URL | tr -d '\r')" \
  -e RESTORE_COMPARE_STRICT=true backup yedek dene
ok "geri yükleme denemesi (satır sayıları birebir)"

# Şifreleme ve sunucu dışı kopya: yedek imajında gpg ve rsync var (CI'da çalışır).
if command -v gpg >/dev/null && dc exec -T backup sh -c 'command -v gpg && command -v rsync' >/dev/null 2>&1; then
  echo "4b) Şifreli yedek ve sunucu dışı kopya"
  export GNUPGHOME="$WORK/gnupg"; mkdir -m 700 "$GNUPGHOME"
  gpg --batch --quiet --passphrase '' --quick-gen-key yedek@example.com default default never
  gpg --batch --armor --export yedek@example.com > "$WORK/keys/yedek.asc"
  dc exec -T backup mkdir -p /backups/disari
  dc exec -T -e BACKUP_GPG_PUBLIC_KEY_FILE=/keys/yedek.asc -e BACKUP_GPG_RECIPIENT=yedek@example.com \
    -e BACKUP_RSYNC_TARGET=/backups/disari backup yedek simdi
  ENC="$(ls -1t "$WORK"/backups/isletme_*.dump.gpg | head -1)"
  [[ -n "$ENC" ]] || fail "şifreli yedek yok"
  [[ -f "$WORK/backups/disari/$(basename "$ENC")" && -f "$WORK/backups/disari/$(basename "$ENC").sha256" ]] || fail "sunucu dışı kopya yok"
  ok "yedek şifrelendi ve hedefe kopyalandı"
  # Yedek dosyaları kapsayıcıda root'a ait (umask 077): denetim kapsayıcının içinde.
  dc exec -T backup sh -c "cd /backups/disari && sha256sum -c $(basename "$ENC").sha256 >/dev/null" || fail "kopyanın özeti tutmuyor"
  # Özel anahtar normalde sunucuda durmaz; burada yalnızca çözmeyi denemek için geçici bir yere alınır.
  gpg --batch --armor --export-secret-keys yedek@example.com > "$WORK/keys/gizli.asc"
  dc exec -T backup sh -c "export GNUPGHOME=\$(mktemp -d) && gpg --batch --quiet --import /keys/gizli.asc && restore-test.sh /backups/$(basename "$ENC")" >/dev/null \
    || fail "şifreli yedek çözülüp açılamadı"
  ok "özel anahtarla çözülen yedek geri yüklendi"
fi

echo "5) Felaket provası: veritabanı silinip yedekten dönülür"
dc stop web api
dc exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "DROP DATABASE $POSTGRES_DB WITH (FORCE)" -c "CREATE DATABASE $POSTGRES_DB"'
ok "veritabanı silindi ve boş olarak yeniden açıldı"
if dc exec -T backup yedek geri-yukle "$FILE" >/dev/null 2>&1; then :; else fail "geri yükleme"; fi
ok "yedek geri yüklendi"
if dc exec -T backup yedek geri-yukle "$FILE" >/dev/null 2>&1; then fail "dolu veritabanına ikinci kez yüklemeyi reddetmeliydi"; fi
ok "dolu veritabanının üzerine yazmayı reddediyor"
dc up -d
wait_ready
[[ "$(login)" == "200" ]] || fail "geri yüklemeden sonra giriş"
ok "aynı kişi geri yüklenen veriyle giriş yaptı"

echo "DENEME BAŞARILI"
