# d-pos1 raporu (dil ikinci aşama)

Alan: `apps/web/src/pages/panel/pos/` kökünde adı `PosPaymentMethodsPage.tsx`'ten önce gelen 43 kaynak dosya (test dışı). Sözlük parçası: `pos1`. Dal: `kardo/d-pos1`.

## Sayılar

- Başlangıç: `i18n-denetim --dosya` 2523 sarılmamış metin. Bitiş: 0.
- Gerekçeli `// i18n-ignore` satırları: kaydedilen masa adı öneki `Masa` (floorLayout 2, FloorDesigner 1), içe aktarılan dosyanın tür karşılaştırması `Bireysel` (customerSheet), müşteri sütun eşleme sözcükleri (customerSheet), sadakat kartı tema/simge kimliği `Kahve`, örnek boy grubunun kaydedilen soru metni (PosOptionsPage), katalog bağlama seçiminin grup kimlikleri (PosCatalogPage 2), sıfırlama onay sözcüğü `TEMİZLE` (CatalogReset: karşılaştırma Türkçe yapıldığı için çevrilmez).
- `pos1` parçası: 1836 anahtar, 6 dilde (en, de, fr, es, ru, ar) eksik 0. `i18n-parca durum pos1` 0. Çevrilecekler listesinden, metin birleştirme sonrası kullanılmayan 435 eski parça anahtar ayıklandı.
- Elle tarama: harfsiz Türkçe metinler (`Kaydet`, `Ekle`, `Kapat`, `Evet`, `Reddet`, `label="E-posta"`, `noOptionsText`, `closeText`, `titleAccess`, sekme dizileri…) ve `tx()` ile işaretli sabitlerin çizildiği yerler (CatalogReset ROWS, PosCatalogPage VIEWS, ChannelLab, ExcelPriceDialog, FieldTrials, OpsLists, PosLoyaltyProgramPage, PosLoyaltyRecords, PosOpsLogPage, PosOptionsPage) `t()` ile sarıldı.

## Yapılanlar

- Bölünmüş cümleler tek anahtara toplandı, yer tutucular Türkçe adlandırıldı (`{adet}`, `{tutar}`, `{tarih}`, `{sube}`, `{ad}`…). Cümle içindeki bağlantılar için `common.tsx`'e `PART` + `withPart`/`withParts` eklendi.
- `tr-TR` sabit biçimlendirmeleri `fmtNumber` / `currentLocale()` ile etkin dile bağlandı.
- `catalogBarcodes.ts` kaynak etiketleri (`Ana`, `Ek`, `Porsiyon · {ad}`) çevrildi.

## Testler

- Web tip denetimi: 0 hata.
- `npx vitest run src/i18n` + alanımın 31 test dosyası: 32 dosya, 357/357 geçti (son koşu, çeviriler yazıldıktan sonra).
- Ara koşularda `posCatalogExtras.test.tsx > ürün kartı (POS-1b) > yeni ürün: kilogram, iç barkod üretimi…` makine yükü altında 15 sn zaman aşımına düştü (öbek 2'den beri, değişiklikten bağımsız; `-t` ile tek başına ~7 sn'de geçiyor).

## Başka ekiplerin dosyalarında t() gerekenler (dokunulmadı)

- `KitchenPanel.tsx` `types`, `channels`, `callKinds` tx ile işaretli; bunları çizen d-pos2 dosyaları (receipts/printers) ve `pages/pos` render yerlerinde `t()` gerekir.
- lib sabitleri (anahtarlar sahibinin parçasında): `lib/posFloor` FIXTURE_LABEL, COLOR_BASE_LABEL; `lib/posPanel` GROUP_TAB_LABEL, `selectionText()` (Türkçe birleşik metin döner, sarılamaz), `deltaText()` (`tr-TR` + `₺` sabit); `lib/posCatalog` LANG_LABEL, PRICE_COLUMN_LABEL; `lib/posMenuUstun` MATRIX_FILTERS / cellText / deviationText; `settingsLayers` colorName; APPROVAL_STATUS_LABEL, DAY_KIND_LABEL; CatalogD1b `restoreText`.
- Sunucudan gelen metinler (neden türleri, costNote, iletiler) sarılmadı.
- `HubSelectCard` `{sayi}işlem` anahtarında `{sayi}` kendi sonundaki boşluğu taşıyor (sayı yoksa boş); çevirmenler buna göre yazdı.

## Bağlam gerek (anahtar, dosya, kastedilen anlam)

Var olan parçanın çevirisi alındı; kabukta bağlamlı anahtar desteği gelince düzeltilmeli:

- `Tekrar` — PosOptionsPage (tablo başlığı): aynı seçeneğin tekrar seçilebilmesi; panel3'te "Recurrence".
- `İptal` — PosLoyaltyRecords (adisyon durumu CANCELLED): "iptal edildi"; finans'ta "Cancel" (düğme).
- `Hesap` — KitchenPanel callKinds BILL: garsondan hesap isteme ("Bill"); finans'ta "Account".
- `Etiket` — KitchenPanel types LABEL: etiket yazıcısı ("Label"); finans'ta "Tag".
- `Denetim` — PosLoyaltyProgramPage sekmesi: sadakat hareket denetimi ("Audit/Control"); kabukta "Inspection".
- `İşlem` — PosApprovalsPage süzgeci: onay istenen eylem türü ("Action"); tur'da "Transaction".
- `Bölümler` — PosFloorPage: salon bölgeleri ("Areas"); tur'da "Sections".

## Emin olunmayan çeviriler

- Terim sözlüğünde olmayan, yardımcıların seçtiği terimler: servis sırası / `marş` (en course / fire, de Gang / Abruf, fr service / envoi, es servicio / marcha, ru марш, ar البدء), `bölüm` (menü adımı ↔ salon bölgesi; dillere göre section/area), `kroki` (floor plan), `kademe` (tier), `damga` (stamp), `Para puan` (money points), `Ciro dışı`, `Açık fiyat` (open price), `kiosk`, `Satış ekranı` (de "Kasse", kasa ile çakışıyor), `Vergi dairesi`, `S barkodu üret` (S'nin anlamı belirsiz), `Kayda geçerken`, `İnceleme`/`İncele` (en ikisi de Review).
- ru: sayı kalıplarında çoğul eki çözülmedi (çoğunlukla "Товаров: {adet}" kalıbı); `{ad}` cinsiyeti bilinmediği için nötr; `Hareketleri`/`Hareketler` ve `Kullanan menü`/`Kullanan menüler` aynı çeviride. ar: çoğul uyumu yaklaşık; `Bileşen` ve malzeme ikisi de مكوّن. ru ve ar için ana dili konuşan gözden geçirmesi önerilir.

## Yapılmayanlar

- Başka ekiplerin dosyalarındaki render yerleri ve lib sabitleri (yukarıda).
