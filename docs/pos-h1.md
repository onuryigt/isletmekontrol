# H1 • Canlı kıyas hataları

## Uygulama planı

Numaralar 14 Aralık görsel kıyasının “Bizde yeniden üretme” bölümüne ait.

1. D·E7–9, A·S-12/13, D·R3 (1–3, 24) • bölünmüş tahsilat, iade sonucu, geçmiş ve sıfır fiş.
2. A·S-01/02/03/05, B·S2 (4–6, 9, aday 15 ve 18) • dar ekran, menü, dil, eski seçim ve yazıcı mesajı.
3. D·E1/5/6, D·P3–7, D·R1/4 (7–8, 10–14, 23, 25, 37) • iptal ve zayi, günlük, şablon, gerekçe, zaman ve rapor tutarlılığı.
4. D·P11/12/14, D·E10, D·S1 (15–21) • puan ve izin, cari kapısı, rapor sekmesi, fiş pencereleri, geri alma ve sıralama.
5. D·S2, D·E11/13, D·R6, X-R03/05/07/08/13/14 (22, 26–34) • kasa sayımı, açık masa, tarihler, ölçü ve ödeme dağılımı.
6. E·S-05, F·H-01 (35–36, 38) • mola durumu, süre ve tablet taşması.
7. Her hata için önce neden ve düşen test, ardından düzeltme ve aynı test. Yeni özellik, göç ve dış bağlantı yok. Gerçek veritabanı koşusu yöneticiye ait.

## Bulgular ve yapılanlar

Kıyas raporunun yeniden üretme numaraları kullanıldı. “Aday” ilk 20 listesini gösterir. Kapsam mevcut davranışların düzeltilmesi. Satış kuralları, ödeme sağlayıcıları ve stok hareketlerine yeni bir akış eklenmedi.

