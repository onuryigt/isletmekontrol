# POS eksik kapatma 13 · Sadakat ve personel alımı

## Uygulama planı

### Birleştirme denetimi

1. X-L04–06 ve D·P11 için E14 izin kayıtlarını, E13 sadakat ve personel tablolarını ve iki göç bandını koru.
2. D·P11 için dar ekranı şube puanı ve sayfalamayla birleştir. Puan girişi personel iznini değiştirmesin.
3. D·P8 ve X-03 için baş harf süzgeci ve yeni müşteri formu cari yetkisine uysun. Geç gelen liste yanıtını dene.
4. A·S-07, D·E2, D·E7–8 için yazdırma ve sadakat kısayollarını, bağlantı kesildiğinde ödülün engellendiğini, nakdin tek kez eşitlendiğini ve son tahsilatın para üstünü doğrula.

### Paket kapsamı

Kıyas raporu §2, §3 ve §7 paket 13. P0 bulunmadı. Önce P1, ardından P2 ve yerel görünüm seçenekleri.

1. X-04/10–15, A·S-07/09, D·E2/08 — kasada kademe, kalan, sadakat kartı ve kullanım.
2. X-L01/11–12, X-L02/02–05, X-04/05–06 — ürün, kategori ve tüm ürünlerle ayrı kazanım ve ödül listeleri. Kuruşla para puan, iade ve eşzamanlı harcama.
3. A·P-129/05, X-M02/01–09, D·P11/09–16 — günlük içecek hakkı, QR, kabul, ret, ödeme sonucu, kayıt ve sayfalama.
4. X-03/04–10, X-08/11 — yerel yükleme talebi, tutar kısayolları, QR ve durum. Gerçek ödeme dış bağımlılık.
5. X-L01/01–10,19–22, X-L02/06–08, X-L03/05–33, A·P-87/22 — kurulum, tur, yöntemler, kart ve cüzdan görünümleri, katılım. Platforma kayıt dış bağımlılık.
6. X-L04/01–08, X-L05/08–12, X-L06/09–13 — fişler, hareketler ve kart kayıtları.
7. D·P8/06–09, X-03/01–03 — yeni cari, baş harf, tahsilat indirimi ve net tutar.
8. Hesap sınırı, iade, yarış, bileşen ve tür denetimi. Paket 12, 14, 53–56 ile dış hizmetlere kalanları ayrı listele.

55. aşamadaki sadakat dosyaları korunur. POS uzantısı mevcut üye kartı ve hareket defterini kullanır.

## Sonuç ve varsayımlar

Panelde **Satış ekranı → Kasada sadakat** yolunu açın. Adres `/panel/sadakat/kasa`. POS ve sadakat modülleri açık olmalı. İşletme düzeyinde `LOYALTY_MANAGE` gerekir. Kurulum yazma ve ödeme yöntemlerini değiştirme için ayrıca `POS_MANAGE` aranır. 55. aşamanın üye, rapor ve program ekranları yerinde duruyor. Harcama sınırları ve süre dolumu için mevcut programa bağlantı var.

- POS ürün modu mevcut POINTS defterini kullanır. Ürün puanı adettir, para puanda bir puan bir kuruştur. POS ayarından bakiyesi olan işletmede birim değişimi engellenir. Ürün puanı kuralları yalnız POS satışları içindir. Kasada üye bağlayıp satış ekranından işlem yapın. Önceki personel sayfasında elle puan verme ve kullanma eski oranla çalışmaya devam eder.
- Bronz, Gümüş, Altın, Platin ve Elmas eşiklerini puanda 0, 1.000, 2.500, 5.000 ve 10.000, damgada 0, 10, 25, 50 ve 100 kabul ettim. Hesap net kazanıma dayanır. Harcama kademeyi düşürmez. Yüzde indirimde puan kazanımı olmadığı için yeni üyeler Bronz kalır.
- Aynı kalemde ilk dönen adet ödüldür. Ücretli adedin kazanımı ancak kendisi iade edilince düşer. Ürün maliyeti ve kazanımı satış anına göre hesaplanır. Ödül maliyeti ödeme dağılımında, kazanım ve program türü adisyonda saklanır. Eski fişte saklanmamış mod boş gösterilir. İadeden önce harcanmış kazanımı da geri alırız. Bu durumda bakiye eksiye düşebilir, yeni ödül için yeterli bakiye gerekir.
- Açık adisyonun sadakat ödemesi defterde harcanmıştır ve beklemede görünür. Aynı tutar ikinci kez düşülmez. Yetersiz bakiye veya ödül kuralı reddi ayrı kaydedilir. Filtrede **Reddedildi** bu talepleri, **Geri alındı** ters çevrilen hareketleri gösterir.
- Günlük ücretsiz içecek personel ve işletme başına seçilen bir ürünün bir tam adedidir. Şubenin yerel günü geçerlidir. Kalan adetler önce günlük, sonra biriken puandan düşer. Aynı gün ödeme silinirse hak döner. Personel tüketimi mevcut kural gereği nakit iade edilmez.
- Cari indirim tutar olarak girilir. `POS_ACCOUNT_MANAGE`, `POS_DISCOUNT` ve `POS_APPROVE` gerekir. İndirimli brüt borç tutarı cari borcu aşamaz. Kasaya net tutar girer, indirim ayrı düzeltme hareketidir. Eski terminaller için yalnız ad gönderen çağrı korunur. Yeni form ad, soyad ve telefon ister.
- Kurulumu sıfırlamak düzenleme formunu değiştirir. Kaydedilmeden sunucuya gitmez. Hareketler, kartlar ve bakiyeler silinmez. İşletme katılım QR’ı personel oturumundaki kayıt ekranını açar. Kampanya izni üyelik rızasından ayrıdır.

