# POS-1b: satış kataloğu ekleri

Plan: `docs/pos-plan.md` (POS-1 › "Kardo karşılaştırması ekleri", §9 "POS-1
ek işleri"). Önceki aşamalar: `docs/pos-1.md`, `docs/pos-2.md`. Kardo
karşılaştırması `kardo-kayitlari` dalındaki canlı inceleme kayıtlarından
(yeni panel 01-pos-menu §1.1–1.7, 02-pos-satis-ayarlari "Ödeme Yöntemleri")
yapıldı; kayıtlar yalnız okundu.

## Ne yapıldı

- **Ödeme yöntemi bayrakları.** `PosPaymentMethod`'a POS cihazına gönderim
  türü (`terminalType`: yok / nakit / kart / mobil / yemek kartı uygulaması),
  "fiş çıktısı", "ödemeden sonra çekmeceyi aç", "para üstü hesaplayıcı" ve
  "entegrasyon olmadan kapatılabilsin" (varsayılan açık). Hazır ve yeni
  yöntemler türe göre makul başlar (nakit: çekmece + para üstü; kart: kart
  cihazı + fiş); göç var olan yöntemleri de böyle doldurur. Bayraklar satış
  paketiyle terminale iner. Bu PR'da davranışı olan tek bayrak para üstü
  hesaplayıcı: nakitte "alınan / para üstü" adımı yalnız açıksa gösterilir.
  Çekmece, fiş ve cihaz davranışı POS-5/6/9'da.
- **Alt kategori ve "satış ekranında göster".** `PosMenuCategory.parentId`
  (tek alt seviye: üst kategori köktür; alt kategorisi olan kategori alta
  inemez; açık alt kategorisi olan kategori arşivlenemez; arşivdeki üstün
  altı geri alınamaz; hepsi `400 POS_CATEGORY_INVALID`). `showOnPos: false`
  kategori satış ekranında listelenmez, ürünleri arama ve barkodla satılır
  (ör. "Ekstralar").
- **Ürün görseli.** JPEG/PNG/WebP, en çok 2 MB (panel yüklemeden önce
  küçültür); türü dosyanın ilk baytlarından anlaşılır. Dosya yükleme
  klasöründe `pos-items/<hesap>/<dosya>` olarak durur, her yüklemede adı
  değişir (eskisi silinir), `GET /pos/images/<hesap>/<dosya>` oturumsuz ve
  uzun önbellekli sunulur (satış terminali `<img>` ile başlık gönderemez;
  adres tahmin edilemeyen iki kimlik taşır).
- **Satış birimi (adet / kg) ve ondalık miktar.** `saleUnit` `PIECE`/`KG`.
  Kilogramla satılan üründe miktar ondalıklı (en çok 3 ondalık, gram
  duyarlılığı); satır tutarı kuruşa yarım yukarı yuvarlanır (`money.ts`,
  özellik testi). Her tartım ayrı kalemdir (birleşmez). Menü ürünü kg olamaz.
  Tartı entegrasyonu POS-6.
- **Ek barkodlar ve iç barkod.** `PosMenuItemBarcode` (ürün başına en çok
  20). Asıl barkod, ek barkodlar ve porsiyon barkodları işletmede tek bir ad
  alanıdır: çakışma `409 BARCODE_TAKEN` (hangi üründe olduğunu söyler).
  Ek barkod okutulunca ürün eklenir. İç barkod üretimi mağaza içi EAN-13
  ("20" önekli, kontrol haneli; Kardo'nun "S…" kodunun aksine her okuyucu ve
  etiket yazıcısı tanır), işletmede kullanılmamış olarak döner. Arşivdeki
  ürünün ek barkodu yeni ürüne verilebilir.
- **Çok dilli ad.** Ürün ve kategoride `nameI18n` (İngilizce, Rusça,
  Özbekçe, Lehçe, Romence, Sırpça, Hollandaca, Almanca, Fransızca, Arapça;
  Türkçe asıl ad). Eski ekranın göndermediği Almanca, Fransızca ve Arapça
  silinmez (`mergeI18n`; `docs/sozlesme/urun-adi-ve-kasa-dilleri.md`).
- **İleri tarihli fiyat.** `PosMenuPriceSchedule`: ürünün varsayılan ya da
  bir şubenin fiyatı, gelecekteki bir anda (en çok bir yıl). Ayrı zamanlayıcı
  yok: katalog, satış paketi ve adisyon komutu okunmadan önce zamanı gelen
  kayıtlar uygulanır, `SalePriceChange` `changedAt = effectiveFrom` ve
  "İleri tarihli fiyat: <neden>" ile yazılır. Aynı kayıt iki terminalden
  aynı anda uygulanmaz (satır kilidiyle sahiplenme). Aynı anda hem şube hem
  varsayılan fiyat varsa önce şube uygulanır (o şubeye varsayılan değişikliği
  ayrıca yazılmaz). Bekleyen kayıt iptal edilir; uygulanmış olan edilemez.
- **Toplu fiyat ve KDV.** `PUT /pos/menu/items/bulk`: bütün katalogda fiyat
  ve KDV tek istekte, isteğe bağlı neden ve ileri tarih (fiyat zamanlanır,
  KDV hemen değişir). Fiyat değişikliği kendiliğinden raporlanır.
- **Excel ile fiyat.** Dışa aktarma (xlsx/csv: Kimlik, Kategori, Ürün, Kod,
  Barkod, Birim, Fiyat, KDV; kategori sırasıyla, istenirse tek kategori ve
  alt kategorileri). İçe alma: dosya tarayıcıda okunur, satırlar gönderilir;
  önce ön izleme (değişecek / aynı / hatalı / bulunamadı, satır numarası ve
  açıklamasıyla), sonra uygulama. Eşleme Kimlik → Kod → Barkod (ek barkod
  dahil) → tekil ürün adı. "45,50", "1.250,00", "%10", Excel yüzde hücresi
  okunur. Hatalı satırlar raporlanır, geçerliler uygulanır.
- **Fiyat geçmişi kartı.** `GET /pos/menu/items/:id/price-history`: ürünün
  fiyat değişiklikleri (şube, eski/yeni, neden, kim, ne zaman).
- **Toplu kalem girişi.** Satış ekranında adet × ürün (Kardo'daki 25 kalem
  sınırı yok; sunucu üst sınırı 9999 adet).

## API

| Uç | Kim | Ne |
| --- | --- | --- |
| `GET/POST/PATCH /pos/payment-methods` | POS_MANAGE | `terminalType`, `printReceipt`, `openDrawer`, `showChangeCalculator`, `allowCloseWithoutIntegration` |
| `POST/PATCH /pos/menu/categories` | POS_MANAGE (işletme) | `parentId`, `showOnPos`, `nameI18n` |
| `POST/PATCH /pos/menu/items` | POS_MANAGE (işletme) | `saleUnit`, `nameI18n`, `barcodes` (tam liste) |
| `POST /pos/menu/barcodes/generate?businessId` | POS_MANAGE (işletme) | Boş iç barkod |
| `POST/DELETE /pos/menu/items/:id/image` | POS_MANAGE (işletme) | Görsel (multipart `file`) |
| `GET /pos/images/:hesap/:dosya` | Herkes | Görsel dosyası |
| `GET /pos/menu/items/:id/price-history` | POS_MANAGE | Fiyat geçmişi (görebildiği şubeler) |
| `POST /pos/menu/items/:id/scheduled-prices`, `DELETE /pos/menu/scheduled-prices/:id` | POS_MANAGE (varsayılanda işletme, şubede şube) | İleri tarihli fiyat |
| `PUT /pos/menu/items/bulk` | POS_MANAGE (işletme) | Toplu fiyat/KDV |
| `GET /pos/menu/price-list?businessId&format&categoryId` | POS_MANAGE (işletme) | Excel/CSV fiyat listesi |
| `POST /pos/menu/price-import` | POS_MANAGE (işletme) | Ön izleme (`dryRun`) ve uygulama |
| `GET /pos/menu/terminal` | Terminal | Kategoride `parentId`, `showOnPos`; üründe `saleUnit`, `imageUrl`, `barcodes`; ödeme yönteminde bayraklar |

Hatalar: `409 BARCODE_TAKEN`, `400 POS_CATEGORY_INVALID`,
`POS_SCHEDULE_PAST`, `POS_SCHEDULE_DUPLICATE`, `POS_SCHEDULE_APPLIED`,
`POS_BULK_INVALID`, `PHOTO_TYPE`, `413 FILE_TOO_LARGE`. Başka hesabın
işletme kimliğiyle gelen toplu istekler 404.

Göç: `20270301000500_pos_1b_katalog_ekleri` (iki yeni tablo RLS'li; bekleyen
ileri tarihli fiyat için kısmi tekil dizin). Yeni yetki yok.

## Testler

- API birim: `pos/catalog-extras.spec.ts` (çok dilli ad, EAN-13 ve iç
  barkod, görsel anahtarı, Excel hücreleri), `pos/money.spec.ts` (kg
  yuvarlama, özellik testi).
- API e2e: `test/pos-catalog-extras.e2e-spec.ts` (bayraklar ve pakete iniş,
  alt kategori kuralları ve gizli kategori, ek barkod/409/iç barkod/porsiyon
  çakışması, kg 0,350 ve ayrı tartım, 40 adet tek komut, görsel yükleme/okuma/
  değiştirme/silme ve tür-boyut denetimi, ileri tarihli fiyatın pakete ve
  kaleme girişi ve fiyat değişikliği kaydı, toplu fiyat/KDV, Excel dışa/içe
  ve hatalı satır raporu, hesap ayrımı). `pos-catalog` ve `pos-options`
  barkod çakışmasını 409 bekler.
- Web: bkz. PR açıklaması.

## Plan §9 (POS-1 ek işleri) durumu

| # | Madde | Durum |
| --- | --- | --- |
| 1 | Ödeme yöntemi bayrakları | Kapandı (alanlar, form, pakete iniş; para üstü hesaplayıcı davranışı); çekmece/fiş/cihaz POS-5/6/9 |
| 2 | Ödeme türü katmanı (ödenmez, sadakat, cari, sağlayıcı) | POS-5 |
| 3 | Ürün görseli | Kapandı |
| 4 | Satış birimi, ondalık miktar | Kapandı; tartı POS-6 |
| 5 | Ek barkod, iç barkod | Kapandı |
| 6 | Alt kategori, "POS'ta göster" | Kapandı |
| 7 | Toplu fiyat/KDV, Excel ile fiyat | Kapandı |
| 8 | İleri tarihli fiyat | Kapandı |
| 9 | Çok dilli ad | Veri kapandı; arayüz dili POS-10 |
| 10 | Terminal türü/profili, hareketsizlik kilidi | POS-3 |
| 11 | KDV grubu, ÖKC departmanı | POS-9 |
| 12 | Parçalı ödeme | POS-5 |
| 13 | Sipariş türü | POS-3 / POS-7 |
| 14 | Menü yayın adımı | Bilinçli fark, iş yok |

## Varsayımlar

- Ürün görselleri herkese açık adresle sunulur (menüde müşteriye de
  gösterilen görsellerdir); adres tahmin edilemez, liste ucu yoktur.
- İleri tarihli fiyat "okunurken uygulanır": terminal paketi ETag'le sık
  okunduğu için pratikte dakika içinde iner; hiç okunmayan işletmede fiyat
  değişikliği kaydı ilk okumada `effectiveFrom` tarihiyle yazılır.
- Ek barkod listesi tam liste olarak gönderilir; aynı barkod listede iki kez
  yazılırsa bir kez kaydedilir.
- Excel içe almada boş fiyat/KDV hücresi o alanı değiştirmez.
- Toplu kalem girişinde üst sınır adisyon kuralındaki 9999 adettir.
- Kardo'daki elle "menüyü POS'a aktar" adımı bilinçli olarak alınmadı.
