#!/usr/bin/env bash
# Yedek servisinin komutları:
#   yedek zamanla        her gün BACKUP_TIME'da (TZ saatine göre) yedek alır (varsayılan)
#   yedek simdi          hemen bir yedek alır
#   yedek liste          yedekleri listeler
#   yedek dene [dosya]   yedeği geçici veritabanına açıp denetler (scripts/restore-test.sh)
#   yedek geri-yukle <dosya>
#                        yedeği BOŞ ana veritabanına yükler (bkz. docs/canliya-cikis.md)
#   yedek saglik         son başarılı yedek 26 saatten eski değilse 0 döner
#
# Ayarlar (deploy/.env):
#   BACKUP_DATABASE_URL  tablo sahibi rolüyle bağlantı (compose doldurur)
#   BACKUP_TIME          ör. 03:30 (varsayılan)
#   BACKUP_KEEP_DAYS     sunucuda kaç gün tutulsun (varsayılan 14)
#   BACKUP_ON_START      true ise servis açılınca hemen bir yedek alır (varsayılan true)
#   BACKUP_GPG_PUBLIC_KEY_FILE + BACKUP_GPG_RECIPIENT
#                        yedeği bu açık anahtarla şifreler
#   BACKUP_RSYNC_TARGET  ör. yedek@baska-sunucu:/yedekler/isletme ; boşsa sunucu dışı kopya yok
#   BACKUP_SSH_KEY       rsync için özel anahtar (varsayılan /keys/id_ed25519)
#                        /keys/known_hosts dosyası da olmalı (karşı sunucu doğrulanır)
set -euo pipefail

DIR="${BACKUP_DIR:-/backups}"
STATUS="$DIR/.son-basarili-yedek"
log() { echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] $*"; }

import_gpg_key() {
  if [[ -n "${BACKUP_GPG_PUBLIC_KEY_FILE:-}" ]]; then
    [[ -f "$BACKUP_GPG_PUBLIC_KEY_FILE" ]] || { log "GPG açık anahtar dosyası yok: $BACKUP_GPG_PUBLIC_KEY_FILE"; exit 1; }
    gpg --batch --quiet --import "$BACKUP_GPG_PUBLIC_KEY_FILE"
  fi
}

offsite_copy() {
  local file="$1"
  [[ -n "${BACKUP_RSYNC_TARGET:-}" ]] || return 0
  local key="${BACKUP_SSH_KEY:-/keys/id_ed25519}"
  local hosts="${BACKUP_SSH_KNOWN_HOSTS:-/keys/known_hosts}"
  rsync -a -e "ssh -i $key -o UserKnownHostsFile=$hosts -o StrictHostKeyChecking=yes -o BatchMode=yes" \
    "$file" "$file.sha256" "$BACKUP_RSYNC_TARGET/"
  log "Sunucu dışına kopyalandı: $BACKUP_RSYNC_TARGET"
}

backup_once() {
  local out file
  out="$(backup.sh)" || return 1
  echo "$out"
  # Şifreli ya da şifresiz: hangisi yoksa ls hata verir, o yüzden "|| true".
  file="$(ls -1t "$DIR"/isletme_*.dump "$DIR"/isletme_*.dump.gpg 2>/dev/null | head -1 || true)"
  [[ -n "$file" ]] || { log "Yedek dosyası bulunamadı."; return 1; }
  offsite_copy "$file" || { log "Sunucu dışı kopya ALINAMADI: $BACKUP_RSYNC_TARGET"; return 1; }
  date +%s > "$STATUS"
}

# Bir sonraki SS:DD'ye kaç saniye var (TZ saatine göre).
seconds_until() {
  local hhmm="$1" now target diff
  now=$(( 10#$(date +%H) * 3600 + 10#$(date +%M) * 60 + 10#$(date +%S) ))
  target=$(( 10#${hhmm%:*} * 3600 + 10#${hhmm#*:} * 60 ))
  diff=$(( target - now ))
  (( diff <= 0 )) && diff=$(( diff + 86400 ))
  echo "$diff"
}

cmd="${1:-zamanla}"
shift || true
case "$cmd" in
  zamanla)
    import_gpg_key
    at="${BACKUP_TIME:-03:30}"
    [[ "$at" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || { log "BACKUP_TIME SS:DD biçiminde olmalı."; exit 1; }
    if [[ "${BACKUP_ON_START:-true}" == "true" ]]; then
      backup_once || log "Açılış yedeği alınamadı."
    fi
    while true; do
      wait_s="$(seconds_until "$at")"
      log "Sonraki yedek: $at ($wait_s sn sonra)"
      sleep "$wait_s"
      backup_once || log "YEDEK ALINAMADI"
    done
    ;;
  simdi)
    import_gpg_key
    backup_once
    ;;
  liste)
    ls -lh "$DIR"/isletme_* 2>/dev/null || echo "Yedek yok."
    ;;
  dene)
    restore-test.sh "$@"
    ;;
  geri-yukle)
    file="${1:-}"
    [[ -n "$file" && -f "$file" ]] || { echo "Kullanım: yedek geri-yukle /backups/isletme_....dump" >&2; exit 1; }
    url="${BACKUP_DATABASE_URL:?BACKUP_DATABASE_URL gerekli}"
    n="$(psql -X -A -t --dbname="$url" -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")"
    if [[ "$n" -ne 0 ]]; then
      echo "Ana veritabanı boş değil ($n tablo). Üzerine yazmamak için durdum." >&2
      echo "Önce veritabanını boşaltın (docs/canliya-cikis.md, 'Yedekten geri dönmek')." >&2
      exit 1
    fi
    if [[ -f "$file.sha256" ]]; then
      ( cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256" >/dev/null 2>&1 ) || { echo "sha256 tutmuyor." >&2; exit 1; }
    fi
    src="$file"
    if [[ "$file" == *.gpg ]]; then
      src="$(mktemp)"; trap 'rm -f "$src"' EXIT
      gpg --batch --output "$src" --yes --decrypt "$file"
    fi
    pg_restore --no-owner --no-privileges --exit-on-error --dbname="$url" "$src"
    log "Geri yüklendi: $file. Şimdi 'docker compose up -d' ile servisleri açın (uygulama rolünün yetkileri yeniden verilir)."
    ;;
  saglik)
    [[ -f "$STATUS" ]] || exit 1
    (( $(date +%s) - $(cat "$STATUS") < 26 * 3600 ))
    ;;
  *)
    echo "Bilinmeyen komut: $cmd (zamanla, simdi, liste, dene, geri-yukle, saglik)" >&2
    exit 2
    ;;
esac
