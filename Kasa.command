#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")"
if [ "${IK_LOCAL_ENV:-}" != "clean" ]; then
  exec /usr/bin/env -i IK_LOCAL_ENV=clean HOME="$HOME" USER="${USER:-}" TMPDIR="${TMPDIR:-/tmp}" PATH=/usr/bin:/bin:/usr/sbin:/sbin LANG=en_US.UTF-8 /bin/bash ./Kasa.command "$@"
fi
if [ -d Uygulama ]; then cd Uygulama; fi
trap 'echo "Başlatılamadı. Yukarıdaki hatayı inceleyin. Çıkmak için Enter tuşuna basın."; read -r line || true' ERR
if [ "$(uname -s)" != Darwin ]; then echo 'Bu dosya macOS içindir.'; exit 1; fi
case "$(uname -m)" in
  arm64) machine=arm64; pg_hash=sha512-+GTjq2LGBQxnqcvpudv9RlqEVZHVNzThUWwcrNy4EslucHQAO7DVr6MWKHl28rpczZZnSsf0gHqIMAbJEMTKhw==; sha=5ed4db0fcf1eaf84d91ad12462631d73bf4576c1377e192d222e48026a902640 ;;
  x86_64) machine=x64; pg_hash=sha512-LQrE7tMRfnoDLVRytpG31ExH6HeOYpbeujH/2f6TVoph/3fZdHlFrwJefjxHWDQNJmHob8/vRkpy/uxPQ3NKXA==; sha=5ea50c9d6dea3dfa3abb66b2656f7a4e1c8cef23432b558d45fb538c7b5dedce ;;
  *) echo 'İşlemci desteklenmiyor.'; exit 1 ;;
esac
export POS_DEMO=local POS_MAC_DEMO=1 NODE_ENV=development
base="$PWD/.kasa"
node_folder=node-v22.22.0-darwin-$machine
mkdir -p "$base"
export NPM_CONFIG_USERCONFIG="$base/npmrc" CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1
# The two launchers share the Node runtime and npm dependencies.
lock="$base/setup.lock"
if [ -f "$lock" ]; then
  pid=$(cat "$lock")
  if [[ "$pid" =~ ^[0-9]+$ ]] && ! kill -0 "$pid" 2>/dev/null; then
    rm -f "$lock"
  fi
fi
if ! (set -C; echo "$$" > "$lock") 2>/dev/null; then
  echo 'Kurulum başka bir pencerede çalışıyor. Tamamlanınca yeniden açın.'
  exit 1
fi
trap 'rm -f "$lock"' EXIT
if [ ! -f "$base/$node_folder/kuruldu" ]; then
  echo "Mac için Node.js indiriliyor. Bu adım ilk çalıştırmada internet gerektirir."
  curl --fail --show-error --location --proto '=https' --proto-redir '=https' --retry 2 "https://nodejs.org/dist/v22.22.0/$node_folder.tar.gz" -o "$base/node.tar.gz"
  printf '%s  %s\n' "$sha" "$base/node.tar.gz" | shasum -a 256 --check
  tar -xzf "$base/node.tar.gz" -C "$base"
  touch "$base/$node_folder/kuruldu"
fi
export PATH="$base/$node_folder/bin:$PATH"
if [ ! -f "$base/ready-$machine" ] || [ ! -d node_modules/.prisma/client ] || [ ! -x "$base/node_modules/@embedded-postgres/darwin-$machine/native/bin/pg_ctl" ]; then
  echo 'Bağımlılıklar ve PostgreSQL hazırlanıyor. İlk kurulum birkaç dakika sürebilir.'
  npm ci --ignore-scripts --no-audit --no-fund --include=dev --include=optional
  pg="@embedded-postgres/darwin-$machine"
  version=16.16.0-beta.19
  printf '{"private":true,"dependencies":{"%s":"%s"}}\n' "$pg" "$version" > "$base/package.json"
  cat > "$base/package-lock.json" <<EOF
{"lockfileVersion":3,"packages":{"":{"dependencies":{"$pg":"$version"}},"node_modules/$pg":{"version":"$version","resolved":"https://registry.npmjs.org/$pg/-/darwin-$machine-$version.tgz","integrity":"$pg_hash","cpu":["$machine"],"os":["darwin"]}}}
EOF
  npm ci --prefix "$base" --ignore-scripts --no-audit --no-fund
  npm run prisma:generate -w apps/api
  if [ ! -f apps/api/dist/main.js ] || [ ! -f apps/web/dist/index.html ]; then
    if [ -d apps/api/src ]; then VITE_POS_DEMO=1 npm run build
    else echo 'Deneme paketi eksik. ZIP dosyasının tamamını boş bir klasöre açın.'; exit 1; fi
  fi
  touch "$base/ready-$machine"
fi
rm -f "$lock"
trap - EXIT
if [ "${1:-}" = "--firma" ]; then
  node scripts/pos-mac.mjs --firma
else
  node scripts/pos-mac.mjs
fi
