#!/bin/bash
set -euo pipefail
umask 077
cd /opt/isletmekontrol
target=/opt/isletmekontrol-test/pos-ci
[[ $(id -u) == 0 && -d /run/systemd/system && ! -L "$target" ]]
commit=$(git rev-parse --verify "$1^{commit}")
git merge-base --is-ancestor "$commit" FETCH_HEAD
install -d -m700 "$target"
for file in check.py update.py; do
  git show "$commit:deploy/pos-test/$file" > "$target/$file.new"
done
exec 9>"$target/lock"
flock -n 9
for file in check.py update.py; do mv "$target/$file.new" "$target/$file"; done
flock -u 9
python3 -B "$target/update.py" check
cat > /etc/systemd/system/pos-test.service <<'UNIT'
[Unit]
Description=POS test release after CI
After=network-online.target docker.service
Requires=docker.service

[Service]
Type=oneshot
WorkingDirectory=/opt/isletmekontrol
ExecStart=/usr/bin/python3 -B /opt/isletmekontrol-test/pos-ci/update.py poll
TimeoutStartSec=60min
UMask=0077
UNIT
cat > /etc/systemd/system/pos-test.timer <<'UNIT'
[Unit]
Description=Poll only approved POS test commits

[Timer]
OnActiveSec=30s
OnUnitInactiveSec=5min

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now pos-test.timer
systemctl is-active pos-test.timer
