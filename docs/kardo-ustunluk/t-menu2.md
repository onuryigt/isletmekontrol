# İkinci tur: menu2 (ilk tur menü açıkları)

Dal: `kardo/t-menu2` · Göç aralığı: 20270301137000–137999 · Veritabanlı test kapısı: 54438

Kaynak: ilk tur `menu.md` "Yapılmayanlar" ve `menu-fark.md` "Yapılmayacak" bölümleri (10 madde + F11 + "T kalan adet"). Denetim A ve C menü yönetimi sayfalarını kapsam dışı bırakıyor; 4. bölümlerinde menü alanına ait hüküm yok. Bu turda Kardo'ya tarayıcıyla girilmedi.

Özet: 11 maddenin **10'u kapandı**, 1'i bilinçli olarak açık (sona bakın). M38 (sürümlü reçete) bu turda "uretim" ekibinin işi.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Menü Yönetimi | M11 Sınırsız derinlikte kategori ağacı | Tek alt seviye | En çok 5 seviye; döngü ve derinlik denetimi taşımada alt ağaçla birlikte (400 `POS_CATEGORY_INVALID`). `A/pos/menu-tree.ts`, `catalog.service.ts`, `W/lib/menuTree.ts`, `PosCatalogPage.tsx` (girintili ağaç, tam yollu üst kategori seçimi, sınırı aşan seçenek kapalı), `PosPreviewTab.tsx`. Satış ekranında kırıntı yollu iniş/geri (`W/pages/pos/CatalogPane.tsx`), QR/kioskta yol başlıklı gruplar (`qr.service.ts`, `MobileMenu.tsx`), mutfak yönlendirmesi en yakın atadan miras (sınandı). Excel dışa/içe aktarmada "Ana > Alt > Alt2" yolu, eski tek adlı biçim çalışır | Eşit (5 seviye pratikte yeter; satış ekranı ve misafir menüsü dahil uçtan uca) |
| Menü Yönetimi | M22 Kategori düzeyinde QR/kiosk görünürlüğü | Yalnız ürün bazında şube QR gizlemesi | `PosMenuCategory.showOnQr/showOnKiosk` (göç `20270301137000`), kategori formunda anahtarlar ve listede rozet; sunucuda gizli kategori **ve bütün alt ağacı** menüden düşer, teklif/sipariş/garson onayı/ziyaret uçlarında reddedilir (`A/pos/qr/visibility.ts`, `qr/cart.ts`) | Biz (ata zinciri kuralı + sunucu tarafı ret; ürün bazındaki şube gizlemesi korunur) |
| Menü Yönetimi | M23 Varsayılan servis sırası | Marş sistemi vardı, varsayılan yoktu | Kategori ve üründe `courseNo` (1–9); formda miras gösterimi ("…kategorisinden N. servis"); adisyona kalem eklenirken sunucu atar: ürün → en yakın ata kategori (`A/pos/kitchen/default-course.ts`, `tickets.service.ts`); yalnız marş açık ve masa adisyonunda; mevcut "marş ata" ile değiştirilebilir | Biz (kategori zinciri mirası, tek doğru yer sunucu) |
| Menü Yönetimi | M26 "Konaklama" ürün tipi | Birim `LODGING` vardı ama panel ve fişte görünmüyordu | Formda "Konaklama (gece)", listede "/ gece", satış ekranında "3 gece", fişte "3 gece x Oda" (`printing/receipts.service.ts`, `receipt-render.ts` + web kopyası), Excel'de "gece/konaklama" okunur. Yeni `NIGHT` değeri açılmadı (çift kod yolu olurdu) | Eşit |
| Menü Yönetimi | M31 Katalogda açıklama (+çeviri), alerjen | Yalnız şube QR ayarında, çok dilsiz | Üründe `description`, `descriptionI18n`, `allergens` (AB 14 alerjen, bilinmeyen kod 400), `calories`; ürün formunda açılır bölüm, detayda "Menü bilgileri" kartı; QR/kioskta şube metni doluysa o, boşsa katalog (misafirin dilinde), alerjenler Türkçe adla; Excel dışa aktarmada sütunlar | Biz (şube bazında geçersiz kılma + merkezi katalog + çok dilli) |
| Menü Yönetimi | M33 Favori | Yoktu | `favorite`; listede tek dokunuşla yıldız (aria-pressed), formda anahtar; satış ekranında favori varsa "Favoriler" sekmesi | Biz (Kardo'da satış ekranı kullanımı görülmedi) |
| Menü Yönetimi | M40 Ayrı kiosk görseli | Tek görsel | `kioskImageKey`, `POST/DELETE /pos/menu/items/:id/kiosk-image` (ürün görseliyle aynı doğrulama, 2 MB), detayda kart, denetim kaydı; kiosk menüsünde varsa o, yoksa ürün görseli | Eşit |
| Menü Yönetimi | M46 Demo veriyi silme | Yoktu (bizde örnek menü yüklenmiyor) | "Kataloğu temizle": önizleme (silinecek/arşivlenecek, satışlı, reçeteli, açık adisyon sayıları), yazarak onay ("TEMİZLE"), tek işlemde işletme kilidiyle; satışı ya da reçetesi olan arşivlenir, kalanı silinir, hiçbir satış/adisyon/reçete kaydı silinmez; açık adisyonda 409; yalnız işletme geneli katalog yetkisi + sahip/yönetici; denetim kaydı; kasalara menü olayı (`A/pos/catalog-reset.*`, `W/.../CatalogReset.tsx`, Ayarlar sayfasında "Tehlikeli bölge") | Biz (satış geçmişini koruyan güvenli temizlik) |
| Ürün Opsiyonları | O16 Seçim grubunu kategoriden doldurma | Yalnız menü bölümünde | `PosOptionGroup.sourceCategoryId`, `PosOption.sourceItemId`; kalıcı eşitleme (grup kaydında, "Şimdi eşitle", satış tanımı okunurken fark varsa): ürün eklenir, çıkan/arşivlenen ürünün seçeneği arşivlenir, geri gelince fiyatıyla açılır; elle eklenen seçenekler dokunulmaz; kullanıcının ek fiyatı ve varsayılanı korunur; ad ürünü izler (`A/pos/options-source.ts`, `options.service.ts`, `option-defs.ts`, `OptionDetailPages.tsx`, `optionEditors.tsx`, listede "Kategoriden: X") | Biz (fiyat ve varsayılan korunarak eşitleme, kalıcı satış anahtarı) |
| Fiyat Versiyonları | F11 Versiyon kaleminde paket servis fiyatı | Kanal fiyatı versiyona girmiyordu, hemen geçiyordu | Kalemde `channel` (şube zorunlu); şimdi yayın → kanal fiyatı, zamanlı yayın → `PosMenuPriceSchedule.channel` ve uygulayıcı (`price-schedule.ts`); etki paket/platform satışından hesaplanır, ayrışamayan kanalda "etki hesaplanamadı" uyarısı; ayar açıkken kanal fiyatları sayfası ve ürün formundaki paket fiyatı taslağa yazar. Tekillik dizini kanalı kapsar (göç `20270301137100`): aynı taslakta şube ve birden çok kanal kalemi birlikte durur. Katalogdaki ileri tarihli fiyat listeleri ve çakışma denetimi kanal zamanlamalarını süzer | Biz (kanal bazında etki analizi) |

## Yapılmayanlar

| Madde | Neden |
|---|---|
| T "kalan adet" panelden | İlk turdaki bilinçli sadelik kararı korunuyor: sayaç satış ekranında kalır, uç değeri zaten kabul ediyor. İşletme değeri düşük; ayrı ekran eklenmedi. |
| M38 sürümlü reçete | Bu turda "uretim" ekibinin alanı. |
| Katalog sayfasında temizleme düğmesi | Düğme POS "Ayarlar ve profiller" sayfasında; katalog sayfasına da konmak istenirse `<CatalogResetCard businessId={…} />` tek satır yeter. |

Ek kararlar: alt kategoriler seçim grubu kaynağına dahil değil (yalnız seçilen kategori, panelde yazılı); porsiyon grubu kategoriden doldurulamaz. Temizlemede işletme geneli rol verilen özel roller, yetki hesap geneli değilse reddedilir (bilinçli sıkı). Yeni ürün oluşturulurken paket fiyatı ilk turdaki karar gibi doğrudan yazılır; yalnız mevcut ürünün değişikliği taslağa gider.

## Sınama

Hepsi `kardo/t-menu2` çalışma kopyasında, son commit'lerden önce, ortak sıra (`agir.sh`) ile:

- `apps/api`: `npx tsc --noEmit -p tsconfig.json` → çıkış 0, hata yok
- `apps/web`: `npx tsc --noEmit -p tsconfig.json` → çıkış 0, hata yok
- API birim (jest), 9 dosya (`menu-tree`, `options-source`, `price-version-impact`, `qr/visibility`, `qr/cart`, `kitchen/menu2-kitchen`, `printing/receipt-night`, `printing/receipt-render`, `catalog-import`) → 71/71 geçti
- Web vitest, 16 dosya (`menuTree`, `posCatalogMenu2`, `catalogReset`, `posOptionsSource`, `posPriceVersions`, `posCatalogExtras`, `posCatalogD1b`, `posCatalogBulk`, `posSettings`, `posOptions`, `posOptionsP4`, `CatalogMenu2`, `GuestMenu2`, `channelPriceDraft`, `TicketPanel`, `printRender`) → 159/159 geçti
- Veritabanlı (PG_PORT=54438), 16 dosya: yeni `pos-catalog-menu2`, `pos-catalog-reset`, `pos-menu2-consumers`, `pos-option-source-category`, `pos-price-version-channel`; gerileme `pos-price-versions`, `pos-catalog-extras`, `pos-catalog`, `pos-catalog-d1b`, `pos-catalog-bulk`, `pos-catalog-import`, `pos-qr-order`, `pos-options`, `pos-option-pause`, `pos-channel-price`, `pos-kitchen-courses` → 102/102 geçti
- Ayrıca çalışma sırasında: `src/pages/pos` vitest bütünü 1050/1053 (kalan 3 test `PosScreen` barkod ve `PosTicketOps` yönetici onayı yük altında zaman aşımı; o iki dosya tek başına 74/74 geçti). `posPanel.test.tsx` içindeki "menü izne ve modüle göre görünür" testi başka ekibin menüye eklediği "Şikâyetler" satırı yüzünden düşüyor; bu dalın değişikliği değil.
- Tarayıcıda gözle bakılmadı; davranış testlerle sınandı.

## Bizde zaten daha iyi olanlar (kısa)

İlk turdakiler geçerli (otomatik katalog yayını, ön izlemeli toplu/Excel fiyat, versiyonlu fiyat, toplu işlemler ve geri al, tükendi sebebi ve merkez özeti vb.). Mutfak yönlendirmesi zaten ata zincirinden miras alıyordu; derin ağaçla değişiklik gerekmedi.

## Yönetici için riskler

- Göçler: `20270301137000_menu2_catalog_fields` (yeni sütunlar, CHECK'ler, iki FK), `20270301137100_price_version_item_channel_scope` (`pos_price_version_items_scope_key` dizini kanal ile yeniden kurulur). Yeni tablo yok; GRANT ve RLS değişmedi.
- Çakışma beklenen ortak dosyalar: `schema.prisma` (6 modele ekleme), `audit.ts`, `pos.dto.ts`, `pos.parts.ts` (sonuna `CatalogResetController/Service`), `W/lib/pos.ts`, `catalog.service.ts`, `tickets.service.ts` (kalem oluşturmada `course`), `qr/qr.service.ts`, `qr/cart.ts` (`validateCart` 5. isteğe bağlı parametre), `option-defs.ts`, `price-schedule.ts`, `delivery/settings.ts`, `delivery/delivery.controller.ts` (tek satır), `W/pages/pos/SaleScreen.tsx`, `CatalogPane.tsx`, `TicketPanel.tsx`, `PosSettingsPage.tsx` (iki satır).
- Fiş satırına isteğe bağlı `unit` alanı eklendi; `apps/api/src/pos/printing/*` değiştiren başka dal olursa `node apps/web/scripts/sync-print-render.mjs` yeniden çalıştırılmalı.
- `categoryTree` derinlik tipi `0|1`'den `number`'a döndü; `ExcelPriceDialog`, `BulkPriceTab` derleniyor ve testleri geçiyor. Başka dal `parentId`'nin kök olduğunu varsayan kod eklerse derin ağaçta yanlış çalışır.
- Commit'ler konu konu; ortak dosya eklemeleri son commit'te. Ara commit'ler tek başına derlenmeyebilir; dal ucu derlenir ve testler geçer.
