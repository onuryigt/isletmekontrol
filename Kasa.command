#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")"
if [ -d Uygulama ]; then cd Uygulama; fi
trap 'echo "Başlatılamadı. Yukarıdaki hatayı inceleyin. Çıkmak için Enter tuşuna basın."; read -r line || true' ERR
if [ "$(uname -s)" != Darwin ]; then echo 'Bu dosya macOS içindir.'; exit 1; fi
case "$(uname -m)" in
  arm64) machine=arm64; sha=5ed4db0fcf1eaf84d91ad12462631d73bf4576c1377e192d222e48026a902640 ;;
  x86_64) machine=x64; sha=5ea50c9d6dea3dfa3abb66b2656f7a4e1c8cef23432b558d45fb538c7b5dedce ;;
  *) echo 'İşlemci desteklenmiyor.'; exit 1 ;;
esac
export POS_DEMO=local POS_MAC_DEMO=1 NODE_ENV=development
base="$PWD/.kasa"
node_folder=node-v22.22.0-darwin-$machine
mkdir -p "$base"
if [ ! -f "$base/$node_folder/kuruldu" ]; then
  echo "Mac için Node.js indiriliyor. Bu adım ilk çalıştırmada internet gerektirir."
  curl --fail --show-error --location --proto '=https' --proto-redir '=https' --retry 2 "https://nodejs.org/dist/v22.22.0/$node_folder.tar.gz" -o "$base/node.tar.gz"
  printf '%s  %s\n' "$sha" "$base/node.tar.gz" | shasum -a 256 --check
  tar -xzf "$base/node.tar.gz" -C "$base"
  touch "$base/$node_folder/kuruldu"
fi
export PATH="$base/$node_folder/bin:$PATH"
if [ ! -f "$base/ready-$machine" ] || [ ! -d node_modules/.prisma/client ]; then
  echo 'Bağımlılıklar ve PostgreSQL hazırlanıyor. İlk kurulum birkaç dakika sürebilir.'
  npm ci --no-audit --no-fund --include=dev
  npm install --no-audit --no-fund --prefix "$base" "@embedded-postgres/darwin-$machine@16.16.0-beta.19"
  npm run prisma:generate -w apps/api
  if [ ! -f apps/api/dist/main.js ] || [ ! -f apps/web/dist/index.html ]; then VITE_POS_DEMO=1 npm run build; fi
  touch "$base/ready-$machine"
fi
if [ "${1:-}" = "--firma" ]; then
  node scripts/pos-mac.mjs --firma
else
  node scripts/pos-mac.mjs
fi
