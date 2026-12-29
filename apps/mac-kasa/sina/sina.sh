#!/bin/bash
# Derlenen .dmg'leri gerçek Mac'te kurar, açar, panelden yazıcı ekleyip satış yapar, PDF'leri denetler.
#   bash apps/mac-kasa/sina/sina.sh <dmg klasörü> <kanıt klasörü>
set -euo pipefail
dmg="$1"; kanit="$2"; mkdir -p "$kanit"; ben=apps/mac-kasa/sina
veri="$HOME/Library/Application Support/Roof POS"; pdfler="$HOME/Sanal Yazıcı"
# Düşerse neden günlükte görünür: kayıtların sonu ve küçültülmüş ekran görüntüleri (deneme verisi).
nedeni() {
  tail -n 40 "$veri"/yazdirma/*/kopru.log "$veri/deneme/.kasa/kasa.log" || true
  goster ekran-kasa ekran-son; }
goster() {
  local g; for g in "$@"; do
    sips -s format jpeg -s formatOptions 45 -Z 1000 "$kanit/$g.png" --out "/tmp/$g.jpg" >/dev/null 2>&1 && echo "GORUNTU $g $(base64 -i "/tmp/$g.jpg" | tr -d '\n')" || true
  done; }
topla() { local kod=$?; cp "$veri/deneme/.kasa/kasa.log" "$veri/deneme/.kasa/postgres.log" "$veri"/yazdirma/*/kopru.log "$kanit/" 2>/dev/null || true; screencapture -x "$kanit/ekran-son.png" || true; [ $kod -eq 0 ] || nedeni; }
trap topla EXIT
bekle() { # <saniye> <komut…>
  local n=$1; shift; for ((i=0;i<n;i++)); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done; echo "Süre doldu: $*"; return 1; }
for a in Roof-POS Sanal-Yazici; do
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "/tmp/$a" "$dmg/$a.dmg"
  cp -R "/tmp/$a/"*.app /Applications/; hdiutil detach -quiet "/tmp/$a"
done
codesign --verify --deep --strict "/Applications/Roof POS.app"
# Menü bağlantısındaki görselleri küçülten kitaplık paketteki Node ile çalışıyor.
(cd "/Applications/Roof POS.app/Contents/Resources/sunucu/apps/api" && ../../node -e "const s=require('sharp');s({create:{width:9,height:9,channels:3,background:'red'}}).webp().toBuffer().then(b=>s(b).jpeg().toBuffer()).then(b=>console.log('SHARP_TAMAM',b.length))")

# Türkçe, büyük yazı, ters bant, QR ve barkod içeren deneme sayfası.
node --input-type=module -e "import{encodeDocument,testPage}from'./apps/kasa-ajani/src/yazdirma/escpos.js';import{writeFileSync}from'node:fs';writeFileSync('/tmp/d.bin',encodeDocument(testPage('Mutfak',48),{columns:48}))"
"/Applications/Sanal Yazici.app/Contents/MacOS/SanalYazici" --cevir /tmp/d.bin "$kanit/deneme-sayfasi.pdf"
swift $ben/metin.swift "$kanit/deneme-sayfasi.pdf" | tee "$kanit/deneme-sayfasi.txt"
grep -q 'ğĞ üÜ şŞ ıİ öÖ çÇ' "$kanit/deneme-sayfasi.txt"