## Kapatılan satırlar

API kaynakları `apps/api/src/pos`, web sayfaları `apps/web/src/pages` altında. Test sütununda **birim** `loyalty-products.spec.ts`, **web** `panel/pos/posLoyalty.test.tsx`, **db** `test/pos-e13.e2e-spec.ts` anlamındadır. Aynı akışın satırları birlikte sınanır. Veritabanı senaryoları yazıldı, henüz çalıştırılmadı.

| Öncelik ve kimlik | Sonuç ve dosyalar | Test |
|---|---|---|
| P1 A·S-07/09, P2 D·E2/08 | Adisyon simgesi ve işlem menüsü. Üye bağlıysa ödeme, bağlı değilse müşteri seçimi açılır. `TicketPanel.tsx`, `OpsMenus.tsx`, `SaleScreen.tsx`, `useTicketOps.tsx` | web A·S-07 |
| P1 X-04/10–15 | Beş kademe, sonraki kademeye kalan, ayrılmış puan ve kullanım sonrası bakiye. `loyalty-products.ts`, `loyalty-pay.ts`, `LoyaltyPay.tsx` | birim eşikler ve yarış, web X-04, db |
| P1 X-L01/11–12, X-L02/02–05, P2 X-04/05 | Kazanım ve ödül listeleri ayrı. Tek ürün, kategori ve tümü, ürün başına puan, ödül için tek adet ve sunucuda tutar kontrolü. `PosLoyaltyProgramPage.tsx`, `pos-loyalty.controller.ts`, `loyalty-products.ts`, `loyalty-pay.ts`, `tickets.service.ts`, `payments.ts`, `usePayments.tsx` | web X-L01, X-04, birim ürün ve karma iade, db |
| P1 A·P-129/05 | Kişiye içecek atama, kalan hak, kasada PIN ve QR ile kullanım, aynı gün iptal. `PosStaffWalletsPage.tsx`, `MyStaffPointsPage.tsx`, `staff-points.ts`, `staff-points.service.ts` | web A·P-129, birim gün değişimi, db |
| P1 X-M02/03,06,08–09 | Personel webinde Puanım → tara, onay öncesi kalanı gör, reddet veya onayla, kasadan kesin sonucu bekle. Aynı QR’a ikinci karar ve farklı QR üzerinden tamamlama engellenir. `QrScanPage.tsx`, `MyStaffPurchasePage.tsx`, `StaffPurchase.tsx`, `staff-points.controller.ts`, `staff-points.service.ts` | web X-M02, db |
| P1 X-03/04–10, X-08/11 | Yerel kısım tamamlandı. İşletme anahtarı, tutar, 100/250/500 TL, QR, üç saniyelik durum sorgusu, beş dakika geçerlilik. `AccountsScreen.tsx`, `accounts.service.ts`, `PosLoyaltyProgramPage.tsx` | web X-03, X-L01, db |
| P1 X-L04/01–08 | Sadakat adisyonları, numara, tarih, üye, mod, net sadakat indirimi, ayrıntı ve arama. İşletme ve üye eşleştirmesi fiş veya defter kaydından yapılır. `PosLoyaltyRecords.tsx`, `pos-loyalty.controller.ts` | web X-L04–06, db |
| P2 A·P-87/22 | Programı etkin kaydettiğinizde eksik sadakat ödeme yöntemi oluşturulur. Mevcut yöntem çoğaltılmaz. `pos-loyalty.controller.ts` | db ilk kurulum ve ödül ödemesi |
| P2 D·P8/06–09, X-03/01–03 | Yeni cari, ayrı ad ve soyad, telefon kontrolü, Türkçe baş harf, indirim ve net tahsilat. `AccountPicker.tsx`, `AccountsScreen.tsx`, `pos5-extras.dto.ts`, `accounts.service.ts` | web D·P8, db |
| P2 D·P11/12–16, çizelge Y-20 | İlk, önceki, sonraki, son sayfa, satır sayısı ve şube puanı düzenleme. Şube boş değeri işletme puanına döner. `PosStaffPointsPage.tsx`, `posPayments.ts` | web D·P11 ve Y-20 |
| P2 X-L01/01–10,19–22, X-L02/06–08 | Genel bakış, kurulum ve sıfırlama, sekiz adımlı ileri geri tur, dört mod, kart, üç canlı önizleme, yöntemleri tek listede kaydetme ve iptal. `PosLoyaltyProgramPage.tsx`, `pos-loyalty.controller.ts` | web X-L01–03, db |
| P2 X-L03/05,09,27–33, P3 X-L03/06–08,14–26 | Tema, konum, Apple ve Samsung için ayrı PNG veya metin, ızgara, ÜYE ve ÖDÜL ilerlemesi, örnek kod, Samsung rengi, işletme QR indirme. Yedi tema ve altı simge. `PosLoyaltyProgramPage.tsx`, `pos-loyalty.controller.ts` | web X-L03 |
| P2 X-L05/08–12 | Durum, bekleyen ve reddedilen talepler, ad veya telefonla arama. `PosLoyaltyRecords.tsx`, `pos-loyalty.controller.ts`, `tickets.service.ts` | web X-L04–06, db karma ve yarış |
| P2 X-L06/09–13 | Yerel cüzdan kaydı, izinli e-posta arama, doğrulama ve kampanya izni süzgeçleri, e-posta ve izin sütunları. Adres değişince doğrulama sıfırlanır. `PosLoyaltyRecords.tsx`, `pos-loyalty.controller.ts` | web X-L04–06, db iki hesap |

