#!/usr/bin/env bash
# Otomatik yayın betiğinin (deploy/deploy.sh) uçtan uca denemesi. CI'da
# smoke-test.sh'ten sonra çalışır; gerçek sunucu istemez. Web, makinenin
# 80/443'ü yerine SMOKE_HTTP_PORT / SMOKE_HTTPS_PORT'a (18080 / 18443) bağlanır.
#
# Geçici bir "kaynak" depo ve onun klonu olan bir "sunucu" kurar, sonra:
#   1. A sürümünü yayınlar (ilk kurulum), kayıt olunur
#   2. B sürümünü yayınlar: yayın öncesi yedek alınır, veriler korunur
#   3. açılmayan C sürümünü yayınlar: hata verir ve kendiliğinden B'ye döner
#   4. "geri-al" ile B'den A'ya döner
#   5. kayıt toplama açıkken B'yi yeniden yayınlar; API günlüğü Loki'de aranır
# Betik, GitHub Actions'taki gibi /tmp'ye kopyalanıp çalıştırılır.
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"

PROJECT="isletme-yayin-deneme"
WORK="$(mktemp -d)"
KAYNAK="$WORK/kaynak"
SUNUCU="$WORK/sunucu"
mkdir -p "$WORK/backups" "$WORK/keys" "$KAYNAK"
pw() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
G=(git -c user.name=Deneme -c user.email=deneme@example.com -c init.defaultBranch=main)

# Çalışma ağacındaki izlenen dosyalar (değişiklikler dahil) kaynağa kopyalanır.
git -C "$SRC" ls-files -z | (cd "$SRC" && tar --null -T - -cf -) | tar -xf - -C "$KAYNAK"
"${G[@]}" -C "$KAYNAK" init -q
"${G[@]}" -C "$KAYNAK" add -A
"${G[@]}" -C "$KAYNAK" commit -qm "A"
A="$(git -C "$KAYNAK" rev-parse HEAD)"
git clone -q "$KAYNAK" "$SUNUCU"

ENV_FILE="$SUNUCU/deploy/.env"
cat > "$ENV_FILE" <<ENV
SITE_ADDRESS=localhost
ACME_EMAIL=deneme@example.com
POSTGRES_PASSWORD=$(pw)
APP_DB_PASSWORD=$(pw)
BACKUP_HOST_DIR=$WORK/backups
BACKUP_KEYS_DIR=$WORK/keys
BACKUP_ON_START=false
API_ENV_FILE=$WORK/api.env
WEB_SENTRY_DSN=https://deneme@hata.example.com/7
HTTP_PORT=${SMOKE_HTTP_PORT:-18080}
HTTPS_PORT=${SMOKE_HTTPS_PORT:-18443}
ENV
chmod 600 "$ENV_FILE"
cp "$SRC/deploy/api.env.example" "$WORK/api.env"
sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(pw)/" "$WORK/api.env"

dc() {
  local args=(-p "$PROJECT" --env-file "$ENV_FILE" -f "$SUNUCU/deploy/docker-compose.yml") f
  for f in $(grep -E '^EK_COMPOSE=' "$ENV_FILE" | cut -d= -f2-); do args+=(-f "$SUNUCU/deploy/$f"); done
  docker compose "${args[@]}" "$@"
}
cleanup() {
  local code=$?
  if [[ $code -ne 0 ]]; then
    echo "---- servis günlükleri ----"
    dc ps -a || true
    dc logs --no-color --tail 60 || true
  fi
  dc exec -T backup sh -c 'rm -rf /backups/* /backups/.son-basarili-yedek' >/dev/null 2>&1 || true
  dc down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$WORK" 2>/dev/null || true
  exit $code
}
trap cleanup EXIT

ok() { echo "  ✓ $*"; }
fail() { echo "  ✗ $*" >&2; exit 1; }
C=(curl -sS -k --max-time 10 --connect-to "localhost:443:127.0.0.1:${SMOKE_HTTPS_PORT:-18443}")

