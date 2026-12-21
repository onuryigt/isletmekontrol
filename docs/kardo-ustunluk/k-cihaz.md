# Kapanış turu: cihaz (k-cihaz)

Dal: `kardo/k-cihaz`, `origin/kardo/ustunluk` ucu `698ad2f3` ile birleştirildi (koordinatörün istediği `30392409`'u da içeriyor). Kardo'ya girilmedi. Kaynak: `05-kapanis-turu.md` k-cihaz satırı, `denetim2-a.md`, `denetim2-d.md`.

Dört maddenin dördü de kodla kapandı. Yeni tablo yok. Yeni sayfa ya da menü satırı yok, bu yüzden yeni tur da yok; değişen sayfalar menüde zaten olan sayfalar.

## 1. Numaratör: en az 8 ses, panoya özel logo

- Ses sayısı 4'ten 10'a çıktı: Zil, Çan, Tın, Üçlü, Kapı zili, Marimba, Arpej, Fanfar, Gong, Süpürme. Sesler tarayıcıda Web Audio ile üretiliyor. Hiç ses dosyası indirilmedi. Desenler `apps/web/src/lib/boardLook.ts` içinde `SOUND_PATTERNS` olarak duruyor.
- Panoya ses düzeyi (%10–100) ve tekrar sayısı (1–3) eklendi. Panelde "Dinle" düğmesi seçilen ayarla çalıyor; TV ekranı da aynı ayarla çalıyor.
- Panoya özel logo eklendi: panelden yükleniyor (en çok 1 MB, yalnız görsel) ve kaldırılabiliyor. Yüklenince "Logo göster" kendiliğinden açılıyor. Panonun logosu yoksa TV işletme logosunu gösteriyor.
- Uçlar: `GET/POST/DELETE /pos/order-boards/:id/logo`. TV, var olan `GET /pos/board/:key/logo` ucunu kullanıyor.
- Göç: `20270301156000_k_cihaz_board_sound_logo`. Dört sütun eklendi (`sound_volume`, `sound_repeat`, `logo_key`, `logo_mime`) ve ses düzeyi ile tekrar için CHECK konuldu. Ayrıca var olan `pos_order_boards_sound_kind_check` kısıtı 10 sesi kapsayacak biçimde yeniden yazıldı. Bunu uçtan uca test yakaladı; eski kısıt yeni sesleri 500 ile reddediyordu.
- **Kardo'da olmayan:** 10 ses (Kardo'da 7), her pano için ayrı ses düzeyi ve tekrar sayısı, pano logosu yoksa işletme logosuna dönüş.

## 2. Kiosk için ayrı slayt, görselleri panelden

- Slayta "Gösterilen ekran" alanı eklendi: Müşteri ekranı, Kiosk ya da İkisi de. Varsayılan Müşteri ekranı, böylece eski slaytların davranışı değişmiyor.
- Kiosk menüsü (`GET /pos/qr/kiosk`) artık `kioskSlides` döndürüyor: Kiosk ve İkisi de slaytları, her birinin kendi süresiyle. Bunlar görsel, video ya da canlı fiyatlı ürün kartı olabiliyor. Tükenen ürünün kartı gösterilmiyor.
- Hiç kiosk slaytı yoksa kiosk eskisi gibi QR ayarlarındaki görselleri 6 saniyede bir döndürüyor.
- Panel: Müşteri ekranı sayfasındaki slayt listesinde ekran seçimi ve süzgeç var. Müşteri ekranı ön izlemesi yalnız-kiosk slaytlarını göstermiyor.
- Göç: `20270301156100_k_cihaz_slide_screen`. Eklenen `screen` sütunu PAY/KIOSK/BOTH dışında değer almıyor (CHECK).
- **Kardo'da olmayan:** tek slayt iki ekranda birden çalışabiliyor; ürün kartı slaytında fiyat canlı ve ürün tükenince kart düşüyor; slaytlara tarih aralığı verilebiliyor.

## 3. İçe aktarmada ortak sütun eşleme seçicisi (ürün, stok, cari)

- Yeni ortak bileşen `apps/web/src/components/ColumnMapper.tsx` üç ekranda da kullanılıyor:
  - satış ekranı ürün içe aktarma (`ProductImportStep.tsx`),
  - stok kartları içe aktarma (`stock/common.tsx` içindeki `ImportDialog`),
  - cari kart içe aktarma (yeni).
- Seçici şunları yapıyor:
  - her alan için dosyadaki sütunu seçtiriyor ve seçilen sütunun örnek değerini gösteriyor;
  - eksik zorunlu alanda ve iki alana verilen aynı sütunda uyarıyor; ön izleme ancak bunlar düzelince açılıyor;
  - "başlıklardan yeniden tahmin et" düğmesi var.
- Eşleme aynı başlık düzeni için tarayıcıda hatırlanıyor (`localStorage`, `ik.columnMap.<tür>`). Başlıklar değişince eski eşleme uygulanmıyor.
- **Cari içe aktarma yeni** (daha önce hiç yoktu):
  - Uç: `POST /finance/parties/import`.
  - Önce deneme yapıyor, yazmadan önce satır satır sonucu gösteriyor.
  - Veritabanında ve dosyanın içinde tekrar eden kayıtları atlıyor.
  - Kayıt başına denetim kaydı yazıyor (`ledger.party_created`, `via: IMPORT`).
  - Şablon olarak cari listesinin dışa aktarılmış Excel'i kullanılıyor; yani dışa aktarılan dosya geri yüklenebiliyor.
