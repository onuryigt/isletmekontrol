# E07 · Baskı ve mutfak

## Uygulama planı

Kıyas §2, §3 ve §7 paket 07 taramasında kapsam içi P0 yok. Önce P1, ardından P2.

1. X-19/01, E·S-06/07, Y-1 ve Y-2 için kopma, onay tekrarı, yarım teslim, yedek ve yeniden başlatma yollarını sınayıp durumu kasaya ve panele taşı.
2. C·P3-18/07 ve /12, A·S-04/08 ve /09 için terminalin fiş yazıcısını ve yazdırma köprüsünü POS köprüsünden bağımsız seçtir. E·A-01/16–19 ve Y-13 için kuralları, kopyaları ve tekrar baskıyı doğrula.
3. B·S8/09 ve B·A1/04 için tek satır müşteri fişinde de bileşenlerin marşını, hedefini ve servisini ayır. X-11/10 ödeme kararıyla bağlantıyı incele.
4. D·E2/07, C·P3-09/07, A·P-87/13, X-27/01–05 için çekmece ayarı ve kısa yolu doğrula. E·P-02/34 ad hatasını göster.
5. X-16/07–12, E·P-01 için etiket listesi, eşleştirme ve seçim bilgisi ekle.
6. E·S-01, X-06, E·S-10, C·P3-06/15, E·P-07/34 için KDS uyarısı, sipariş zili ve fiş başlığını tamamla. E·P-06/29–32 ve E·P-07/23–26 için fiş alanlarını işle.
7. Hesap yalıtımı, birim, bileşen ve e2e kanıtlarını, dış bağımlılıkları ve yönetici denemesini kaydet.

## Kıyas ve kapatılan satırlar

Kaynaklar, kıyas raporu §2, §3 ve §7 ile çizelge §3.3, §6–7 ve Y-1, Y-2, Y-13. Tarama sırasında hem kimlikleri hem fiş, yazıcı, kopya, çekmece, etiket, istasyon, bileşen, marş, KDS, zil, köprü ve teslim sözcüklerini kullandım. Aşağıdaki durumlar kod ve yerel test kapsamını gösterir. Donanım ve test sitesi doğrulaması bekliyor.

Dosya adları API için `apps/api/src/pos/{printing,kitchen}`, web için `apps/web/src/pages/{pos,panel/pos}`, ajan için `apps/kasa-ajani/src/yazdirma` altındadır. Panel ve kasa testleri iki ayrı `pos6.test.tsx` dosyasında.

