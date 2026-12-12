#!/usr/bin/env bash
# Sunucuda yayınlama: belirli bir commit'i derler, açar, sağlığını denetler;
# açılmazsa bir önceki sürüme kendiliğinden döner.
#
#   deploy/deploy.sh yayinla <commit>   # ör. GitHub Actions'tan, ya da elle
#   deploy/deploy.sh geri-al            # bir önceki sürüme dön
#   deploy/deploy.sh durum              # çalışan ve önceki sürüm
#
# GitHub Actions bu dosyayı SSH üzerinden gönderip çalıştırır
# (.github/workflows/deploy.yml): sunucudaki eski kopyanın güncel olması
# gerekmez. Ayrıntılar: docs/otomatik-yayin.md
#
# Ortam (hepsi isteğe bağlı):
#   ISLETME_DIZIN   deponun sunucudaki yeri (varsayılan: bu dosyanın bir üstü, yoksa /opt/isletme)
#   DEPLOY_ENV_FILE kurulum ayarları (varsayılan: deploy/.env)
#   DEPLOY_PROJECT  docker compose proje adı (varsayılan: compose dosyasındaki ad)
#   DEPLOY_TIMEOUT  sağlık için en çok bekleme, saniye (varsayılan 240)
#   DEPLOY_SKIP_BACKUP=1  yayından önce yedek alınmasın (önerilmez)
#   DEPLOY_KEEP     sunucuda tutulacak sürüm imajı sayısı (varsayılan 3)
# .env içinde EK_COMPOSE: ek compose dosyaları (ör. docker-compose.kayit.yml)
set -euo pipefail

# Kendini güncelleyen git checkout'tan etkilenmemek için betik dosyadan
# çalıştırılıyorsa geçici bir kopyadan yeniden başlar (bash betiği satır satır okur).
if [[ -z "${DEPLOY_REEXEC:-}" && -f "${BASH_SOURCE[0]:-}" ]]; then
  if [[ -z "${ISLETME_DIZIN:-}" ]]; then
    ISLETME_DIZIN="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  fi
  tmp="$(mktemp)"
  cp "${BASH_SOURCE[0]}" "$tmp"
  DEPLOY_REEXEC=1 ISLETME_DIZIN="$ISLETME_DIZIN" exec bash "$tmp" "$@"
