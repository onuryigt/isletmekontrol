# d-pos2 — panel dili ikinci aşama raporu

Dal: `kardo/d-pos2` · Parça: `pos2` · Alan: `apps/web/src/pages/panel/pos/` kökte `PosPaymentMethodsPage.tsx` ve sonrası + `receipts/`, `complaints/`, `printers/`, `accounting/` (51 kaynak dosya, testler hariç).

## Sayılar

- Başlangıç: `i18n-denetim --dosya` 2527 sarılmamış metin (50 dosya).
- Bitiş: 0 sarılmamış metin (51 dosya; `richText.tsx` yeni).
- Parça: 2004 anahtar; `durum pos2` her dilde 0 eksik; `cevrilecek/pos2.json` yok; boş çeviri yok.
- Eksik (dil başına): en 0, de 0, fr 0, es 0, ru 0, ar 0.
- `origin/kardo/ustunluk` birleştirildi; birleşim alanıma yeni dosya ya da metin getirmedi.

## Testler

- `npx vitest run src/i18n`: 21/21 geçti (eksik 0, yer tutucu uyumsuzluğu 0, parçalar arası çelişki 0).
- `npx vitest run src/pages/panel/pos`: 58 dosya, 601 test. Toplu koşuda 600 geçti; düşen `posCatalogExtras.test.tsx` (d-pos1 alanı, yük altında 15 sn zaman aşımı) tek başına 22/22 geçiyor.
- Web `tsc --noEmit`: 0 hata.

## Yapılanlar

- Metinler `t()`/`tx()` ile sarıldı; modül sabitleri `tx()`, çizildikleri yerde `t(...)`.
- Bölünmüş cümleler tek anahtarda toplandı, yer tutucular anlamlı adlarla (`{tutar}`, `{tarih}`, `{n}`, `{kisi}` …).
- Kalın/bağlantılı parçalı cümleler için yeni yardımcı: `apps/web/src/pages/panel/pos/richText.tsx` (`richText`, `mark`, `translatedOptions`).
- `tr-TR` sabitleri `currentLocale()` ile etkin dile bağlandı. Bilerek korunanlar: arama/eşleştirme için `toLocaleLowerCase('tr-TR')` (ör. `SetupWizard` `keyOf`).
- Testlerin aradığı Türkçe metinler aynı kaldı (ör. "Fiş 42 için işaret: işaretle").
- Araç yalnız Türkçe harfli dizgileri saydığı için dosyalar ayrıca ASCII metin taraması ile elden geçirildi ("Kaydet", "Kapat", "Geri al", tablo başlıkları, `window.confirm` metinleri, şablon dizgileri).
- `lib/` sabitlerinin (ör. `PROMO_KINDS`, `PAYMENT_STATUS_TEXT`, `MATCH_TEXT`, `REPORT_TABS`, KitchenPanel `callKinds`/`types`) çizildiği yerlere `t(...)` eklendi; anahtarlar sahibinin (d-lib / d-pos1) parçasındadır.

## Ortak dosyalar

Dokunulmadı (`kabuk.ts`, başka parça, başka ekip dosyası yok). Yeni dosya: `richText.tsx` (alanımda).

## Emin olunmayan çeviriler

- Örnek CSV (ürün içe aktarma): başlık satırı ("Kategori;Alt kategori;…") altı dilde de Türkçe bırakıldı, birim değeri "adet"/"kg" korundu; içe aktarıcı başlıkları yalnız Türkçe/İngilizce tanıyor. Veri satırlarındaki ürün adları çevrili. İçe aktarıcıya fr/es/de/ru/ar başlık eşleri eklenmesi önerilir.
- "Geçerli bir fiyat girin. Örnek: 45,50" ve "(ör. 30 ya da 0,5)": en'de nokta ondalık yazıldı; fiyat alanı yerel ondalığı ayrıştırmıyorsa en metni yanıltabilir.
- " ürünü kaydet", " için fotoğraf kaydedildi." gibi parça anahtarlar: dil sırası parçadan düzeltilemedi (en/de kısmen doğal değil).
- "Market’te duraklatıldı", "Şube Market’ini aç": "Market" modül pazaryeri adı olarak bırakıldı; fr/es kabuk çevirisine (Épicerie/Supermercado) uyuldu, kabuk çevirisi yanlış olabilir.
- "Yeni kuveri yazdır": kuver ücreti/kişi sayısı belirsiz.
- "Al (X)" / "Öde (Y)": en/de "Collect/Kassieren" (kalan tutarı al) olarak, fr/es/ru/ar "X al Y öde" promosyonu olarak okundu — tutarsız; koda bakılıp birine çekilmeli.
- "Sıcak"/"Soğuk": en/de renk paleti (Warm/Cool), fr/es/ru/ar mutfak istasyonu türü (Chaud/Froid …). İkisi ayrı yerlerde ayrı anlamla geçiyor olabilir — bağlamlı anahtar gerek.
- "Expo": en/de/fr/es "Expo", ru/ar "Раздача"/"محطة التسليم".
- "Zemin", "Sık", "Az/Çok", "Tırnaklı", "Nokta vuruşlu", "Punto": tasarım/yazı tipi ayarı olarak çevrildi.
- Rusça sayılı ifadeler "Позиций: {n}" kalıbıyla yazıldı (çoğul biçimi için).
- Fransızcada : ; ? ! öncesi U+00A0 kullanıldı; kabuk düz boşluk kullanıyor.
- Almanca "mutfak fişi" = "Küchenbestellung" (Bon = adisyon ile çakışmasın diye).

## Bağlam gerek

| Anahtar | Dosya | Kastedilen anlam |
|---|---|---|
| İzin | PosPaymentReportsPage (sadakat kartları sütunu) | kampanya iletişim izni (rıza); fr/es/ru "yetki" yazdı, en/de "Consent" |
| İptal edilen / İptali onayla | PosPaymentReportsPage, PosPrintQueuePage | kalem iptali (durum) / yazdırma işi iptali |
| Puan / Toplam puan / {n} puan | PosStaffPointsPage, PosPaymentReportsPage | personel yemek puanı ve sadakat puanı |
| İşlem / İşlemler | PosSettingsPage, PosPreviewTab | ayar grubu / menü eylemleri |
| Açıklama | ComplaintsPage / PosStaffWalletsPage | şubenin şikâyete yazdığı açıklama / ödeme notu |
| Aktar / Aktarıldı | AccountingTransferPage / PosPrintQueuePage | muhasebe dışa aktarımı / yazdırma işinin başka yazıcıya aktarılması |
| Kalem | PosPaymentReportsPage, PosPriceVersionDetail, PosKitchenReportPage | satış kalemi / fiyat taslağı satırı |
| Sıcak / Soğuk | DisplayDesigner (tema) ve PosStationsPage (istasyon türü) | renk teması / mutfak istasyonu |
| Bağlama | PosStationsPage, StockLinkDialog | "bağlama" boş seçenek (bağlantı yok) |
| Servis | PosPaymentReportsPage | servis ücreti |
| Tekrar | receipts/PosBoardsPage | ses tekrarı |

## Yapılmayanlar

- `lib/` sabitlerinin kendileri (sahibi d-lib) ve KitchenPanel bileşen içi metinler (d-pos1) bu parçada değil.
- `SetupWizard` demo örnek menü verisi (yalnız `VITE_POS_DEMO`) ve şikâyet şablonu yer tutucuları ("şube", "işletme", "şikâyet no": kullanıcının yazdığı şablon sözcükleri) bilerek sarılmadı.