## Zaten var

- X-04/06 para puan zaten var (`apps/web/src/pages/panel/loyalty/LoyaltyProgramPage.tsx:127`, `apps/api/src/loyalty/loyalty.ts:45`, `apps/api/src/pos/loyalty-pay.ts:121`). Mevcut hesap yeni mod seçimiyle birlikte korunur. `loyalty.test.tsx` ve `pos-loyalty-pay.e2e-spec.ts`.
- D·P11/09–11 odak kaybı, anahtar ve kategori önizlemesiyle onay zaten var (`apps/web/src/pages/panel/pos/PosStaffPointsPage.tsx:200`, `:181`, `:317`). `posPayments.test.tsx:191`, `:216` ve yeni odak testi.
- X-M02/01–02,04–05,07 personel webinde QR, gerekli ve mevcut puan, eksik puan ve onay zaten var (`apps/api/src/pos/staff-points.service.ts:138`, `apps/web/src/pages/staff/MyStaffPurchasePage.tsx:76`, `:84`, `:120`). `myStaffPoints.test.tsx:80` ve `:87`. Yerel mobil uygulama için ayrıca aşağıya bakın.
- X-04/16–17 raporda belirsizdi. Açık adisyonda kullanımın anında düşmesi zaten var (`apps/api/src/pos/loyalty-pay.ts:220`). Harcama öncesi üye satırı kilidi, tekrar okuma ve ayrılan tutar görünümü eklendi.

## Kardo’ya göre fazlamız ve devir

Ödül seçiminde ödeme sonrası bakiye, açık fişlerde ayrılmış puan ve sıradaki kademe aynı pencerede. Ödül iadesi nakde karışmaz. Kural değişse de ilk satışın kazanımı saklanır. Günlük içecek iki onay arasında kullanılmışsa yeni QR gerekir. İkinci işlem personelin onayladığından fazla puan düşemez.

