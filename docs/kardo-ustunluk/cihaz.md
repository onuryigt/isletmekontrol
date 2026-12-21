# Kardo üstünlük turu: cihaz ekibi raporu

Dal: `kardo/u-cihaz` (temel: `kardo/ustunluk`). Göç aralığı 20270301103000–20270301103999, kullanılan: `20270301103000_pos_board_look`.

Kardo'nun altı sayfası yalnız okunarak incelendi (hiçbir kayıt, silme, gönderme, anahtar üretme yapılmadı; diyaloglar İptal/Esc ile kapatıldı). Notlarda kişisel ya da ticari veri yok; yalnız alanlar ve akış.

İnceleme, koordinatörün "seçenek kartı, radyo, anahtar ve açılır liste seçeneğine de tıklanmaz" ek kuralından önce bitti. Sonra Kardo bir daha açılmadı. Alt ekip kurulmadı, bu yüzden kuralın iletileceği kimse yok.

## Karşılaştırma

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Numaratör (`/pos-settings/order-status-boards`) | Panoya özel renkler (zemin/ana/vurgu) ve "logodan renk öner" | Yalnız 6 hazır tema | Özel zemin/yazı/"hazır" renkleri; logodan renk önerisi tarayıcıda yapılır (görsel sunucuya yüklenmez); sunucu ve form, TV uzaktan okunsun diye en az 3:1 karşıtlık ister, okunmayan çifti kaydettirmez. `apps/api/src/pos/kitchen/board-look.ts`, `apps/web/src/lib/boardLook.ts`, `apps/web/src/pages/panel/pos/receipts/PosBoardsPage.tsx` | Biz (karşıtlık denetimi + öneri her zaman okunur palet verir) |
| Numaratör | TV'de logo | Yok | "İşletme logosunu göster": işletmenin mevcut logosu kullanılır, ayrı yükleme yok. Açık TV ucu `GET /pos/board/:key/logo` (kapalıysa/logo yoksa 204, anahtar yanlışsa 404; dosya türü ve boyutu yeniden denetlenir). `kitchen.controller.ts`, `boards.service.ts` (`logoKey`) | Biz (tek logo, her ekranda ayrı yükleme yok) |
| Numaratör | Ses türü seçimi + "Dinle" | Ses açık/kapalı, tek zil | 4 ses (Zil, Çan, Kısa ding, Üç kısa bip) + Dinle; TV seçilen sesi çalar; paket şeridine düşen sipariş de ses çıkarır. `boardLook.ts` (`playBoardSound`), `BoardPage.tsx` | Eşit/biz |
| Numaratör | Masalı siparişte masa adı | Yok | "Masa adını göster": yalnız masalı siparişte numaranın yanında. `board.ts` (`showTables`) | Eşit |
| Numaratör | Sipariş türü rozetleri (aç/kapa, etiket, renk, konum) | Yok | Gel-al / Masalı / Paket / Kiosk için aç-kapa, etiket (≤20), renk; konum: hiçbiri / tüm sütunlar / yalnız "Hazır". `board-look.ts` (`parseBadges`), `BoardView.tsx` | Biz (kiosk rozeti de var) |
| Numaratör | Paket siparişler için ayrı şerit | Paket siparişler diğerleriyle karışık | Üç kip: aynı sütunlarda / hazır olunca ayrı "kuryeye hazır" şeridi / gösterme. `board.ts` (`deliveryMode`) | Eşit |
| Numaratör | — | — | Kardo'da olmayan: formda canlı önizleme (TV ile aynı bileşen, örnek numaralarla). `apps/web/src/pages/pos/board/BoardView.tsx` | Biz |
| Cihazlar (`/pos-settings/devices`) | 8 haneli etkinleştirme kodu ile ekleme | Etkinleştirme + eşleme kodu, PIN, köprü terminali, son görülme | Değişiklik yok | Biz |
| Yazıcılar (`/pos-settings/printers`) | Sürükle sırala, arşiv, varsayılan rozeti | Hepsi var + deneme çıktısı, yedek yazıcı, kopya, çekmece, köprü, şubeye taşıma, baskı kuyruğu | Değişiklik yok | Biz |
| Fiş şablonları (`/pos-settings/receipt-templates`) | Bölüm sürükleme, alan bazlı kalın/boyut/ayraç, canlı önizleme, varsayılana dön | Hepsi var + ters baskı, hizalama, satır boşluğu, şubeye özel şablon, sürüm geçmişi/geri dönüş, deneme yazıcısı, "son adisyon" ile önizleme | Değişiklik yok | Biz |
| Ödeme ekranı slaytları (`/pos-settings/pay-screen-sliders`) | Görsel 2 MB / video 25 MB, süre, sıralama | Aynı sınırlar + başlangıç/bitiş tarihi, ürün kartı slaytı, şube seçimi | Değişiklik yok | Biz |
| İşlem talepleri (`/pos-action-requests`) | Durum/işlem/talep eden/tarih süzgeci, panelden onay-ret | Aynı süzgeçler + onaylayan ve şube süzgeci, istatistik, ortanca karar süresi, şüpheli işaretleri, canlı karar sayfası ve SMS | Değişiklik yok | Biz |

