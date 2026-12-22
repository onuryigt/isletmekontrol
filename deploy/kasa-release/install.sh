#!/bin/bash
# Deploy only this reviewed controller. Never execute installer code from an approval ref.
#   bash -s -- <commit> [check|install|undo]
# undo takes the commit that is installed now and puts the previous controller back.
set -euo pipefail
umask 077
dur() { echo "KURULUM_DURDU: $*" >&2; exit 1; }
cd /opt/isletmekontrol
mode=${2:-check}
[[ $(id -u) == 0 ]] || dur 'root gerekli'
[[ "${1:-}" =~ ^[0-9a-f]{40}$ && "$mode" =~ ^(check|install|undo)$ ]] || dur 'tam commit ve check, install veya undo gerekli'
[[ $(git rev-parse --verify "$1^{commit}") == "$1" ]] || dur 'commit sunucuda yok'
base=/var/lib/kasa-release
[[ ! -L "$base" ]] || dur 'kayıt dizini farklı'
sum() { sha256sum | cut -d' ' -f1; }
of() { git show "$1:deploy/kasa-release/release.py" | sum; }

if [[ "$mode" == check ]]; then
  # Reads only: the copy to run lives outside the state directory.
  [[ ! -e "$base/pending" ]] || dur 'yarım kalan yayın var'
  tmp=$(mktemp)
  trap 'rm -f "$tmp"' EXIT
  git show "$1:deploy/kasa-release/release.py" > "$tmp"
  python3 -IB "$tmp" check
  exit 0
fi

install -d -m700 "$base"
exec 9>>"$base/lock"
flock -n 9 || dur 'yayın sürüyor, bitince yeniden deneyin'
[[ ! -e "$base/pending" ]] || dur 'yarım kalan yayın var'

if [[ "$mode" == undo ]]; then
  [[ -f "$base/release.py.previous" && -f "$base/installed.previous" ]] || dur 'önceki araç kaydı yok'
  old=$(cat "$base/installed.previous")
  now=$(sum < "$base/release.py")
  # Second value: an undo that stopped halfway.
  [[ $(cat "$base/installed") == "$1" ]] || dur 'kurulu commit farklı'
  [[ "$now" == "$(of "$1")" || "$now" == "$(of "$old")" ]] || dur 'kurulu araç commit ile eşleşmiyor'
  [[ $(sum < "$base/release.py.previous") == "$(of "$old")" ]] || dur 'önceki araç commit ile eşleşmiyor'
  install -m700 "$base/release.py.previous" "$base/release.py.new"
  mv "$base/release.py.new" "$base/release.py"
  mv "$base/installed.previous" "$base/installed"
  rm -f "$base/release.py.previous"
  echo "KASA_ARACI_GERI_ALINDI $old"
  exit 0
fi

new=$(of "$1")
if [[ -e "$base/release.py" ]]; then
  old=$(cat "$base/installed")
  [[ "$old" =~ ^[0-9a-f]{40}$|^[0-9a-f]{7,39}$ ]] || dur 'kurulu commit okunamadı'
  now=$(sum < "$base/release.py")
  # Second value: an upgrade that stopped between the two renames below.
  [[ "$now" == "$(of "$old")" || "$now" == "$new" ]] || dur 'kurulu araç kaydındaki commit ile eşleşmiyor'
fi
tmp=$(mktemp "$base/check.XXXXXX")
trap 'rm -f "$tmp"' EXIT
git show "$1:deploy/kasa-release/release.py" > "$tmp"
python3 -IB "$tmp" check
if [[ -n "${old:-}" && "$old" != "$1" ]]; then
  git show "$old:deploy/kasa-release/release.py" > "$base/release.py.previous"
  printf '%s\n' "$old" > "$base/installed.previous"
fi
# Each rename is atomic. The timer cannot run between them: this shell holds its lock.
printf '%s\n' "$1" > "$base/installed.new"
install -m700 "$tmp" "$base/release.py.new"
mv "$base/release.py.new" "$base/release.py"
mv "$base/installed.new" "$base/installed"
cat >/etc/systemd/system/kasa-release.service <<'UNIT'
[Unit]
Description=Approved release for kasa.justgida.com
Requires=docker.service
After=network-online.target docker.service
[Service]
Type=oneshot
WorkingDirectory=/opt/isletmekontrol
ExecStart=/usr/bin/python3 -IB /var/lib/kasa-release/release.py poll
TimeoutStartSec=120min
UMask=0077
Nice=10
UNIT
cat >/etc/systemd/system/kasa-release.timer <<'UNIT'
[Unit]
Description=Check for approved kasa releases
[Timer]
OnActiveSec=30s
OnUnitInactiveSec=3min
AccuracySec=10s
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now kasa-release.timer
systemctl is-active kasa-release.timer
echo KASA_OTOMASYON_KURULDU
