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

title "Kapıları dinleyenler (80, 443, 8100, 8110)"
if have ss; then ss -Hltnp | awk '$4 ~ /:(80|443|8100|8110)$/ { p = $6; gsub(/users:\(\(|"|,pid.*/, "", p); print $4, p }' | sort -u; fi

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
for port in 8100 8110; do
  printf '%s: ' "$port"
  curl -sS --max-time 8 "http://127.0.0.1:$port/api/health/ready" 2>/dev/null | head -c 200 | tr -d '\n'
  echo
done

title "Kod klasörleri"
for dir in /opt/*/ /opt/*/*/; do
  [[ -d $dir/.git ]] || continue
  echo "$dir $(git -c safe.directory='*' -C "$dir" rev-parse --short=12 HEAD 2>/dev/null) $(git -c safe.directory='*' -C "$dir" status --porcelain 2>/dev/null | wc -l) değişik dosya"
done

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
  for name in installed current previous failed pending paused; do
    [[ -f $state/$name ]] && echo "$name: $(head -c 80 "$state/$name" | tr -d '\n')" || echo "$name: yok"
  done
  if [[ -f $state/release.py ]]; then echo "release.py özeti: $(sha256sum "$state/release.py" | cut -c1-64)"; else echo "release.py yok"; fi
  echo "son kayıtlar:"; tail -n 12 "$state/history.log" 2>/dev/null | cut -c1-200 | sed 's/^/    /'
else
  echo "$state yok ya da okunamadı"
fi
if have git && [[ -d /opt/isletmekontrol/.git ]]; then
  echo "GitHub'daki onay dalları:"
  GIT_TERMINAL_PROMPT=0 timeout 20 git -c safe.directory='*' -C /opt/isletmekontrol ls-remote origin \
    refs/heads/test/pos refs/heads/release/pos-ci refs/heads/release/kasa-approved 2>/dev/null | sed 's/^/    /' || true
fi

title "DNS"
for name in "${NAMES[@]}"; do echo "$name $(getent ahostsv4 "$name" | awk '{ print $1 }' | sort -u | tr '\n' ' ')"; done