yaz='[{"id":"a","ad":"Kasa","kapi":9100,"kagit":80},{"id":"b","ad":"Mutfak","kapi":9101,"kagit":80},{"id":"c","ad":"Bar","kapi":9102,"kagit":58}]'
defaults write com.roofpos.sanalyazici yazicilar -data "$(printf %s "$yaz" | xxd -p | tr -d '\n')"
open -a "/Applications/Sanal Yazici.app"
open -a "/Applications/Roof POS.app"; sleep 4; screencapture -x "$kanit/ekran-secim.png" || true
osascript -e 'tell application "Roof POS" to quit'; bekle 20 bash -c '! pgrep -x RoofPOS'
defaults write com.roofpos.kasa bicim deneme
bas=$SECONDS; open -a "/Applications/Roof POS.app"
bekle 240 curl -fs http://127.0.0.1:34190/api/health; echo "İlk açılış: $((SECONDS-bas)) sn"
bekle 30 test -s "$veri/deneme/.kasa/deneme.json"; sleep 6
screencapture -x "$kanit/ekran-kasa.png" || true
HESAP="$veri/deneme/.kasa/deneme.json" GORUNTU="$kanit" node $ben/satis.cjs
sleep 3; screencapture -x "$kanit/ekran-satis.png" || true
osascript -e 'tell application "Sanal Yazici" to activate' || true; sleep 1; screencapture -x "$kanit/ekran-sanal-yazici.png" || true
cp -R "$pdfler" "$kanit/pdf"
find "$pdfler" -name '*.pdf' -print0 | sort -z | xargs -0 swift $ben/metin.swift | tee "$kanit/pdf.txt"
yaziyor() { swift $ben/metin.swift "$pdfler/$1"/*.pdf > /tmp/yazi.txt; grep -q "$2" /tmp/yazi.txt || { echo "$1 PDF'lerinde yok: $2"; return 1; }; }
yaziyor Mutfak 'Izgara köfte'; yaziyor Bar Latte; yaziyor Kasa '415,00'
[ "$(ls "$pdfler/Mutfak" | wc -l)" -eq 1 ] && [ "$(ls "$pdfler/Bar" | wc -l)" -eq 1 ]

# Kapanınca hiçbir süreç kalmaz; yeniden açılınca veriler durur.
osascript -e 'tell application "Roof POS" to quit'; bekle 30 bash -c '! pgrep -x RoofPOS'
if pgrep -fl 'Roof POS.app'; then echo 'Kapanmayan süreç var.'; exit 1; fi
once=$(shasum "$veri/deneme/.kasa/deneme.json")
bas=$SECONDS; open -a "/Applications/Roof POS.app"; bekle 90 curl -fs http://127.0.0.1:34190/api/health; echo "İkinci açılış: $((SECONDS-bas)) sn"
[ "$once" = "$(shasum "$veri/deneme/.kasa/deneme.json")" ]
sleep 20; grep -c 'Köprü panele bağlandı' "$veri"/yazdirma/*/kopru.log
[ "$(ls "$pdfler/Mutfak" | wc -l)" -eq 1 ]

# Sıfırdan işletme: boş açılır; kayıttan ilk ödemeye kadar yürünür, kapanıp açılınca durur.
osascript -e 'tell application "Roof POS" to quit'; bekle 30 bash -c '! pgrep -x RoofPOS'
defaults write com.roofpos.kasa bicim yeni
open -a "/Applications/Roof POS.app"; bekle 240 curl -fs http://127.0.0.1:34193/api/health; sleep 8
screencapture -x "$kanit/ekran-yeni.png" || true
GORUNTU="$kanit" node $ben/kurulum.cjs
osascript -e 'tell application "Roof POS" to quit'; bekle 30 bash -c '! pgrep -x RoofPOS'
open -a "/Applications/Roof POS.app"; bekle 90 curl -fs http://127.0.0.1:34193/api/health
[ "$(curl -s -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"email":"sahip@example.invalid","password":"Deneme-12345"}' http://127.0.0.1:34193/api/auth/login)" = 200 ]

# Uygulama çökse bile sunucu ve veritabanı kendiliğinden kapanır.
pkill -9 -x RoofPOS; bekle 30 bash -c "! pgrep -f 'Roof POS.app'"

# roofpos.com: eşlenmemiş cihazda önce kayıt ve giriş gelir. Yalnız sayfa açılır, form gönderilmez.
defaults write com.roofpos.kasa bicim canli
open -a "/Applications/Roof POS.app"; sleep 10; screencapture -x "$kanit/ekran-karsilama.png" || true
tikla() { osascript -e "tell application \"System Events\" to tell process \"RoofPOS\" to click (first button of entire contents of window 1 whose name is \"$1\")" || echo "Tıklanamadı: $1"; }
tikla 'Kayıt ol'; sleep 8; screencapture -x "$kanit/ekran-kayit.png" || true
goster ekran-secim ekran-yeni ekran-sanal-yazici ekran-karsilama ekran-kayit
osascript -e 'tell application "Roof POS" to quit'; bekle 30 bash -c '! pgrep -x RoofPOS'
echo SINAMA_TAMAM