# GitHub Actions gibi: betik sunucuya kopyalanır ve oradan çalıştırılır.
yayin() {
  local f
  f="$(mktemp /tmp/isletme-yayin-XXXX.sh)"
  cp "$SRC/deploy/deploy.sh" "$f"
  local c=0
  ISLETME_DIZIN="$SUNUCU" DEPLOY_PROJECT="$PROJECT" DEPLOY_TIMEOUT="${DEPLOY_TIMEOUT:-180}" bash "$f" "$@" || c=$?
  rm -f "$f"
  return $c
}
durum() { yayin durum | awk -v k="$1" '$1 == k { print $2 }'; }
saglik() { [[ "$("${C[@]}" -o /dev/null -w '%{http_code}' https://localhost/api/health/ready)" == 200 ]]; }
surum_dosyasi() { "${C[@]}" https://localhost/yayin-deneme.txt; }

echo "1) İlk yayın (A)"
yayin yayinla "$A"
[[ "$(durum çalışan:)" == "${A:0:12}" ]] || fail "çalışan sürüm A değil"
saglik || fail "A sağlıksız"
cfg="$("${C[@]}" https://localhost/runtime-config.js)"
grep -q 'window.__APP_ERROR_DSN__="https://deneme@hata.example.com/7";' <<<"$cfg" || fail "web hata takibi ayarı gelmedi: $cfg"
grep -q "window.__APP_RELEASE__=\"${A:0:12}\";" <<<"$cfg" || fail "web sürümü A değil: $cfg"
ok "A yayında, web sürümü ve hata takibi ayarı doğru"
EMAIL="yayin.$(date +%s)@example.com"
PASS="Deneme-parola-12345"
body="$(printf '{"fullName":"Deneme Sahip","email":"%s","phone":"0533%07d","password":"%s","businessName":"Deneme Kafe","acceptTerms":true,"acceptPrivacyNotice":true}' "$EMAIL" "$RANDOM" "$PASS")"
code="$("${C[@]}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "$body" https://localhost/api/auth/signup)"
[[ "$code" == 201 ]] || fail "kayıt $code"
login() {
  "${C[@]}" -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" https://localhost/api/auth/login
}
ok "kayıt"
out="$(yayin yayinla "$A")"
grep -q "zaten çalışıyor" <<<"$out" || fail "aynı sürüm ikinci kez yayınlandı"
ok "aynı sürüm tekrar yayınlanmıyor"

echo "2) Yeni sürüm (B)"
echo "B" > "$KAYNAK/apps/web/public/yayin-deneme.txt"
"${G[@]}" -C "$KAYNAK" add -A
"${G[@]}" -C "$KAYNAK" commit -qm "B"
B="$(git -C "$KAYNAK" rev-parse HEAD)"
yayin yayinla "$B"
[[ "$(durum çalışan:)" == "${B:0:12}" ]] || fail "çalışan sürüm B değil"
[[ "$(durum önceki:)" == "${A:0:12}" ]] || fail "önceki sürüm A değil"
[[ "$(surum_dosyasi)" == B ]] || fail "B'nin web dosyası yok"
[[ "$(login)" == 200 ]] || fail "B'de giriş (veriler korunmadı mı?)"
[[ -n "$(ls -A "$WORK/backups")" ]] || fail "yayın öncesi yedek alınmadı"
ok "B yayında, veriler korundu, yayın öncesi yedek alındı"

echo "3) Açılmayan sürüm (C) kendiliğinden geri döner"
sed -i 's#^CMD \["node", "dist/main"\]#CMD ["node", "-e", "process.exit(1)"]#' "$KAYNAK/deploy/api.Dockerfile"
grep -q 'process.exit(1)' "$KAYNAK/deploy/api.Dockerfile" || fail "deneme için API bozulamadı"
"${G[@]}" -C "$KAYNAK" commit -qam "C"
C_SHA="$(git -C "$KAYNAK" rev-parse HEAD)"
if DEPLOY_TIMEOUT=90 yayin yayinla "$C_SHA"; then fail "bozuk sürüm başarılı sayıldı"; fi
[[ "$(durum çalışan:)" == "${B:0:12}" ]] || fail "C'den sonra çalışan sürüm B değil"
saglik || fail "geri dönüşten sonra site sağlıksız"
[[ "$(surum_dosyasi)" == B ]] || fail "geri dönüşten sonra web B değil"
[[ "$(git -C "$SUNUCU" rev-parse HEAD)" == "$B" ]] || fail "sunucudaki dosyalar B'ye dönmedi"
out="$(yayin durum)"
grep -q "${C_SHA:0:12} $C_SHA basarisiz" <<<"$out" || fail "C geçmişe başarısız yazılmadı"
ok "C açılmadı, B'ye kendiliğinden dönüldü"

echo "4) Elle geri alma (B -> A)"
yayin geri-al
[[ "$(durum çalışan:)" == "${A:0:12}" ]] || fail "geri-al sonrası çalışan A değil"
[[ "$(durum önceki:)" == "${B:0:12}" ]] || fail "geri-al sonrası önceki B değil"
saglik || fail "geri-al sonrası sağlıksız"
[[ "$(surum_dosyasi)" != B ]] || fail "geri-al sonrası web hâlâ B"
[[ "$(login)" == 200 ]] || fail "geri-al sonrası giriş"
ok "A'ya geri dönüldü, veriler yerinde"

echo "5) Kayıt toplama (Alloy -> Loki)"
# Denemeye özel: yerel bir Loki. Gerçekte LOKI_URL Grafana Cloud ya da kendi Loki'niz.
cat > "$SUNUCU/deploy/kayit-deneme.yml" <<'YML'
services:
  loki:
    image: grafana/loki:3.3.2
    command: ["-config.file=/etc/loki/local-config.yaml"]
    ports: ["127.0.0.1:3100:3100"]
YML
cat >> "$ENV_FILE" <<ENV
EK_COMPOSE=docker-compose.kayit.yml kayit-deneme.yml
LOKI_URL=http://loki:3100/loki/api/v1/push
ENV
yayin yayinla "$B"
[[ "$(durum çalışan:)" == "${B:0:12}" ]] || fail "kayıt toplamayla B yayınlanamadı"
[[ -n "$(dc ps -q kayit)" ]] || fail "kayıt toplama servisi açılmadı"
for _ in $(seq 1 30); do
  curl -fsS --max-time 3 http://127.0.0.1:3100/ready >/dev/null 2>&1 && break
  sleep 2
done
"${C[@]}" -D "$WORK/h.txt" -o /dev/null -H 'Content-Type: application/json' \
  -d '{"email":"yok@example.com","password":"yanlis-parola-123"}' https://localhost/api/auth/login
rid="$(awk 'tolower($1) == "x-request-id:" { print $2 }' "$WORK/h.txt" | tr -d '\r')"
[[ -n "$rid" ]] || fail "istek no alınamadı"
found=""
for _ in $(seq 1 45); do
  res="$(curl -sS -G --max-time 5 http://127.0.0.1:3100/loki/api/v1/query_range \
    --data-urlencode "query={service=\"api\"} |= \"$rid\"" --data-urlencode "limit=5" || true)"
  if grep -q "$rid" <<<"$res"; then found=1; break; fi
  sleep 2
done
[[ -n "$found" ]] || { dc logs --no-color --tail 40 kayit || true; fail "API günlüğü Loki'de bulunamadı ($rid)"; }
res="$(curl -sS -G --max-time 5 http://127.0.0.1:3100/loki/api/v1/labels)"
grep -q '"level"' <<<"$res" || fail "level etiketi yok: $res"
ok "API günlüğü istek numarasıyla Loki'de, seviye etiketiyle"

echo "Yayın denemesi tamam."