| Bulgu | Neden ve sonuç | Test |
| --- | --- | --- |
| 1 | Kapanış fişin birikmiş para üstünü okuyordu. Kasa, yerel ikinci ekran ve bağlı müşteri ekranı son başarılı tahsilatın kendi para üstünü kullanıyor. 25 + 0 TL için 0 TL, 15 + 5 TL için 5 TL. | PaymentScreen, pos/kiyas, pos-split ve pos-display |
| 2–3 | İade penceresi kapandığında alttaki ödeme sonucu kalıyordu. Eşleşen sonuç kapatılıyor, o iadeye ait fark bildiriliyor. Geçmiş satırında iade ve net, toplamda brüt ve net görünüyor. | PaymentScreen, PosD1a, pos/kiyas |
| 4, 6, aday 15 | Hızlı satışın tek satıra zorlanan başlığı telefonda sarılıyor. PIN yardım metinleri seçili dili izliyor. Telefonla giriş düğmesi karekodu ortalıyor. | RemoteApproval, PosD1a |
| 7–8 | Üst satırın tutarı ücretli seçimleri kapsamıyordu. İptal anında birlikte kaldırılan seçenekler iç içe olsa da toplanıyor. Önceden değiştirilmiş seçim sayılmıyor. Birleştirme günlüğünde kaynak numarası var. | pos/kiyas, mirror |
| 9, aday 18 | Artık seçilemeyen set bileşeni reddedilince seçim kapanıp menü yenileniyor. Normal ürünün düzenlenebilir seçim hatası açık kalıyor. Yazıcı mesajı 200 karakterde duruyor. | PosScreen, pos6 |
| 10, 11, 13 | Uygulama sayacının kaldırılan ve değişen indirimleri içerdiği açıklandı. X alana Y şablonunda koşulsuz genel indirim kaydı engellendi. Hedef ürün yoksa saat uyarısı kalktı. | posOps, posPromos, promotions-4b |
| 14 | İptal / zayi miktarı ödenmemiş adetle sınırlı. Adet değişince eski hata temizleniyor. | PosTicketOps |
| 15–17, 20 | Puan kaydı alım iznini açmıyor. Kapalı caride arama, bekleme ve seçim uyarısı kalkıyor. Telefonda puan ve izin için alan açıldı. Etkin rapor sekmesi görünür alana kayıyor. | posPayments, PaymentScreen |
| 18 | Ödeme çekmecesi ve yöntem seçimi fiş penceresinin üzerinde. Fare ve Enter ayrı ayrı tek istek gönderiyor. | receipts |
| 19, 23 | Kendi açık fişinde panelden gerekçeli kaldırma taslak silme sayılıyordu. İptal olarak kaydedilerek geri alma ve silinen ürünler kapsamına giriyor. | pos/kiyas, pos-panel-tickets |
| 21 | Azalan yön iletilmiyordu. Fiş numaraları sayfalamadan önce sayısal karşılaştırılıyor. 8-İ1, 8 ile 10 arasında. Numarasızlar her yönde sonda. | receipts, pos/kiyas |
| 22, 34 | Gün defteri ve şube dağılımı eski ödeme türleriyle sınırlıydı. Cari dahil kayıtlı yöntemler sütunlara giriyor. | sales/kiyas |
| 24 | Tutarı sıfır olan kapanışta kasa ve müşteri ekranı tahsilat ve para üstü mesajı göstermiyor. İkram belirtiliyor. | PaymentScreen, pos6 |
| 25, 37 | Kaleme yazılmış kampanya ve kalemlere paylaştırılmış fiş indirimi raporlarda adını koruyor. Eski fişlerde ad ve sebep eksikse aynı hesaptaki aynı fişten okunuyor. Kalemlerden özete aktarımda tutar eşleşmesi aranıyor. | mirror, sales/kiyas, sales-depth |
| 26, 31, 32 | Açık fişte satış anı kapanış gibi gösteriliyordu. Kapanış ve süre boş. Kartlar kapanan adisyonları saydığını belirtiyor. | sales/kiyas, sales-depth |
| 27 | Dökümden toplama geçince kuruşlar korunuyor. Toplamı değiştirip geri dönünce fark için onay isteniyor. | finance |
| 28–30, 33 | Ürün kapsamı olmadan adet pasif. Karşılaştırmada gelecek günler hem arayüzde hem sunucuda engelleniyor. Boş dönemde zirve yok. | salesReports, sales/kiyas |
| 35 | Kiosk kodunun başarı mesajı sonraki giriş, çıkış veya mola işlemiyle temizleniyor. | attendanceExtras |

## Varsayımlar ve sonraki aşamalar

- Sunucu ödenen ve bekleyen tutarları tahsilat satırlarından toplar. Kalan, toplamdan bunlar düşülünce bulunan tutardır. Bahşiş satış borcuna eklenmez. Başarısız ve iptal edilmiş hareketler son para üstünü değiştirmez. Fişin `changeGiven` alanı tarihsel toplam olarak kalır. Kasa sonucu ve müşteri ekranı `payments[].change` kullanır. Bağlı ekran istemcinin gönderdiği para üstüne güvenmez.
- Net fiş tutarı brüt adisyon tutarından iadeler düşülerek hesaplanır. İade ödeme kaydını silmez. Kapanış sonrası PIN veya masalara dönüş ayarı korunur.
- Hazır şablon bilgisi taslakta yaşar. Genel promosyonlar geçerliliğini korur. Kullanım sayacı işlem günlüğünü, indirim raporu satışta kalan indirimi gösterir.
- Tarih sınırı sunucunun şube kapsamındaki günüdür. Yeni karşılaştırma testleri sabit günlerle çalışır. Fiş numarası sıralaması filtreye uyan kimlik ve numaraları bellekte sıralar, ayrıntıları yalnız seçilen sayfa için getirir. Çok geniş tarih aralıklarında maliyet izlenmeli.
- Hesap sınırı mevcut işlem bağlamı ve yetkili şubelerle korunuyor. Yeni sorgular için hesap ve şube denetimleri, yabancı hesabın müşteri ekranına fiş gönderememesi ve indirim raporunda diğer hesabı görememesi sınanıyor. Yeni uç veya göç yok. Göç bandı ayrılmadı.
- Kardo kıyasında görünür farklar son tahsilatı gösteren iki ekran, iadenin net etkisi, seçenekli iptal tutarı ve kaynak adisyon numarasıdır. Yeni bir canlı kıyas yapılmadı, sayfa üstünlüğü iddiası yok.