| Öncelik ve kimlik | Değişiklik ve dosya | Kanıt |
| --- | --- | --- |
| P1 · A·S-07/06 | Adisyondan tek dokunuşla hesap fişi. Yazıcı seçimi araçlarda kaldı. `TerminalKitchen.tsx` | Kasa bileşen testi |
| P1 · D·E2/07, C·P3-09/07 | Masa ve adisyon menüsünde yetkili personele gerekçeli çekmece kısa yolu. `FloorMoves.tsx`, `OpsMenus.tsx`, `TerminalKitchen.tsx` | Kasa bileşen testi, `pos-drawer` |
| P1 · C·P3-18/07, /12 ve P2 · A·S-04/08, /09 | Terminal fiş yazıcısı, ayrı baskı köprüsü ve ödeme çekmecesi tercihi. `printers.controller.ts`, `printers.dto.ts`, `printers.service.ts`, `terminal-print.ts`, `print-queue.service.ts`, `PosPrintersPage.tsx` | Panel, `terminal-print.spec.ts`, `pos-bridge`, `pos-kitchen-isolation` |
| P1 · B·S8/09, B·A1/04 | Tek satır müşteri fişinde bile menü bileşenlerini istasyona ayırma, ayrı kart, seçili gönderim, marş, yeniden baskı ve servis. `kitchen-routing.ts`, `courses.ts`, `kitchen.service.ts`, `kds.service.ts`, `TerminalKitchen.tsx` | Yönlendirme ve marş birimleri, kasa, `pos-kitchen` |
| P1 · X-16/09 ve P2 · X-16/07, /08, /10, /11, /12 | Barkod listesi yapıştırma ve eşleştirme, çoklu ayırıcı, algılanan adet, boş seçim ve sonuç bulunamadı mesajları. Ana ve ek barkodlar, baştaki sıfırlar, tekrarlar ve çakışma bilgisi. `PosLabelsPage.tsx` | Panelde X-16, `pos-labels` |
| P1 · X-19/01 baskı kısmı ve P2 · E·S-06/07, Y-1, Y-2 | Kalıcı yazım işareti, deneme kimliği, onayı üç saniye sonra bir kez hızlı yineleme, belirsiz teslimde tekrar ve aktarımı durdurma. `kopru.js`, `hata.js`, `suruculer/ag.js`, `suruculer/usb.js`, `print-types.ts`, `print-queue-machine.ts`, `print-queue.service.ts`, `PosPrintQueuePage.tsx`, `TerminalKitchen.tsx` | `yazdirma.test.js`, durum makinesi, panel, kasa ve `pos-bridge` |
| P2 · E·P-02/34 | Boş cihaz adında alan terk edildiğinde hata ve kayıt engeli. `PosPrintersPage.tsx` | Panel |
| P2 · A·S-03/06, /07 | PIN öncesi mutfak ekranı kısa yolu yalnız KDS rolüne görünür. `PinScreen.tsx` | Kasa bileşen testi |
| P2 · C·P3-06/15, E·P-07/34 | Elle numara modunda kasada kendiliğinden soru ve erteleme. Mutfak başlığında adisyon numarasından bağımsız Wi-Fi zil numarası. `TerminalKitchen.tsx`, `receipt-blocks.ts`, `receipt-render.ts` | Kasa, `receipt-render.spec.ts` |
| P2 · C·P3-06/16, C·P3-16/03 | Mevcut beş dakikalık süre boyunca gri kenar, nötr zemin ve erişilebilir yazdırma bilgisi. `FloorScreen.tsx` | `PosSalonExtras.test.tsx` |
| P2 · E·P-06/29–32, E·P-07/23–26 | Roboto, Roboto Mono, Open Sans ve Merriweather seçimi, yerel ön izleme. Unvan, adres, telefon ve vergi no alanları boşsa işletme bilgisini kullanır. `receipt-blocks.ts`, `receipt-render.ts`, `PosTemplateEditorPage.tsx` | Panel ve `receipt-render.spec.ts` |

## Zaten var çıkanlar ve eklenenler

- **X-11/10 zaten var** (`SaleScreen.tsx:1378–1391`). Bekleyen marş sorusundaki “Kalemi iptal et” ilgili üst kalemin mevcut iptal ve onay akışını açıyor. Menü fiyatı ve iptali üst kalemde kalıyor.
- **A·S-04/09 POS köprüsü zaten var** (`PosTerminalsPage.tsx:344–347`, `terminals.service.ts:160`). Ayrı yazdırma seçimi Yazıcılar sayfasında. **A·P-87/13, X-27/01–02 zaten var** (`PosPaymentMethodsPage.tsx:360`, `drawer.service.ts:99,126,176`). Ödeme tetiklemesi artık terminalde de kapatılabiliyor. Elle açma yetkisi değişmedi.
- **E·A-01/16–19, Y-13 zaten var** (`PosPrintSettingsPage.tsx:11,50`, `print-settings.ts:220–243`, `print-settings.spec.ts:37–43`). Kopya ayarı tekrar hesap baskısına da uygulandı. `print-terminal.service.ts` önceki tekrarları mutfak asıllarına katmıyor. `kitchen-routing.ts` başka şubenin ürün yazıcısının yerel kategori kuralını bastırmasını önlüyor.
- **E·A-02/02, /03, /10 ve B·S8 temel marş akışı zaten var** (`PosPrintSettingsPage.tsx:10,48–49`, `kitchen.service.ts:687–720`). **C·P3-06/16 süresi zaten var** (`kitchen.service.ts:853–854`, `apps/web/src/lib/posFloor.ts:500–509`). Kayıt zamanı fişin kuyruğa alındığı an.
- **E·S-01/01–16, X-06/01–13, E·S-10/04 zaten var** (`KdsPage.tsx:62–129`, `kds.service.ts:187–255`, `settings.ts:72,77`). X-06/14–16 için de 50 bildirim, karta gitme ve sıralı yenileme kodu mevcut (`kds.service.ts:236`, `KdsPage.tsx:88–93`, `useKitchen.ts:46–51`). Ses kapalıyken de yeni sipariş, değişiklik ve iptal uyarısı eklendi.
- **E·P-01/01–04 ve X-16/01–06 zaten var** (`PosLabelsPage.tsx:58–69,79–86`). Ürün seçimi, adet, A4 ve 60×40 mm PDF korundu. Yapıştırma sonucunda en fazla 500 ürün, ürün başına 100 ve toplam 1000 etiket kabul edilir.
- **X-19/02–04 ve Y-1, Y-2 temeli zaten var** (`kopru.js:93,147,196,240`, `kuyruk.js:16,54,87`). Bekleyen işler, basılmış kimlikler ve onaylar ayrı tutuluyor.