Kapanan: 6 madde (numaratörde 6 eksik). Açık: 1 madde (aşağıda).

## Yapılmayanlar

- **Her numaratör için ayrı logo yükleme** (Kardo'da pano başına PNG/JPG/WEBP ≤1 MB): yapılmadı, nedeni: işletmenin panelde zaten tek bir logosu var; ekran başına ayrı dosya tutmak depolama, yetki ve temizlik yükü getirir, kazancı küçük. Ekranda işletme logosu gösteriliyor; ayrı logo ihtiyacı çıkarsa `pos_order_boards`'a dosya anahtarı eklenerek genişletilebilir.
- **"Rehber · N dk" düğmesi** (her Kardo sayfasında kısa video rehber): yapılmadı, nedeni: içerik (video) üretimi kod işi değil; sayfalarımızda yerinde açıklama metinleri var.
- Windows şube uygulaması (`apps/windows-branch`): kural gereği dokunulmadı.

## Kararlar

- Yeni tablo yok; `pos_order_boards`'a yalnız sütun eklendi (RLS politikası ve yetkiler tablo düzeyinde, değişmedi). `sound_kind` ve `delivery_mode` için CHECK kısıtı var.
- Saklanan renk/rozet bozuksa TV çökmez, varsayılana döner (`colorsOf`, `badgesOf`).
- Eski TV istemcileri bozulmaz: yeni alanlar isteğe bağlı; `delivery` sütunu yalnız şerit kipinde gelir.
- Ortak `ring()` (mutfak ekranı) değiştirilmedi; numaratör sesi ayrı modülde.

## Sınama

Hepsi `agir.sh` sırasıyla, `kardo/u-cihaz` çalışma kopyasında çalıştırıldı.

| Komut | Sonuç |
|---|---|
| `(cd apps/api && npx tsc --noEmit -p tsconfig.json)` | Temiz |
| `(cd apps/api && npx jest --selectProjects unit --runTestsByPath src/pos/kitchen/board.spec.ts src/pos/kitchen/board-look.spec.ts src/pos/qr/cart.spec.ts)` | 3 dosya, 20 test geçti |
| `PG_PORT=54403 npm run test:local -w apps/api -- --selectProjects db --runTestsByPath test/pos-board-look.e2e-spec.ts test/pos-board.e2e-spec.ts` | 2 dosya, 7 test geçti (yeni görünüm testi + mevcut numaratör testi, geriye uyum) |
| `(cd apps/web && npx tsc --noEmit -p tsconfig.json)` | Temiz |
| `(cd apps/web && npx vitest run src/lib/boardLook.test.ts src/pages/pos/board/BoardView.test.tsx src/pages/panel/pos/receipts/PosBoardsPage.test.tsx src/pages/pos/kds/pos6.test.tsx)` | 4 dosya, 42 test geçti (ilk koşuda panel testinde bir seçici hatası: anahtar "switch" rolüyle aranacakmış; test düzeltildi, dosya yeniden koşturuldu: 2/2) |

## Bizde zaten daha iyi olanlar

- **Cihazlar:** etkinleştirme ve eşleme kodu, terminal PIN'i, köprü terminali, son görülme.
- **Yazıcılar:** deneme çıktısı, yedek yazıcıya devir, kopya sayısı, çekmece açma, köprü üzerinden yazdırma, mutfak istasyonu bağlama, şubeye taşıma, baskı kuyruğu ve hata kodları.
- **Fiş şablonları:** şubeye özel şablon, kopyalama, sürüm geçmişi ve geri dönüş, ters baskı/hizalama/boşluk, deneme yazıcısına gönderme, son gerçek adisyonla önizleme, kaydedilmemiş değişiklik uyarısı.
- **Ödeme ekranı slaytları:** başlangıç/bitiş tarihli yayın, ürün kartı slaytı, şube seçimi.
- **İşlem talepleri (uzaktan onay):** onaylayan ve şube süzgeci, istatistik ve ortanca karar süresi, şüpheli işaretleri, canlı karar sayfası (anlık akış + SMS).
