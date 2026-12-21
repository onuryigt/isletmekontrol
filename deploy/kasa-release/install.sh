#!/bin/bash
# Deploy only this reviewed controller. Never execute installer code from an approval ref.
set -euo pipefail
umask 077
cd /opt/isletmekontrol
[[ $(id -u) == 0 && "$1" =~ ^[0-9a-f]{40}$ ]]
[[ $(git rev-parse --verify "$1^{commit}") == "$1" ]]
base=/var/lib/kasa-release
[[ ! -L "$base" ]]
install -d -m700 "$base"
exec 9>"$base/lock"
flock -n 9
[[ ! -e "$base/pending" ]]
tmp=$(mktemp "$base/check.XXXXXX")
trap 'rm -f "$tmp"' EXIT
git show "$1:deploy/kasa-release/release.py" > "$tmp"
python3 -IB "$tmp" check
if [[ ${2:-check} == check ]]; then exit 0; fi
[[ "$2" == install ]]
install -m700 "$tmp" "$base/release.py.new"
mv "$base/release.py.new" "$base/release.py"
echo "$1" > "$base/installed"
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
