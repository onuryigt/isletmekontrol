#!/usr/bin/env bash
# Veritabanı yedeği: pg_dump özel biçim (-Fc), tarih damgalı dosya, eski
# yedekleri silme ve isteğe bağlı GPG şifreleme. Dış depolama hesabı
# gerektirmez; dosyayı başka bir makineye taşımak ayrı bir adımdır
# (bkz. docs/yedekleme.md).
#
# Kullanım:
#   BACKUP_DATABASE_URL=postgresql://postgres:...@localhost:5432/isletme \
#   BACKUP_DIR=/var/backups/isletme \
#   BACKUP_KEEP_DAYS=14 \
#   BACKUP_GPG_RECIPIENT=yedek@firma.com.tr \   # isteğe bağlı
#   scripts/backup.sh
#
# Bağlantı tablo sahibi rolüyle (DATABASE_URL) yapılmalı: kısıtlı uygulama
# rolü satır düzeyi güvenliğe takılır ve tam yedek alamaz.
set -euo pipefail
umask 077

URL="${BACKUP_DATABASE_URL:-${DATABASE_URL:-}}"
DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
RECIPIENT="${BACKUP_GPG_RECIPIENT:-}"

if [[ -z "$URL" ]]; then
  echo "BACKUP_DATABASE_URL (ya da DATABASE_URL) gerekli." >&2
  exit 1
fi
if ! [[ "$KEEP_DAYS" =~ ^[0-9]+$ ]]; then
  echo "BACKUP_KEEP_DAYS bir sayı olmalı." >&2
  exit 1
fi

mkdir -p "$DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$DIR/isletme_${STAMP}.dump"
TMP="$FILE.partial"

# Yarım kalan dosya yedek sanılmasın.
trap 'rm -f "$TMP"' EXIT

pg_dump --format=custom --compress=6 --no-owner --no-privileges --dbname="$URL" --file="$TMP"
# Yedeğin okunabildiğini doğrula (içindekiler listesi çıkarılabiliyor mu).
pg_restore --list "$TMP" > /dev/null

if [[ -n "$RECIPIENT" ]]; then
  gpg --batch --yes --trust-model always --recipient "$RECIPIENT" --output "$FILE.gpg" --encrypt "$TMP"
  rm -f "$TMP"
  OUT="$FILE.gpg"
else
  mv "$TMP" "$FILE"
  OUT="$FILE"
fi
# Özet dosyada yalnızca dosya adıyla yazılır: yedek başka bir makineye
# taşındığında da `sha256sum -c` çalışır.
( cd "$DIR" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256" )

# Eski yedekleri sil (yalnızca bu betiğin ürettiği adlar).
find "$DIR" -maxdepth 1 -type f -name 'isletme_*.dump*' -mtime +"$KEEP_DAYS" -delete

echo "Yedek alındı: $OUT ($(du -h "$OUT" | cut -f1))"