fi
[[ -n "${DEPLOY_REEXEC:-}" && -f "$0" && "$0" == /tmp/* ]] && trap 'rm -f "$0"' EXIT

# Etiket yalnızca .env'den okunur; kabuktan gelen bir değer karışmasın.
unset IMAGE_TAG
ROOT="${ISLETME_DIZIN:-/opt/isletme}"
DIR="$ROOT/deploy"
ENV_FILE="${DEPLOY_ENV_FILE:-$DIR/.env}"
STATE="$(dirname "$ENV_FILE")/.yayin"
TIMEOUT="${DEPLOY_TIMEOUT:-240}"
KEEP="${DEPLOY_KEEP:-3}"
IMAGES=(isletme-migrate isletme-api isletme-web isletme-backup)

say() { echo "[yayın $(date -u +%H:%M:%S)] $*"; }
die() { echo "[yayın] HATA: $*" >&2; exit 1; }

[[ -d "$ROOT/.git" ]] || die "$ROOT bir git deposu değil (ISLETME_DIZIN). Kurulum: docs/canliya-cikis.md"
[[ -f "$ENV_FILE" ]] || die "$ENV_FILE yok. Kurulum: docs/canliya-cikis.md"
command -v docker >/dev/null || die "docker yok"
mkdir -p "$STATE"

# Aynı anda iki yayın olmasın.
exec 9>"$STATE/kilit"
flock -n 9 || die "başka bir yayın sürüyor"

# Ek compose dosyaları (.env'de EK_COMPOSE, deploy/ içine göre, boşlukla ayrılmış),
# ör. kayıt toplama: EK_COMPOSE=docker-compose.kayit.yml
dc_args() {
  DC_ARGS=(compose --env-file "$ENV_FILE" -f "$DIR/docker-compose.yml")
  local f
  for f in $(env_get EK_COMPOSE); do
    [[ "$f" =~ ^[A-Za-z0-9._/-]+$ ]] || die "EK_COMPOSE içinde geçersiz dosya adı: $f"
    DC_ARGS+=(-f "$DIR/$f")
  done
  if [[ -n "${DEPLOY_PROJECT:-}" ]]; then DC_ARGS+=(-p "$DEPLOY_PROJECT"); fi
}
dc() {
  dc_args
  docker "${DC_ARGS[@]}" "$@"
}

env_get() { { grep -E "^$1=" "$ENV_FILE" || true; } | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
env_set() {
  local key="$1" val="$2" tmp
  tmp="$(mktemp "$ENV_FILE.XXXX")"
  grep -vE "^$key=" "$ENV_FILE" > "$tmp" || true
  echo "$key=$val" >> "$tmp"
  chmod --reference="$ENV_FILE" "$tmp" 2>/dev/null || chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
}

current_tag() { cat "$STATE/simdiki" 2>/dev/null || true; }
previous_tag() { cat "$STATE/onceki" 2>/dev/null || true; }
tag_commit() { awk -v t="$1" '$2 == t && $4 == "basarili" { c = $3 } END { print c }' "$STATE/gecmis" 2>/dev/null; }
log_history() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $1 $2 $3" >> "$STATE/gecmis"; }

images_exist() {
  local tag="$1" img
  for img in "${IMAGES[@]}"; do docker image inspect "$img:$tag" >/dev/null 2>&1 || return 1; done
}

# Kapsayıcının gerçekten bu etiketle çalıştığı ve sağlıklı olduğu denetlenir.
container_ok() {
  local svc="$1" tag="$2" id info
  id="$(dc ps -q "$svc" 2>/dev/null | head -1)"
  [[ -n "$id" ]] || return 1
  info="$(docker inspect -f '{{.Config.Image}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null)" || return 1
  [[ "${info%%|*}" == "isletme-$svc:$tag" ]] || return 1
  [[ "$info" == *"|running|healthy" || "$info" == *"|running|none" ]]
}

wait_healthy() {
  local tag="$1" site port deadline
  site="$(env_get SITE_ADDRESS)"
  port="$(env_get HTTPS_PORT)"
  port="${port:-443}"
  deadline=$(( $(date +%s) + TIMEOUT ))
  while (( $(date +%s) < deadline )); do
    if container_ok api "$tag" && container_ok web "$tag" \
      && curl -fsS -k --max-time 5 --connect-to "$site:443:127.0.0.1:$port" "https://$site/api/health/ready" >/dev/null 2>&1; then
      return 0
    fi
    sleep 3
  done
  return 1
}

# Etiketi .env'e yazar ve kapsayıcıları o etiketle açar. Derleme yapmaz.
start_tag() {
  local tag="$1"
  env_set IMAGE_TAG "$tag"
  # API sağlıklı açılmazsa compose web'i beklerken takılmasın diye süre sınırı.
  dc_args
  timeout "$TIMEOUT" docker "${DC_ARGS[@]}" up -d --no-build --remove-orphans
}

checkout() {
  local commit="$1"
  git -C "$ROOT" -c advice.detachedHead=false checkout --quiet --detach "$commit"
}

rollback_to() {
  local tag="$1" commit
  commit="$(tag_commit "$tag")"
  say "önceki sürüme dönülüyor: $tag"
  if [[ -n "$commit" ]]; then checkout "$commit" || say "uyarı: $commit dosyalarına dönülemedi, imajlarla devam"; fi
  start_tag "$tag" || say "uyarı: docker compose up hata verdi (ör. migration); sağlık denetleniyor"
  if wait_healthy "$tag"; then
    echo "$tag" > "$STATE/simdiki"
    say "önceki sürüm ($tag) çalışıyor"
    return 0
  fi
  return 1
}

prune_images() {
  local keep_tags old img
  keep_tags="$( (current_tag; previous_tag; awk '$4 == "basarili" { print $2 }' "$STATE/gecmis" 2>/dev/null | tail -n "$KEEP") | sort -u)"
  for old in $(awk '{ print $2 }' "$STATE/gecmis" 2>/dev/null | sort -u); do
    grep -qxF "$old" <<<"$keep_tags" && continue
    for img in "${IMAGES[@]}"; do docker image rm "$img:$old" >/dev/null 2>&1 || true; done
  done
  docker image prune -f >/dev/null 2>&1 || true
  # Derleme önbelleği bir haftadan eskiyse silinir (disk dolmasın).
  docker builder prune -f --filter until=168h >/dev/null 2>&1 || true
}

cmd_yayinla() {
  local ref="${1:-}" commit tag prev
  [[ -n "$ref" ]] || die "kullanım: deploy.sh yayinla <commit>"
  say "kod alınıyor: $ref"
  git -C "$ROOT" fetch --quiet --prune origin '+refs/heads/*:refs/remotes/origin/*'
  commit="$(git -C "$ROOT" rev-parse --verify --quiet "$ref^{commit}" || git -C "$ROOT" rev-parse --verify --quiet "origin/$ref^{commit}" || true)"
  [[ -n "$commit" ]] || die "commit bulunamadı: $ref"
  tag="${commit:0:12}"
  prev="$(current_tag)"
  # İlk otomatik yayın: elle kurulmuş sürüm (ör. latest) dönülecek sürüm sayılır.
  if [[ -z "$prev" ]]; then
    prev="$(env_get IMAGE_TAG)"
    prev="${prev:-latest}"
    if ! images_exist "$prev"; then prev=""; fi
  fi

  if [[ "$tag" == "$prev" ]] && wait_healthy "$tag"; then
    say "$tag zaten çalışıyor ve sağlıklı; yapılacak bir şey yok"
    return 0
  fi

  # Önce yedek: yeni sürümün migration'ı veritabanını değiştirmeden önce.
  if [[ -z "${DEPLOY_SKIP_BACKUP:-}" ]] && [[ -n "$(dc ps -q backup 2>/dev/null)" ]]; then
    say "yayın öncesi yedek alınıyor"
    dc exec -T backup yedek simdi || die "yedek alınamadı; yayın yapılmadı (DEPLOY_SKIP_BACKUP=1 ile atlanabilir)"
  fi

  checkout "$commit"
  say "imajlar derleniyor ($tag); eski sürüm bu sırada çalışmaya devam ediyor"
  if ! IMAGE_TAG="$tag" dc build; then
    log_history "$tag" "$commit" derlenemedi
    local c=""
    if [[ -n "$prev" ]]; then c="$(tag_commit "$prev")"; fi
    if [[ -n "$c" ]]; then checkout "$c" || true; fi
    die "derleme başarısız; çalışan sürüm değişmedi"
  fi
  images_exist "$tag" || die "imajlar eksik: $tag"

  say "yeni sürüm açılıyor: $tag (migration önce çalışır)"
  local up_ok=1
  start_tag "$tag" || up_ok=0
  if (( up_ok )) && wait_healthy "$tag"; then
    if [[ -n "$prev" && "$prev" != "$tag" ]]; then echo "$prev" > "$STATE/onceki"; fi
    echo "$tag" > "$STATE/simdiki"
    log_history "$tag" "$commit" basarili
    prune_images
    say "YAYINDA: $tag ($commit)"
    return 0
  fi

  log_history "$tag" "$commit" basarisiz
  say "yeni sürüm sağlıklı açılmadı. Son kayıtlar:"
  dc logs --no-color --tail 40 migrate api 2>&1 | sed 's/^/    /' || true
  if [[ -n "$prev" ]] && images_exist "$prev"; then
    rollback_to "$prev" || die "önceki sürüm ($prev) de açılamadı; elle müdahale gerekli (docs/otomatik-yayin.md)"
    die "yayın başarısız, önceki sürüme ($prev) dönüldü"
  fi
  die "yayın başarısız ve dönülecek önceki sürüm yok"
}

cmd_geri_al() {
  local prev cur
  prev="$(previous_tag)"
  cur="$(current_tag)"
  [[ -n "$prev" ]] || die "önceki sürüm kaydı yok"
  images_exist "$prev" || die "önceki sürümün imajları sunucuda yok: $prev (Actions'tan o commit'i yayınlayın)"
  rollback_to "$prev" || die "önceki sürüm ($prev) açılamadı"
  if [[ -n "$cur" ]]; then echo "$cur" > "$STATE/onceki"; fi
  log_history "$prev" "$(tag_commit "$prev")" basarili
  say "GERİ ALINDI: $prev (bir önceki: $cur)"
}

cmd_durum() {
  echo "çalışan: $(current_tag || true)"
  echo "önceki:  $(previous_tag || true)"
  echo "son yayınlar:"
  tail -n 10 "$STATE/gecmis" 2>/dev/null | sed 's/^/  /' || echo "  (yok)"
}

case "${1:-}" in
  yayinla) shift; cmd_yayinla "$@" ;;
  geri-al) cmd_geri_al ;;
  durum) cmd_durum ;;
  *) sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
