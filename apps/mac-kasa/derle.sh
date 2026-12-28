#!/bin/bash
# İki Mac uygulamasını derler ve .dmg yapar. Apple Silicon Mac'te, depo kökünde
# "npm ci" ve derlemeden (npm run build) sonra koşar:
#   bash apps/mac-kasa/derle.sh <çıktı klasörü>
set -euo pipefail
cikti="$1"; mkdir -p "$cikti"; cikti="$(cd "$cikti" && pwd)"
ben=apps/mac-kasa
[ "$(uname -sm)" = "Darwin arm64" ] || { echo 'Apple Silicon Mac gerekir.'; exit 1; }
surum="$(node -p 'require("./apps/mac-kasa/surum.json").surum')"
is="$(mktemp -d)"; trap 'rm -rf "$is"' EXIT

simge() { # <png> <icns>
  local s="$is/s.iconset"; rm -rf "$s"; mkdir "$s"
  for b in 16 32 128 256 512; do
    sips -z $b $b "$1" --out "$s/icon_${b}x${b}.png" >/dev/null
    sips -z $((b*2)) $((b*2)) "$1" --out "$s/icon_${b}x${b}@2x.png" >/dev/null
  done
  iconutil -c icns "$s" -o "$2"
}
uygulama() { # <dosya adı> <görünen ad> <kimlik> <ikili> <simge> <kaynak…>
  local app="$is/$1.app" ad="$2" kimlik="$3" ikili="$4" png="$5"; shift 5
  mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
  swiftc -O -swift-version 5 -target arm64-apple-macos12.0 -o "$app/Contents/MacOS/$ikili" "$@"
  simge "$png" "$app/Contents/Resources/Simge.icns"
  cat > "$app/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>$ad</string><key>CFBundleDisplayName</key><string>$ad</string>
<key>CFBundleIdentifier</key><string>$kimlik</string><key>CFBundleExecutable</key><string>$ikili</string>
<key>CFBundleIconFile</key><string>Simge</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$surum</string><key>CFBundleVersion</key><string>$surum</string>
<key>CFBundleDevelopmentRegion</key><string>tr</string><key>CFBundleLocalizations</key><array><string>tr</string></array>
<key>LSMinimumSystemVersion</key><string>12.0</string><key>NSHighResolutionCapable</key><true/>
<key>NSLocalNetworkUsageDescription</key><string>Aynı ağdaki fiş yazıcılarına baskı göndermek için.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
P
}
paket() { # <dosya adı> <dmg adı> <okuma metni>
  local d="$is/dmg"; rm -rf "$d"; mkdir "$d"
  # İç ikililer önce: imzası olmayan ya da taşınınca bozulan her Mach-O yerel imza alır.
  find "$is/$1.app/Contents/Resources" -type f \( -perm +111 -o -name '*.dylib' -o -name '*.node' -o -name '*.so' \) -print0 | while IFS= read -r -d '' f; do
    if file -b "$f" | grep -q Mach-O && ! codesign -v "$f" 2>/dev/null; then codesign -f -s - "$f"; fi
  done
  codesign -f -s - "$is/$1.app"
  codesign --verify --deep --strict "$is/$1.app"
  mv "$is/$1.app" "$d/"; ln -s /Applications "$d/Applications"
  cp "$3" "$d/Once Beni Oku.txt"
  hdiutil create -quiet -volname "$2" -srcfolder "$d" -fs HFS+ -format ULMO -ov "$cikti/$2.dmg"
}

uygulama "Sanal Yazici" "Sanal Yazıcı" com.roofpos.sanalyazici SanalYazici $ben/sanal-yazici/simge.png $ben/sanal-yazici/*.swift
paket "Sanal Yazici" Sanal-Yazici $ben/OKU-sanal-yazici.txt

uygulama "Roof POS" "Roof POS" com.roofpos.kasa RoofPOS apps/web/public/icons/icon-512.png $ben/roofpos/*.swift
kaynak="$is/Roof POS.app/Contents/Resources/sunucu"
pg=@embedded-postgres/darwin-arm64; pgsurum=16.16.0-beta.19
mkdir "$is/pg"
(cd "$is/pg"
 curl -fsSL "https://registry.npmjs.org/$pg/-/darwin-arm64-$pgsurum.tgz" -o pg.tgz
 [ "$(openssl dgst -sha512 -binary pg.tgz | base64 | tr -d '\n')" = '+GTjq2LGBQxnqcvpudv9RlqEVZHVNzThUWwcrNy4EslucHQAO7DVr6MWKHl28rpczZZnSsf0gHqIMAbJEMTKhw==' ]
 tar -xzf pg.tgz)
node $ben/araclar/sunucu-hazirla.mjs "$kaynak" "$is/pg/package"
nsurum=node-v22.22.0-darwin-arm64
(cd "$is"
 curl -fsSL "https://nodejs.org/dist/v22.22.0/$nsurum.tar.gz" -o node.tgz
 echo "5ed4db0fcf1eaf84d91ad12462631d73bf4576c1377e192d222e48026a902640  node.tgz" | shasum -a 256 --check
 tar -xzf node.tgz "$nsurum/bin/node" "$nsurum/LICENSE")
cp "$is/$nsurum/bin/node" "$kaynak/node"; cp "$is/$nsurum/LICENSE" "$kaynak/node-LICENSE.txt"
cp "$is/pg/package/LICENSE.md" "$kaynak/postgres/LICENSE.md"
paket "Roof POS" Roof-POS $ben/OKU-roofpos.txt
(cd "$cikti" && shasum -a 256 *.dmg | tee SHA256.txt; ls -lh)
