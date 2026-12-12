#!/usr/bin/env bash
# Yedeği geçici bir veritabanına açıp denetler; asıl veritabanına dokunmaz.
#
#   RESTORE_ADMIN_URL=postgresql://postgres:...@localhost:5432/postgres \
#   BACKUP_DIR=/var/backups/isletme \
#   scripts/restore-test.sh [yedek-dosyası]
#
# Dosya verilmezse BACKUP_DIR içindeki en yeni yedek alınır.
# RESTORE_ADMIN_URL veritabanı oluşturabilen bir rol olmalı (tablo sahibi
# rolü). Verilmezse BACKUP_DATABASE_URL kullanılır.
#
# İsteğe bağlı karşılaştırma: RESTORE_COMPARE_URL verilirse geri açılan her
# tablonun satır sayısı o veritabanıyla karşılaştırılır. Canlı sistemde yedekten
# sonra yazılan satırlar yüzünden fark olabilir; fark yalnızca raporlanır.
# RESTORE_COMPARE_STRICT=true ile fark hataya döner (yazma olmayan denemede).
#
# Denetimler: özet (sha256), içerik listesi, eksiksiz geri yükleme
# (--exit-on-error), migration kaydı, tablo ve satır düzeyi güvenlik sayısı.
# RESTORE_KEEP=true verilirse geçici veritabanı silinmez (elle incelemek için).
set -euo pipefail

ADMIN_URL="${RESTORE_ADMIN_URL:-${BACKUP_DATABASE_URL:-}}"
DIR="${BACKUP_DIR:-./backups}"
FILE="${1:-}"
COMPARE_URL="${RESTORE_COMPARE_URL:-}"
STRICT="${RESTORE_COMPARE_STRICT:-false}"
KEEP="${RESTORE_KEEP:-false}"

fail() { echo "HATA: $*" >&2; exit 1; }

[[ -n "$ADMIN_URL" ]] || fail "RESTORE_ADMIN_URL (ya da BACKUP_DATABASE_URL) gerekli."

if [[ -z "$FILE" ]]; then
  FILE="$(ls -1t "$DIR"/isletme_*.dump "$DIR"/isletme_*.dump.gpg 2>/dev/null | head -1 || true)"
  [[ -n "$FILE" ]] || fail "$DIR içinde yedek bulunamadı."
fi
[[ -f "$FILE" ]] || fail "Dosya yok: $FILE"
echo "Yedek: $FILE"

# Bağlantı adresindeki veritabanı adını değiştirir (?sorgu kısmı korunur).
url_with_db() {
  local url="$1" db="$2" base query=""
  if [[ "$url" == *\?* ]]; then query="?${url#*\?}"; base="${url%%\?*}"; else base="$url"; fi
  echo "${base%/*}/${db}${query}"
}

WORK="$(mktemp -d)"
TMPDB="isletme_geri_deneme_$(date -u +%Y%m%d%H%M%S)_$$"
ADMIN_DB_URL="$(url_with_db "$ADMIN_URL" postgres)"
cleanup() {
  rm -rf "$WORK"
  if [[ "$KEEP" != "true" ]]; then
    psql -q -X --dbname="$ADMIN_DB_URL" -c "DROP DATABASE IF EXISTS \"$TMPDB\"" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

# 1) Özet
if [[ -f "$FILE.sha256" ]]; then
  ( cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256" >/dev/null 2>&1 ) \
    || fail "sha256 özeti tutmuyor: dosya bozulmuş ya da değiştirilmiş."
  echo "  özet: tamam"
else
  echo "  özet: .sha256 dosyası yok, atlandı"
fi

# 2) Şifreliyse çöz (özel anahtar bu makinede olmalı)
DUMP="$FILE"
if [[ "$FILE" == *.gpg ]]; then
  DUMP="$WORK/yedek.dump"
  gpg --batch --quiet --output "$DUMP" --decrypt "$FILE" || fail "Şifre çözülemedi (özel anahtar bu makinede mi?)."
  echo "  şifre: çözüldü"
fi

# 3) İçerik listesi
pg_restore --list "$DUMP" > "$WORK/liste.txt" || fail "Yedek okunamadı."
echo "  içerik: $(grep -c ' TABLE DATA ' "$WORK/liste.txt" || true) tablo verisi"

# 4) Geçici veritabanına geri yükle
psql -q -X -v ON_ERROR_STOP=1 --dbname="$ADMIN_DB_URL" -c "CREATE DATABASE \"$TMPDB\"" >/dev/null
TMP_URL="$(url_with_db "$ADMIN_URL" "$TMPDB")"
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$TMP_URL" "$DUMP" \
  || fail "Geri yükleme yarıda kaldı."
echo "  geri yükleme: tamam ($TMPDB)"

q() { psql -X -A -t -v ON_ERROR_STOP=1 --dbname="$1" -c "$2"; }

# 5) Yapı denetimi
MIGR="$(q "$TMP_URL" "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")"
BAD="$(q "$TMP_URL" "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL")"
TABLES="$(q "$TMP_URL" "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")"
RLS="$(q "$TMP_URL" "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity")"
[[ "$MIGR" -gt 0 ]] || fail "Migration kaydı boş."
[[ "$BAD" -eq 0 ]] || fail "$BAD migration yarım ya da geri alınmış."
[[ "$RLS" -gt 0 ]] || fail "Satır düzeyi güvenlik açık tablo yok."
echo "  migration: $MIGR, tablo: $TABLES, satır düzeyi güvenlikli tablo: $RLS"

# 6) İsteğe bağlı satır sayısı karşılaştırması
if [[ -n "$COMPARE_URL" ]]; then
  DIFF=0
  for t in $(q "$TMP_URL" "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1"); do
    a="$(q "$TMP_URL" "SELECT count(*) FROM \"$t\"")"
    b="$(q "$COMPARE_URL" "SELECT count(*) FROM \"$t\"" 2>/dev/null || echo yok)"
    if [[ "$a" != "$b" ]]; then
      echo "  fark: $t yedekte $a, karşılaştırılan veritabanında $b"
      DIFF=$((DIFF + 1))
    fi
  done
  if [[ "$DIFF" -eq 0 ]]; then
    echo "  satır sayıları: bütün tablolarda aynı"
  elif [[ "$STRICT" == "true" ]]; then
    fail "$DIFF tabloda satır sayısı farklı."
  else
    echo "  satır sayıları: $DIFF tabloda fark var (yedekten sonra yazılan veri olabilir)"
  fi
fi

echo "GERİ YÜKLEME DENEMESİ BAŞARILI"