## Kardo'ya göre fazlamız ve varsayımlar

- Terminaldeki fiş hedefini ve iki köprüyü birlikte görmek, tekrarlı barkodları adede çevirmek ve sessiz KDS'de değişen ürünü okumak mümkün. Ürün ve kategori için istasyon sayfasında arama, görünenlerin tümünü seçme, kaldırma, kutuyu kapatma ve seçim özeti var. Gizli hedefler korunur.
- Kasa hesabında sıra elle seçilen yazıcı, açık hedefli kural, terminal, ardından şube. Arşivli terminal hedefi atlanır. Yazıcının sabit köprüsü terminal tercihi önündedir. Özel köprü kapalıyken başka köprüye kendiliğinden geçilmez. Kural adedi yazıcı adediyle çarpılır. Mevcut üst sınır 30.
- Kısmi bileşen gönderimi marş açık masada çalışır. Menü tek kalem olarak kayda geçer. Seçilmeyen kardeşler uygun atanmış marşta veya boş bir marşta bekler. Aynı marştaki eski siparişler kendiliğinden çıkmaz.
- Kâğıt yokluğu gibi yazım öncesi kesin hatalar tekrar denenebilir. Alındı onayı 5 saniye, baskı onayı 60 saniye içinde gelmezse ya da yazım yarıda kalırsa iş `FAILED / DELIVERY_UNKNOWN` olur. Yedek, tekrar ve aktarım durur. Aynı denemenin geç gelen `PRINTED` onayı geçerlidir. Çıktı ve köprü kuyruğu denetlenmeden yeni baskı istenmemeli. İptal köprüye ulaşmış veriyi geri çekmez.
- 1800 bandındaki `20270301001800_pos_terminal_yazdirma` göçü eski kayıtların yazıcı ve köprü tercihini boş, ödeme tetiklemesini açık bırakır. Yeni tablo yok. `GET /pos/printer-terminals?branchId=…` ile `PUT /pos/printer-terminals/:id` hesap ve şube kapsamında `POS_MANAGE` ister. Yayına alırken göç, üretilmiş istemci, API ve ajan aynı sürümle sınanmalı.

## Test sitesinde deneme

Yalnız deneme hesabı, yerel deneme köprüsü ve kurgusal ürünler kullanın. Satış ekranı panelinden başlayın.

