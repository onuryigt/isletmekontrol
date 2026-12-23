#!/usr/bin/env bash
# roofpos.com kurulumundan önce sunucunun durumunu yazar. Hiçbir şeyi değiştirmez.
# Parola, anahtar, bağlantı adresi ve .env içeriği yazılmaz; yalnız aşağıda adı geçen ayarlar okunur.
#   sudo bash sunucu-kontrol.sh
set -uo pipefail
export LC_ALL=C
NAMES=(roofpos.com www.roofpos.com {hq,team,app,pos,menu,market,support,partners,developers,api,status}.roofpos.com)
SETTINGS='SITE_ADDRESS|STAFF_SITE_ADDRESS|EXTRA_SITE_ADDRESSES|TRUSTED_PROXY_ADDRESSES|APP_RELEASE|APP_ENVIRONMENT'
title() { printf '\n## %s\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1 || { echo "$1 yok"; return 1; }; }

[[ $(id -u) == 0 ]] || echo "UYARI: root değil. Program adları ve bazı kayıtlar eksik görünebilir."

title "Sunucu"
hostname
free -m | awk 'NR == 2 { print "bellek (MB): toplam " $2 ", kullanılabilir " $7 }'
df -Ph / | awk 'NR == 2 { print "disk: toplam " $2 ", boş " $4 ", dolu " $5 }'

title "Kapıları dinleyenler (80, 443, 8100, 8110, 8120)"
if have ss; then ss -Hltnp | awk '$4 ~ /:(80|443|8100|8110|8120)$/ { p = $6; gsub(/users:\(\(|"|,pid.*/, "", p); print $4, p }' | sort -u; fi

title "Docker projeleri"
if have docker; then
  docker compose ls 2>/dev/null || echo "docker compose okunamadı"
  title "Kapsayıcılar"
  docker ps -a --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}'
  title "Web ve API ayarları (yalnız adres ve sürüm)"
  while read -r name; do
    [[ -n $name ]] || continue
    echo "- $name"
    docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$name" 2>/dev/null | grep -E "^($SETTINGS)=" | sed 's/^/    /'
  done < <(docker ps --format '{{.Names}} {{.Image}}' | awk '$2 ~ /^(isletme|kasa)-(web|api):/ { print $1 }')
fi

title "Uygulamanın yerel yanıtı"
for port in 8100 8110 8120; do
  # Yanıt olduğu gibi yazılmaz; yalnız tanınan iki alan aranır.
  body=$(curl -sS --max-time 8 "http://127.0.0.1:$port/api/health/ready" 2>/dev/null | head -c 2000 | tr -d '\n')
  for field in status database; do
    [[ $body =~ \"$field\"[[:space:]]*:[[:space:]]*\"(ok|error|down)\" ]] && value=${BASH_REMATCH[1]} || value='okunamadı'
    printf '%s %s: %s\n' "$port" "$field" "$value"
  done
done

title "Kod klasörü"
repo=${KOD_KLASORU:-/opt/isletmekontrol}
if have git && [[ -d $repo/.git ]]; then
  readonly_git() { GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 git -c "safe.directory=$repo" -c core.fsmonitor=false -C "$repo" "$@" 2>/dev/null; }
  echo "$repo $(readonly_git rev-parse --short=12 HEAD), $(readonly_git status --porcelain | wc -l) değişik dosya"
  echo "GitHub'daki onay dalları:"
  readonly_git ls-remote origin refs/heads/test/pos refs/heads/release/pos-ci refs/heads/release/kasa-approved |
    grep -E '^[0-9a-f]{40}[[:space:]]refs/heads/[a-z/-]+$' | sed 's/^/    /' || echo "    okunamadı"
else
  echo "$repo yok"
fi

title "Zamanlayıcılar"
if have systemctl; then systemctl list-timers --all --no-pager --no-legend 2>/dev/null | grep -oE '[^ ]+\.timer' | sort -u; fi

# Yayın araçlarının kendi "status" komutu kilit açar ve hata olursa kayıt yazar. Bu yüzden dosyalar doğrudan okunur.
title "Canlı kasa yayını (kasa-release)"
state=${KASA_STATE:-/var/lib/kasa-release}
if have systemctl; then
  for unit in kasa-release.timer kasa-release.service pos-test.timer; do
    echo "$unit: $(systemctl show "$unit" -p LoadState -p ActiveState -p SubState -p Result -p UnitFileState 2>/dev/null | tr '\n' ' ')"
  done
fi
if [[ -d $state && -r $state ]]; then
  for name in installed current failed; do
    value=$(head -c 40 "$state/$name" 2>/dev/null)
    [[ $value =~ ^[0-9a-f]{7,40}$ ]] && echo "$name: $value" || { [[ -e $state/$name ]] && echo "$name: var, sürüm okunamadı" || echo "$name: yok"; }
  done
  for name in previous pending paused; do [[ -e $state/$name ]] && echo "$name: var" || echo "$name: yok"; done
  if [[ -f $state/release.py ]]; then echo "release.py özeti: $(sha256sum "$state/release.py" | cut -c1-64)"; else echo "release.py yok"; fi
  # Hata metni yazılmaz; yalnız zaman, tanınan durum ve sürüm.
  echo "son kayıtlar:"
  tail -n 12 "$state/history.log" 2>/dev/null |
    sed -nE 's/^([0-9T:.+-]{10,35}) (KASA_YAYINDA|KASA_ERROR|BACKUP_START|BACKUP_OK|MIGRATE_START|MIGRATE_OK|APP_ROLLBACK_START|APP_ROLLBACK_OK)( ([0-9a-f]{12})( .*)?| .*)?$/    \1 \2 \4/p'
else
  echo "$state yok ya da okunamadı"
fi
title "DNS"
for name in "${NAMES[@]}"; do echo "$name $(getent ahostsv4 "$name" | awk '{ print $1 }' | sort -u | tr '\n' ' ')"; done