- **Kardo'da olmayan:** eşleme başlık düzenine göre hatırlanıyor, örnek değer gösteriliyor, cari içe aktarma dışa aktarılan listeyle geri yüklenebiliyor.

## 4. Zimmette kişi seçici

- Demirbaş oluşturma, faturadan demirbaş ve zimmet devri ekranlarında serbest metin alanının yerine kişi seçici geldi.
  - Seçici, etkin üyelikleri "Bu şubede çalışanlar" ve "Diğer şubeler" diye grupluyor.
  - Listede olmayan bir isim de yazılabiliyor (ör. "Depo").
  - Uç: `GET /accounting/fixed-assets/assignees?branchId=`.
- Kapalı üyeliğe zimmet açılamıyor (400).
- İşten ayrılan kişide kalan zimmet kartta "işten ayrıldı, geri alın" diye işaretleniyor; özet kutusu da kaç zimmetin ayrılan kişilerde olduğunu gösteriyor (`heldByLeavers`).
- **Kardo'da olmayan:** ayrılan personelde kalan zimmet için uyarı ve sayaç; ayrılan kişiye yeni zimmet açılamıyor.

## Testler

Hepsi Node 22 ile, ağır komutlar `agir.sh` üzerinden çalıştırıldı.

- **API tip denetimi** (`tsc --noEmit`): temiz.
- **Web tip denetimi** (`tsc -b --noEmit`): temiz.
- **DB uçtan uca, PG 54466:**
  - `k-cihaz`, `pos-board-look`, `pos-menu2-consumers` ve `party-relations` birlikte: 4/4 takım, 31/31 test geçti.
  - Önceki koşu (`pos-board`, `pos-display`, `accounting-close`, `rls-coverage` ile birlikte): bu dört takım geçti.
  - Yeni `test/k-cihaz.e2e-spec.ts` 5 test içeriyor: ses ve logo, kiosk slaytları, cari içe aktarma, zimmet.
- **API birim testleri:** `party-import.spec` (yeni), `board-look.spec` ve `board.spec`: 3/3 takım, 14/14 test geçti.
- **Web vitest, ilgili 10 dosya:** 139/140 geçti. Dosyalar:
  - `rehber`, `design`, yeni `ColumnMapper`, `boardLook`, `PosBoardsPage`;
  - iki `pos6` dosyası, `QrMenuExtras`, `Guest`, `stock`.
- **Rehber ve tasarım testleri** (koordinatörün istediği):
  - `rehber.test.tsx`: 13/13 geçti.
  - `design.test.tsx`: 18/19. Düşen test "kaynak dosyalarda #rrggbb renk yok". Sabit renk bulunan 5 dosya: `Barcode128.tsx`, `AssistantPanel.tsx`, `chartExport.tsx`, `ShiftCalendarViews.tsx`, `ReportDeliveryPage.tsx`. Bu 5 dosya `origin/kardo/ustunluk` (`698ad2f3`) ile birebir aynı, yani hata ortak dalda. Bu dal sabit renk eklemedi.
- **Eski davranışa göre güncellenen testler:**
  - `stock.test.tsx`: "Dosyada şu sütunlar yok" yerine eşleme uyarısı ve kapalı ön izleme düğmesi bekleniyor.
  - `panel/pos/pos6.test.tsx`: kiosk görselleri bağlantısının adı değişti.
  - `PosBoardsPage.test.tsx`: oturum sahte olarak eklendi, çünkü logo kancası oturuma ihtiyaç duyuyor.

## Göçler

- `20270301156000_k_cihaz_board_sound_logo`
- `20270301156100_k_cihaz_slide_screen`

## Çakışma beklenen dosyalar

- `apps/api/prisma/schema.prisma`: yalnız satır eklendi.
- `apps/api/src/finance/finance.parts.ts`: yalnız satır eklendi.
- `apps/web/src/pages/panel/stock/common.tsx`
- `apps/web/src/lib/stock.ts`
- `apps/api/src/pos/qr/qr.service.ts`
- `apps/api/src/pos/printing/slides.service.ts`
- `apps/api/src/pos/kitchen/kitchen.controller.ts`
- `apps/api/src/pos/kitchen/boards.service.ts`
- `apps/web/src/pages/panel/finance/PartiesPage.tsx`
- `apps/web/src/pages/panel/pos/ProductImportStep.tsx`
- `apps/web/src/pages/panel/pos/receipts/PosDisplaysPage.tsx`
- `apps/web/src/pages/panel/accounting/AssetsTab.tsx`

## Yapılmayanlar ve kararlar

- Cari içe aktarma, açılan cariyi geçmiş giderlere adla bağlamıyor (`linkByName`). Karar: toplu yüklemede yanlış eşleşme riski var; elle açılan cari bu bağı kurmaya devam ediyor.
- Kiosktaki eski QR ayarı görselleri kaldırılmadı, yedek olarak duruyor. Karar: mevcut işletmelerin kiosku boş kalmasın.
- Seslerin gerçek TV'de denenmesi yapılmadı (gerçek cihaz yok). Bu madde kodla kapanmaz. Tarayıcıda yalnız desenlerin tanımlı olduğu ve sürelerinin 2 saniyenin altında olduğu sınandı.
- Tam web ve tam API takımı koşulmadı; yalnız ilgili dosyalar koşuldu.