1. Yazıcılar sayfasında boş cihaz adından çıkın. Hatayı görün. Şube varsayılanından farklı ikinci bir fiş yazıcısına 2 kopya verin. Terminale göre baskı bölümünde ikinci yazıcıyı seçin. Yazdırma köprüsünü değiştirin. POS köprüsünün aynı kaldığını doğrulayın. Başka hesapla bu terminal ve yazıcı görünmemeli.
2. Yazdırma ayarlarında fiş kopyasını 3 yapın. Müşteri kopyasını kapatın. Hızlı satış kapanış baskısını açın. Hesap, tekrar hesap ve kapanış için kuyrukta ayrı ayrı 6 kopya beklenir. İkinci yazıcı arşivlenince şube varsayılanı seçilmeli.
3. Ödeme yönteminde çekmece açıkken terminalden kapatın. Deneme ödemesi otomatik komut üretmemeli. Elle açma yetkisiyle masa veya adisyon menüsünden gerekçe verin. Komut kaydını kontrol edin.
4. İstasyonlarda ürün ve kategoriye farklı yazıcılar seçin. Aramada görünenleri topluca ekleyin ve kutuyu kapatın. Seçim özeti korunmalı. Tek satır menü, ayrı bileşenler ve marş açıkken masadan yalnız içeceği gönderin. Diğer kart beklemeli. İçeceği hazır ve servis edildi yapın. İkinci marşı gönderin.
5. KDS terminalinde PIN öncesi mutfak bağlantısını açın. Zili kapatıp yeni sipariş, değişiklik ve iptal oluşturun. Bildirim metinlerini ve kart hedefini kontrol edin. Elle zil modunda kasada numara girin. Şablonda Wi-Fi zil alanını açıp kapatın. Hesap fişinde serbest adresi ve yazı ailesini ön izleyin.
6. Etiketlerde aynı ürünün ana ve ek barkodlarını farklı ayırıcılarla, bir de bilinmeyen kodla yapıştırın. Algılanan sayı, seçilen ürün ve etiket toplamı farklı olabilmeli. Eşleşmeyen kodu kontrol edin. Seçimi temizleyince PDF ve baskı kapanmalı.
7. Deneme köprüsünde kâğıt bitti yanıtı ve onay kesintisini ayrı ayrı sınayın. Kesin hatada sonraki deneme, belirsiz teslimde uyarı ve kapalı tekrar beklenir. Yeniden bağlanmada ikinci çıktı oluşmamalı. Geç onay tek işin durumunu güncellemeli.

## Yapılmayanlar

- **Dış bağımlılık** — X-27/03–05, B·S3/05, E·P-01/05, E·S-06/09 için ağ, USB, fiziksel kâğıt, etiket ve çekmece teslimi doğrulanmadı. E·S-01/17 harici bildirim, E·S-10/05 Wi-Fi donanımı ve E·A-02/14 gerçek POS cihazı gerektiriyor. Sahte sağlayıcılar değişmedi. Yerel yazı aileleri cihaza kurulmadı. ESC/POS yerleşik karakterleri kullanır.
- X-19/01 çevrimdışıyken **yeni satış** üretme kısmı paket 05'e ait. Burada köprünün aldığı iş korunur. Ajanın mevcut son 5000 kimlik sınırı ve yerel diskin korunacağı varsayımı geçerli.
- A·P-54F/09–12, A·P-58F/12–15 için istasyon tarafı tamamlandı. Ürün ve kategori formlarına aynı seçicinin yerleştirilmesi ile A·P-54F/19 ve A·P-58F/25 üç durumlu etiket ayarı paket 09'a ait. Bu formlara dokunulmadı.
- E·P-04/16–17, /24–32 numaratör, E·P-08/08, /12 ve E·S-02/08 müşteri ekranı, E·P-10/15 QR menü etiketi, E·S-03/34 teslimat notu ve F·K-01/37 Android zili paket 07'nin yazıcı, istasyon ve KDS alanı dışında.
- PostgreSQL, port ve test sitesi gerektiren denemeler yöneticiye bırakıldı. Göç uygulanmadı. Gerçek cihaz ve saha testi olmadan fiziksel eşdeğerlik iddiası yok.

## Yönetici için uçtan uca testler

Yeni senaryolar `apps/api/test/pos-bridge.e2e-spec.ts`, `pos-kitchen.e2e-spec.ts`, `pos-kitchen-isolation.e2e-spec.ts` içinde. Test veritabanına ait `TEST_ADMIN_URL` tanımlıyken ek geri dönüş kontrolleriyle birlikte çalıştırın.

```sh
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-{bridge,kitchen,kitchen-isolation,print-queue,kitchen-courses,kds,drawer,labels,receipt}.e2e-spec.ts)
node --test --test-name-pattern='yazım sırasında yanıt kesilirse|yazdırma köprüsü|durum sorgusu' apps/kasa-ajani/test/yazdirma.test.js
```

## Yerel kontroller

API'de 14 dosyada 95 test ve 11 anlık görüntü, web'de 5 dosyada 129 test, kasa ajanında port gerektirmeyen 16 test geçti. İki POS-6 dosyasındaki 33 test ayrıca varsayılan süreyle geçti. API ve web tip denetimi ile `git diff --check` temiz. İlk geniş koşuda eksik adisyon kimliği olan zil testi verisi düzeltildi. Aynı koşuda 15 saniyeyi aşan adisyon onayı testi için geniş koşuda süre 40 saniye tutuldu. Mevcut satış testlerinde React `act` uyarıları görülüyor.