## Yerel doğrulama

Bağımlılık dizinleri bu çalışma kökünde yoktu. Kilit dosyası aynı olan yerel çalışma ağacındaki kurulu bağımlılıklar buraya kopyalandı ve Prisma istemcisi çevrimdışı üretildi. Yeni paket ya da kilit dosyası değişikliği yok.

- Jest birim koşusunda 11 dosyada 114 test geçti.
- Vitest bileşen ve yardımcı işlev koşusunda 15 dosyada 317 test geçti.
- API ve web tip denetimi ile `git diff --check` geçti.
- Önce yalnız hatayı gösteren test, düzeltmeden sonra ilgili dosyalar birlikte koşuldu. Yeni ve değişen veritabanı testleri bu sayılara dahil değil.

```sh
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern='kiyas.spec|mirror.spec|promotions(-4b)?.spec|tickets-payment.spec|d1a.spec|split.spec|pricing.spec|payments.spec|sales-depth.*spec|breaks.spec|ticket-ops.spec|sales-reports.spec')
(cd apps/web && npm_config_offline=true npx vitest run --maxWorkers=2 --minWorkers=1 PosScreen.test.tsx PosD1a.test.tsx PosTicketOps.test.tsx RemoteApproval.test.tsx PaymentScreen.test.tsx paymentModel.test.ts pos6.test.tsx receipts.test.tsx finance.test.tsx posPayments.test.tsx posPromos.test.tsx posOps.test.tsx salesReports.test.tsx attendanceExtras.test.tsx)
NODE_OPTIONS=--max-old-space-size=6144 npm_config_offline=true npm run typecheck
git diff --check
```

## Değişen dosyalar

- `apps/api/src/pos/kiyas.spec.ts`
- `apps/api/src/pos/mirror.spec.ts`
- `apps/api/src/pos/mirror.ts`
- `apps/api/src/pos/printing/customer-display.service.ts`
- `apps/api/src/pos/promotions-4b.spec.ts`
- `apps/api/src/pos/promotions.ts`
- `apps/api/src/pos/receipts.service.ts`
- `apps/api/src/pos/ticket-ops.ts`
- `apps/api/src/pos/tickets.service.ts`
- `apps/api/src/sales/kiyas.spec.ts`
- `apps/api/src/sales/sales-depth.service.ts`
- `apps/api/src/sales/sales-reports.service.ts`
- `apps/api/test/pos-display.e2e-spec.ts`
- `apps/api/test/pos-panel-tickets.e2e-spec.ts`
- `apps/api/test/pos-split.e2e-spec.ts`
- `apps/api/test/sales-depth.e2e-spec.ts`
- `apps/web/src/lib/posD1a.ts`
- `apps/web/src/lib/posPromos.ts`
- `apps/web/src/lib/receipts.ts`
- `apps/web/src/lib/salesReports.ts`
- `apps/web/src/pages/panel/PosReceiptActions.tsx`
- `apps/web/src/pages/panel/finance/ClosingFormDialog.tsx`
- `apps/web/src/pages/panel/finance/finance.test.tsx`
- `apps/web/src/pages/panel/pos/OpsLists.tsx`
- `apps/web/src/pages/panel/pos/PosPaymentReportsPage.tsx`
- `apps/web/src/pages/panel/pos/PosStaffPointsPage.tsx`
- `apps/web/src/pages/panel/pos/posOps.test.tsx`
- `apps/web/src/pages/panel/pos/posPayments.test.tsx`
- `apps/web/src/pages/panel/pos/posPromos.test.tsx`
- `apps/web/src/pages/panel/receipts.test.tsx`
- `apps/web/src/pages/panel/sales-reports/SalesReportPage.tsx`
- `apps/web/src/pages/panel/sales-reports/salesReports.test.tsx`
- `apps/web/src/pages/pos/HistoryScreen.tsx`
- `apps/web/src/pages/pos/PaymentDialog.tsx`
- `apps/web/src/pages/pos/PinScreen.tsx`
- `apps/web/src/pages/pos/PosD1a.test.tsx`
- `apps/web/src/pages/pos/PosScreen.test.tsx`
- `apps/web/src/pages/pos/PosTicketOps.test.tsx`
- `apps/web/src/pages/pos/ReasonDialog.tsx`
- `apps/web/src/pages/pos/RemoteApproval.test.tsx`
- `apps/web/src/pages/pos/SaleScreen.tsx`
- `apps/web/src/pages/pos/TerminalQr.tsx`
- `apps/web/src/pages/pos/display/CustomerDisplayPage.tsx`
- `apps/web/src/pages/pos/kds/TerminalKitchen.tsx`
- `apps/web/src/pages/pos/kds/pos6.test.tsx`
- `apps/web/src/pages/pos/payment/AccountsScreen.tsx`
- `apps/web/src/pages/pos/payment/PaymentScreen.test.tsx`
- `apps/web/src/pages/pos/payment/paymentModel.ts`
- `apps/web/src/pages/pos/payment/usePayments.tsx`
- `apps/web/src/pages/pos/useTicketOps.tsx`
- `apps/web/src/pages/staff/MyAttendancePage.tsx`
- `apps/web/src/pages/staff/attendanceExtras.test.tsx`
- `docs/pos-h1.md`

