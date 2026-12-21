# Salon, kampanya, ödeme: Kardo karşılaştırması (salon ekibi)

Kaynak inceleme notları: `docs/kardo-ustunluk/salon-kardo-inceleme.md` (yalnız bakarak yapıldı; Kardo'da hiçbir şey değiştirilmedi, kişisel/ticari veri yazılmadı). Bizim taraf `kardo/ustunluk` dalı üzerinden kod okunarak kıyaslandı.

Genel sonuç: bu alanın büyük kısmı daha önceki turlarda Kardo'nun önüne geçmiş durumda (kroki düzenleyici, renk eşikleri, promosyon motoru, ödeme yöntemi bayrakları, personel puanı). Kardo'nun açıkça daha iyi olduğu tek yer panelin paket servis adres defteriydi. Bu turda o kapatıldı.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Bölümler / Masalar (`/venue/sections`) | Izgara yerleşim düzenleyici, aksesuar paleti, POS'ta yerleşim modu, toplu masa ekleme, ızgara boyutu hazır seçenekleri, canlı Boş/Dolu rozeti | Hepsi var: `FloorDesigner.tsx` (sürükle, klavye, geri al, döndür, çoğalt, aksesuarlar), `showPlan`, toplu ekleme, `GRID_PRESETS` ve serbest boyut, Boş/Dolu/Temizlenecek. Ek olarak kapasite, şekil, sürüm çakışması koruması ve arşiv geri alma var | Değişiklik gerekmedi | Biz |
| Masa Renkleri (`/pos-settings/table-color-timers`) | Dakika eşiğine göre çok kademeli renk | Var: `ColorRulesEditor.tsx`. İşletme varsayılanı ve bölüme özel geçersiz kılma, 0/30/60/120 dk önizleme | Değişiklik gerekmedi | Biz |
| Kampanyalar (`/campaigns/pos-campaigns`) | Birincil/ikincil ürün-kategori koşulu, gece yarısını aşan günlük pencere | Var: `PosPromotion` (tetikleyici ürün/kategori + adet, kapsam, al-öde, koşul kuralları 1–20, `inSlot` ile gece yarısı aşımı). Ek olarak en az tutar, öncelik, birleşebilirlik, kanal, şube, kupon, kullanım sınırı, sepet simülatörü ve kullanım/ciro etkisi var | Değişiklik gerekmedi | Biz |
| Happy Hour (`/discounts/happy-hours`) | Güne özel saat aralığı | Var: `schedule` (gün başına saat), `kind: HAPPY_HOUR`, satış yoğunluğu ısı haritası | Değişiklik gerekmedi | Biz |
| Süreli İndirimler (`/discounts/timed-discounts`) | Tek seferlik tarih-saat penceresi | Var: `kind: TIMED`, `startsAt`/`endsAt` | Değişiklik gerekmedi | Biz |
| İndirim Türleri (`/pos-settings/discount-types`) | Yüzde / sabit tutar hazır indirim, arşivi göster | Var: `OpsLists.tsx`. Ek olarak azami tutar, not zorunluluğu, izinli roller, satır/adisyon kapsamı, onay kuralları, rol limitleri var | Değişiklik gerekmedi | Biz |
| Ödeme Yöntemleri (`/pos-settings/payment-methods`) | ÖKC tip eşlemesi, rapor grubu, fiş yazdır, çekmece aç, para üstü, entegrasyonsuz kapatma, Sistem/Sadakat rozeti, sürükle sıralama, arşiv | Var: `PosPaymentMethodsPage.tsx` (`terminalType`, `kind` ile rapor grubu, gün sonu satırı eşlemesi, tüm bayraklar, Sistem rozeti, F-tuşu kısayolu, hızlı ödeme, bahşiş, sadakat izni) | Değişiklik gerekmedi | Biz |
| Paket Servis Adresleri (`/delivery-addresses`) | Düzenli tablo (müşteri, adres adı, adres, irtibat tel.), yeni müşteride **birden çok adres bloğu**, panel düzeninde yan pencere | Panelde satış ekranının kasiyer bileşeni (`AddressBook`) kullanılıyordu: düz HTML düğmeler, sütunsuz kart listesi, tarayıcının `confirm()` penceresiyle silme, yeni müşteriye tek seferde yalnız bir adres | Yeni panel bileşeni `apps/web/src/pages/pos/delivery/PanelAddressBook.tsx` (MUI). Her adres ayrı satırda, saklama tarihiyle birlikte; dar ekranda kart listesi; arama; tek pencerede birden çok adresle yeni müşteri; adres düzenleme (adres kimliğiyle); onay pencereli silme; XLSX indir/yükle; boş, yükleniyor ve hata durumları; 30 kayıt sınırı uyarısı; alan doğrulaması (sunucuyla aynı cep telefonu kuralı). `DeliveryPanel.tsx` "Adres defteri" bölümü bu bileşene bağlandı; satış ekranı `AddressBook` aynen kaldı. Test: `PanelAddressBook.test.tsx` | Biz (artık). Ek olarak arama, içe aktarma, konum, saklama süresi ve şifreli telefon var |
| Ön Tanımlı Notlar (`/pos-settings/pre-defined-notes`) | Tek alanlı not, arşivi göster | Var: `PosOptionsPage` "Hazır notlar". Ek olarak sürükle sıralama, A→Z sıralama ve geri alma, arşiv araması var | Değişiklik gerekmedi | Biz |
| Personel İndirimleri (`/staff-discounts` ve `/products/staff-points`) | Personelin kendi puan ekranı, ürün başına puan ve "alabilir mi" ayarı | Var: `MyStaffPointsPage` (`/me/staff-points`), `PosStaffPointsPage` (kategoriye toplu uygulama önizlemeli, değişiklik geçmişi), `PosStaffWalletsPage` (günlük puan, puan yükleme), telefondan onaylı personel alımı, tüketim raporu | Değişiklik gerekmedi | Biz |

Ortak desenler: Kardo'daki sayfa başı etkileşimli rehber, breadcrumb ve ⌘K aramasıyla ilgilenmedik; bunlar kabuk ekibinin alanı.

## Yapılmayanlar

- **Paket teslimat bölgesi ve bölge ücreti:** Kardo'da da yok, bu yüzden bu turun kapsamı dışında bırakıldı.
- **Adres defterinde 30 kayıttan fazlası için sayfalama:** sunucu araması (`customers()` içinde `slice(0, 30)`) satış ekranıyla ortak. Yanıt biçimini değiştirmek kasiyer ekranını etkileyeceği için dokunulmadı. Panel 30 kayıtta uyarı gösterip arama ya da XLSX'e yönlendiriyor. Kardo'da sayfalama da arama da yok.
- **Müşteri kartının adını, tipini ya da telefonunu düzenlemek:** sunucuda yalnız aynı telefonla yeniden kayıt yoluyla mümkün. Düzenleme penceresinde bu alanlar bilerek kilitli; telefon değişince yeni kart oluşurdu. Kardo'da da müşteri düzenleme bu sayfada adres düzeyinde.
- **Etkileşimli sayfa rehberleri:** kabuk ekibinin alanı.

## Sınama

- `npx vitest run src/pages/pos/delivery/PanelAddressBook.test.tsx`: 9/9 geçti (liste, boş durum, çoklu adresle kayıt, telefon doğrulaması, adres kimliğiyle düzenleme, onaylı silme, XLSX indir, kural birimleri).
- `npx vitest run src/pages/pos/delivery/`: 11 dosya, 258 test geçti. Bu, yeni dosya eklenmeden önceki gerileme koşusudur; mevcut `AddressBook` testleri dahil.
- `apps/api`: `npx tsc --noEmit -p tsconfig.json` temiz. API kodunda değişiklik yok.
- `apps/web`: `npx tsc --noEmit -p tsconfig.json` temiz (ilk koşudaki iki tip hatası düzeltildikten sonra yeniden koşuldu). Yeni test dosyası düzeltmeden sonra yine 9/9 geçti.
- Veritabanlı API testi koşulmadı; API ve göç değişikliği yok. 20270301102000–999 aralığından göç kullanılmadı.

## Bizde zaten daha iyi olanlar (kısa)

- Masa: kapasite, şekil (dikdörtgen/daire), döndürme, klavyeyle düzenleme, geri al, sürüm çakışması koruması, arşivden geri alma, açık adisyonlu bölümü arşivleme engeli, Temizlenecek durumu.
- Renk eşikleri: bölüme özel kural ve önizleme.
- Promosyon: en az tutar, öncelik, birleşebilirlik, kanal, şube, müşteri zorunluluğu, kupon, kullanım sınırı, sabit fiyat, al-öde, koşul kuralları, simülatör, kullanım ve ciro etkisi, takvim. Kardo'nun liste saatlerini ham biçimde göstermesi hatası bizde yok.
- İndirim türleri: tavan, not zorunluluğu, rol izni, onay ve limit kuralları.
- Ödeme yöntemleri: gün sonu satırı eşlemesi, kısayol tuşu, hızlı ödeme, bahşiş, yemek kartı sağlayıcısı, sadakat izni.
- Adresler: şifreli telefon, saklama süresi, konum, arama, XLSX içe aktarma, son siparişi tekrarlama (kasada).
- Notlar: A→Z sıralama ve geri alma, arşiv araması.
- Personel puanı: kategoriye toplu uygulama önizlemesi, değişiklik geçmişi, telefondan onay, tüketim raporu.