Bu çalışma ağacında bağımlılıklar eksikti. Kilit dosyası değişmeden yerel önbellekten `npm ci --offline --ignore-scripts --no-audit --no-fund` ile kuruldu. Prisma istemcisi önbellekteki motorlarla `npm run prisma:generate -w apps/api` üzerinden üretildi.

```sh
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/pos/(printing|kitchen)/')
(cd apps/web && npx --offline vitest run src/pages/panel/pos/pos6.test.tsx src/pages/pos/kds/pos6.test.tsx)
(cd apps/web && npx --offline vitest run --testTimeout=40000 src/pages/panel/pos/pos6.test.tsx src/pages/pos/kds/pos6.test.tsx src/pages/pos/{PosTicketOps,PosD1a,PosSalonExtras}.test.tsx)
node --test --test-name-pattern='ESC/POS kodlayıcı|SSE ayrıştırıcı|kalıcı yazdırma kuyruğu|terazi ve yapılandırma' apps/kasa-ajani/test/yazdirma.test.js
NODE_OPTIONS=--max-old-space-size=6144 npm run typecheck
git diff --check
```

## Değişen dosyalar

47 dosya.

```text
apps/api/prisma/migrations/20270301001800_pos_terminal_yazdirma/migration.sql
apps/api/prisma/schema.prisma
apps/api/src/pos/kitchen/courses.spec.ts
apps/api/src/pos/kitchen/courses.ts
apps/api/src/pos/kitchen/kds.service.ts
apps/api/src/pos/kitchen/kitchen-routing.spec.ts
apps/api/src/pos/kitchen/kitchen-routing.ts
apps/api/src/pos/kitchen/kitchen.service.ts
apps/api/src/pos/printing/drawer.service.ts
apps/api/src/pos/printing/print-queue-machine.spec.ts
apps/api/src/pos/printing/print-queue-machine.ts
apps/api/src/pos/printing/print-queue.service.ts
apps/api/src/pos/printing/print-terminal.service.ts
apps/api/src/pos/printing/print-types.ts
apps/api/src/pos/printing/printers.controller.ts
apps/api/src/pos/printing/printers.dto.ts
apps/api/src/pos/printing/printers.service.ts
apps/api/src/pos/printing/receipt-blocks.ts
apps/api/src/pos/printing/receipt-render.spec.ts
apps/api/src/pos/printing/receipt-render.ts
apps/api/src/pos/printing/terminal-print.spec.ts
apps/api/src/pos/printing/terminal-print.ts
apps/api/test/pos-bridge.e2e-spec.ts
apps/api/test/pos-kitchen-isolation.e2e-spec.ts
apps/api/test/pos-kitchen.e2e-spec.ts
apps/kasa-ajani/src/yazdirma/hata.js
apps/kasa-ajani/src/yazdirma/kopru.js
apps/kasa-ajani/src/yazdirma/suruculer/ag.js
apps/kasa-ajani/src/yazdirma/suruculer/usb.js
apps/kasa-ajani/test/yazdirma.test.js
apps/web/src/pages/panel/pos/pos6.test.tsx
apps/web/src/pages/panel/pos/printers/PosPrintQueuePage.tsx
apps/web/src/pages/panel/pos/printers/PosPrintersPage.tsx
apps/web/src/pages/panel/pos/printers/PosStationsPage.tsx
apps/web/src/pages/panel/pos/receipts/PosLabelsPage.tsx
apps/web/src/pages/panel/pos/receipts/PosTemplateEditorPage.tsx
apps/web/src/pages/pos/FloorMoves.tsx
apps/web/src/pages/pos/FloorScreen.tsx
apps/web/src/pages/pos/OpsMenus.tsx
apps/web/src/pages/pos/PinScreen.tsx
apps/web/src/pages/pos/PosSalonExtras.test.tsx
apps/web/src/pages/pos/kds/KdsPage.tsx
apps/web/src/pages/pos/kds/TerminalKitchen.tsx
apps/web/src/pages/pos/kds/pos6.test.tsx
apps/web/src/pages/pos/kds/useKitchen.ts
docs/pos-devir.md
docs/pos-eksik-e07.md
```