Göç `apps/api/prisma/migrations/20270301002100_pos_sadakat_personel/migration.sql`. Üç yeni tablo için hesap süzgeci ve zorunlu satır güvenliği var. Üye anonimleşince cüzdan iletişim kaydı silinir. Test ortamında göçü uygulayıp Prisma istemcisini üretin. Paket 14, adisyonun `loyaltySnapshot` verisini ve ödemenin `allocation` bilgisini kullanabilir. Personel puanları ayrı defterdedir.

## Test kapısı

### Birleşik çalışma kopyası

E14 e-posta izni ile E13 cüzdanı ayrı kaldı. Adisyon servisi silinen kalemleri satışa yansıtırken ürün kazanımını da işler. Puan düzenlemesi personel iznini açmaz. Dar ekranda şube seçimi ve sayfalama kullanılabilir. Cari yetkisi reddedilirse eski arama yanıtı listeyi geri getiremez.

Başlık ve menü aynı sadakat işlemini açar. Ödül seçildikten sonra bağlantı kesilirse puan ödemesi kuyruğa girmez. `TerminalE08.test.tsx` aynı adisyonda 60 TL borca 100 TL nakit alındığında iki ekranda da 40 TL para üstünü sınar. `PosOfflinePayment.test.tsx` önceki tahsilatın para üstünün ikinci kez gösterilmediğini ve bağlantı gelince tek ödeme yazıldığını sınar. Sunucuda adisyonun toplam para üstü korunur.

```sh
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/(pos/|loyalty/loyalty.spec|db/tenant-filter.spec)')
(cd apps/web && npm_config_offline=true npx vitest run src/pages/pos/ src/pages/panel/pos/posLoyalty.test.tsx src/pages/panel/pos/posPayments.test.tsx src/pages/staff/myStaffPoints.test.tsx --maxWorkers=2)
NODE_OPTIONS=--max-old-space-size=5200 npm run typecheck
git diff --check HEAD
git grep -nE '^(<<<<<<<|=======|>>>>>>>)' -- apps docs
```

Birleşimde Prisma şeması ve iki uygulamanın tür denetimi geçti. İlgili 54 API dosyasında 496 test, 30 web dosyasında 450 test geçti. İlk Jest koşusunda çoğul `--testPathPatterns` seçeneği kapsamı daraltmadığı için bütün birim testleri çalıştı. 1.214 test geçti. `observability/error-reporter.spec.ts` içindeki üç test yerel port açılamadığı için başarısız oldu (`listen EPERM`). Yukarıdaki komut bu depodaki Jest sürümüne uygun tekil seçeneği kullanır.

### E13 dalındaki ilk koşu

Bu çalışma klasöründe bağımlılık dizinleri yoktu. Aynı kilit dosyasına sahip e03 çalışma klasöründe kurulu paketlerin yerel kopyaları kullanıldı. Kaynaklar ve kilit dosyası değişmedi. Yeni paket kurulmadı. Aşağıdaki komutlar depo kökünden çalıştırıldı.

```sh
CHECKPOINT_DISABLE=1 PRISMA_GENERATE_SKIP_AUTOINSTALL=1 npm_config_offline=true npm run prisma:generate -w apps/api
(cd apps/api && npm_config_offline=true NODE_OPTIONS=--max-old-space-size=5000 npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/loyalty-products.spec.ts src/pos/pos5-kinds.spec.ts src/pos/pos5-registration.spec.ts src/pos/split.spec.ts src/pos/tickets-payment.spec.ts src/loyalty/loyalty.spec.ts src/db/tenant-filter.spec.ts)
(cd apps/web && npm_config_offline=true npx vitest run src/pages/panel/pos/posLoyalty.test.tsx src/pages/panel/pos/posPayments.test.tsx src/pages/staff/myStaffPoints.test.tsx src/pages/pos/payment/PaymentScreen.test.tsx src/pages/panel/loyalty/loyalty.test.tsx --maxWorkers=2)
NODE_OPTIONS=--max-old-space-size=5200 npm run typecheck
npm_config_offline=true NODE_OPTIONS=--max-old-space-size=5200 npm run build -w apps/web
git diff --check
```

Prisma istemcisi üretildi. API birim testlerinde 7 dosyada 74, web bileşen testlerinde 5 dosyada 56 test geçti. API ve web tür denetimleri, web üretim derlemesi ve fark denetimi geçti. Vite bazı çıktı dosyaları için 500 kB boyut uyarısı verdi.

Birim yarış testinde iki çağrı önce 100 puan okur. Kilitten sonraki değerler 100 ve 0 olur. Yalnız bir harcama kaydı oluşur. Bu testte satır kilidi taklit edilir. Gerçek PostgreSQL kilidini ve işlem sınırlarını aşağıdaki e2e sınar.