## Yapılmayanlar

- **4 (masa planı), 5** • Masa planı üst çubuğu bu sürümde zaten sarılıyor. Hızlı menü geçişinde bir defalık farklı ekran açılışı tekrar üretilemedi. Bu iki duruma değişiklik yapılmadı.
- **12** • Haftalık aralığın son dakikası dışarıda, tarihli bitişin tam anı içeride. Fark kodda var. Bunun hata olduğu doğrulanamadığından kampanyanın geçerlilik kuralı değiştirilmedi.
- **36** • Görselde 1 dk, Net süre sütununa ait. Mola sütunu boş, ayrıntı 0 dk. Aynı mola için iki farklı süre doğrulanmadı.
- **38** • Tablet taşması 56. paketin vardiya planı dosyasında. Dosyaya dokunma yasağı nedeniyle müdahale edilmedi.
- **Özellik, bu işte yapılmadı** • Aday 8–13 için masa planından kasa kapanışı, iki menüye gider, terminalden vardiya raporu, mutfak ve yazıcı araçlarına ayrı ad, cari kurulum eksikleri ve komutların sabit yeri. Aday 17 için tekrarlı set ürünlerinde ayrı not. Aday 19 için yeni net sayaç, 22 için ayrı cari tahsilat dökümü, 32 için yeni açık adisyon kartı, 37 için yeni indirim kırılımı eklenmedi.
- Geçmişte taslak sayılmış silmeler ve kaydedilmiş silinen ürün tutarları topluca değiştirilmedi. Gerçek ödeme, yazıcı, müşteri cihazı, canlı tarayıcı ve dış servis denenmedi. Bileşen testleri jsdom kullanır. Piksel ölçümü ve fiziksel dokunma doğrulaması açık.
- Port ve PostgreSQL isteyen uçtan uca testler yönetici koşusuna bırakıldı. Kurulu test veritabanı için aşağıdaki komutta `TEST_ADMIN_URL` ortamdan gelir.

```sh
cd apps/api
npx jest --watchman=false --runInBand --selectProjects db --testPathPattern='pos-(split|display|panel-tickets|refund|d1a)|sales-depth'
```