### Yöneticinin çalıştıracağı e2e

`TEST_ADMIN_URL` test kümesinin yönetici bağlantısı olacak şekilde ortamda tanımlıyken çalıştırın. Test düzeneği kendi veritabanını kurar.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-e13.e2e-spec.ts test/pos-loyalty-pay.e2e-spec.ts test/pos-staff-points.e2e-spec.ts test/pos-account-limit.e2e-spec.ts test/pos-refund.e2e-spec.ts test/pos-day-end.e2e-spec.ts test/pos-offline-payment.e2e-spec.ts test/pos-offline-replay.e2e-spec.ts test/rls-coverage.e2e-spec.ts)
```

Yeni `apps/api/test/pos-e13.e2e-spec.ts` iki hesap, şube ve yetki sınırlarını, ürün kazanımını, kural değişiminden sonra parçalı iadeyi, karma ödül iadesini, tek bakiyeye iki komutu, kart iznini, personel PIN iptalini, QR reddini, günlük hak yarışını, aynı isteğin tekrarını ve indirimli tahsilatı sınar. QR yükleme durumunda bakiye artmamalı.

## Test sitesinde denenecekler

1. Satış ekranı, Finans ve Sadakat modüllerini açın. Cari hesabı ve şube personel puanını işletme ödeme ayarlarından açın. Deneme şubesinde iki farklı ürünü 20 TL yapın. Personel puanı ödeme yöntemi yoksa ekleyin.
2. **Kasada sadakat** ekranında sekiz adımlı turu deneyin. Ürün puanı modunda ilk ürüne 501 puan, ikinci ürüne 1.002 puan ödül maliyeti verin. Kategori ve tüm ürünler düğmelerini, hariç tutulan yöntemleri, kart önizlemelerini ve QR indirmeyi deneyin. Nakit açık kalsın. Cari QR talebini ve programı etkinleştirip kaydedin.
3. Yeni deneme üyesinin kartını bağlayıp ilk üründen iki adet nakitle satın. Üyede 1.002 puan ve Gümüş görünmeli. Aynı kartı iki kasadaki ayrı ödül fişine bağlayıp iki ödemeyi birlikte deneyin. Biri kabul edilmeli, diğeri reddedilmeli, bakiye sıfır olmalı. Reddedilen isteği hareketlerde arayın.
4. Ödül fişini iade edin. Bakiye 1.002 olmalı. Kazanım kuralını 10 yapın. İlk fişin bir adedini, sonra kalanını iade edin. Sırayla 501 ve 0 kalmalı. Karma fişte ödülü önce, ücretli ürünü sonra ödeyin. Ödül kalemini iade edince nakit tahsilatı değişmemeli.
5. Kartlar sekmesinde örnek `.invalid` adresi ve izin kaydedin. İzinle arayın, sonra izni geri alıp aynı aramayı tekrarlayın. İkinci arama boş dönmeli. Başka hesaptan kart ve fiş kayıtları görünmemeli.
6. Personel ürün puanlarında şube puanını yazıp boşaltın. İşletme puanı geri gelmeli. Personel indirimlerinde ücretsiz içeceği seçin. **Puanım** sayfasından QR okutun, reddedin. Yeni isteği onaylayın. Kasada tamamlanınca kalan puanı kontrol edin. Aynı gün ikinci ücretsiz kullanım engellenmeli.
7. Yeni müşteri formunda telefonu boş bırakın, sonra doldurun. Baş harfle bulun. 100 TL borca 10 TL indirim uygulayın. Cari kapanmalı, tahsilat 90 TL olmalı. Yükleme QR’ında 100, 250, 500 TL ve serbest tutarı deneyin. Süre sonunda bakiye değişmemeli.

## Yapılmayanlar

- **Birleştirme** — PostgreSQL ve port gerektiren testler yöneticiye kaldı. E13 e2e dosyasına kısmi ödemeden sonra çevrimdışı nakit kapanışının iki kez gönderildiği senaryo eklendi. İkinci gönderimde kazanım ve para üstü değişmemeli, başka hesap işlem anahtarını görememeli.
- **Dış bağımlılık** — X-03/04–10 ve X-08/11 için banka veya ödeme hizmeti, imzalı sonuç ve mutabakat yok. QR yalnız yerel taleptir. X-L03/11–12 için Apple ve Samsung cüzdanına gerçek kart eklenmedi. Platform hesabı, sertifika ve imzalama gerekir. X-L03/10 doğrulama tercihi ve X-L06/10 süzgeci var. Adres sahipliğini kanıtlayan e-posta gönderimi ve doğrulama bağlantısı yok. Hiçbir adres kendiliğinden doğrulanmış sayılmaz. SMS ve push sağlayıcılarına dokunulmadı.
- **Kapsam sınırı** — X-M02/01–09 personel webinde ele alındı. 53–56 dosyaları korunduğu için yerel uygulamada değişiklik yok. F·M-02/20 yönetici uygulaması paket 11, X-M01/05,21 müşterinin kendi uygulaması paket 12, D·P13/01 ödeme raporu ayrımı paket 14 kapsamındadır. F·H-01/55 personel hedef primidir. X-L03/13 için müşterinin kendi başına kaydolduğu herkese açık bir sayfa yapılmadı. Katılım personel üzerinden yürür.
- **Komşu işler** — X-03/11–13 işletmenin abonelik faturası, 10 dakikalık yenileme ve eksik fatura bilgisi müşteri carisinin dışında. X-03/14–15 ayrıca banka ve kart sağlayıcısı gerektirir. A·P-87/21 ödenmez yöntemi ödeme paketine ait. A·P-87/22 sadakat yöntemi etkin kurulumda hazırlanır, eski yöntemlerin adı kilitlenmedi.
- **Doğrulama** — Veritabanı ve port gerektiren e2e, canlı test sitesi, cihaz ve gerçek tarayıcı kontrolü çalıştırılmadı. Tüm depo testleri ve birleştirme sonrası ortak dosya kontrolü yöneticiye ait. Bu nedenle sayfa bazında kesin Kardo üstünlüğü iddiası yok.

## Değişen dosyalar

- `apps/api/prisma/migrations/20270301002100_pos_sadakat_personel/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/db/tenant-filter.ts`
- `apps/api/src/pos/accounts.service.ts`
- `apps/api/src/pos/loyalty-pay.ts`
- `apps/api/src/pos/loyalty-products.spec.ts`
- `apps/api/src/pos/loyalty-products.ts`
- `apps/api/src/pos/payment-kinds.ts`
- `apps/api/src/pos/payments.ts`
- `apps/api/src/pos/pos-loyalty.controller.ts`
- `apps/api/src/pos/pos.parts.ts`
- `apps/api/src/pos/pos5-extras.dto.ts`
- `apps/api/src/pos/staff-points.controller.ts`
- `apps/api/src/pos/staff-points.service.ts`
- `apps/api/src/pos/staff-points.ts`
- `apps/api/src/pos/tickets.service.ts`
- `apps/api/test/pos-e13.e2e-spec.ts`
- `apps/web/src/lib/posPayments.ts`
- `apps/web/src/pages/panel/pos/PosLoyaltyProgramPage.tsx`
- `apps/web/src/pages/panel/pos/PosLoyaltyRecords.tsx`
- `apps/web/src/pages/panel/pos/PosStaffPointsPage.tsx`
- `apps/web/src/pages/panel/pos/PosStaffWalletsPage.tsx`
- `apps/web/src/pages/panel/pos/posLoyalty.test.tsx`
- `apps/web/src/pages/panel/pos/posNav.tsx`
- `apps/web/src/pages/pos/OpsMenus.tsx`
- `apps/web/src/pages/pos/SaleScreen.tsx`
- `apps/web/src/pages/pos/TerminalE08.test.tsx`
- `apps/web/src/pages/pos/TicketPanel.tsx`
- `apps/web/src/pages/pos/payment/AccountPicker.tsx`
- `apps/web/src/pages/pos/payment/AccountsScreen.tsx`
- `apps/web/src/pages/pos/payment/LoyaltyPay.tsx`
- `apps/web/src/pages/pos/payment/PaymentScreen.test.tsx`
- `apps/web/src/pages/pos/payment/StaffPurchase.tsx`
- `apps/web/src/pages/pos/payment/usePayments.tsx`
- `apps/web/src/pages/pos/posApi.ts`
- `apps/web/src/pages/pos/useTicketOps.tsx`
- `apps/web/src/pages/staff/MyStaffPointsPage.tsx`
- `apps/web/src/pages/staff/MyStaffPurchasePage.tsx`
- `apps/web/src/pages/staff/QrScanPage.tsx`
- `apps/web/src/routes.tsx`
- `docs/pos-devir.md`
- `docs/pos-eksik-e13.md`
