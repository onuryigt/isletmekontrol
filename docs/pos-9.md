# POS-9 · ÖKC ve satış e-belgesi

## POS-8 ve POS-9 birleşim planı

1. D·E11, D·E15, E·P-15 ve E·S-07 kapsamında iki aşamanın şema, modül, hesap süzgeci, menü ve istemci kayıtlarını koru.
2. D·E11 ve E·S-07 için eşlenmemiş adisyonları göster. Gün sonunda şubenin iş günü ve net fiş tutarıyla ÖKC Z raporunu iste.
3. D·S5, D·E15 ve E·P-15 için sonucu gün sonuna kaydet. Cihaz sorununda kasayı kapatıp Z bekliyor uyarısı ver. Belge numarası ve kuruş farkını terminalde ve panelde göster.
4. Yetkiyi, hesap sınırını, tutar farkını, tekrar denemeyi ve ekranı sına.

## Uygulama planı

1. E·P-15, A·P-97, D·A1, Y-1 — şube ve terminal eşleme, marka, sicil, bağlantı, şifreli PIN, köprü, yetenek ve sağlık denetimi.
2. E·P-16 — ayrı TSM ayarı, son eşitleme, bekleyenler ve hata yardımı.
3. E·P-18, A·P-169/58F, E·S-03 — ürün ve paket KDV grupları, tarihli oran, departman ve silme koruması.
4. E·S-07, C·P3-11, Y-11 — kayıtta otomatik gönder, sorma veya sor, cihaz kilidi ve sahibi, geri çekme, iptal, Beko kontrolü, Ingenico komutları ve canlı olay.
5. D·E2/7/9, Y-4/12 — gerçek ödeme, iade, cari, paket, uzak onay ve yazıcı yolları, tek fiş ve nüsha, gerekçeli kesinti ve eşleme, X ve Z bağlantısı.
6. E·P-17, KP-41/107 — kimlik sağlama ve müşteri arama, sürümlü vergi dairesi, e-Adisyon, e-Arşiv, e-Fatura, ETTN, anlık ve saatlik muhasebe aktarımı ve tekrar kuyruğu.
7. A·S-02/04, E·S-09 — terminal sağlık sinyali, masa ve adisyon rozetleri. Birim, bileşen ve hesap yalıtımı uçtan uca testleri.

## Uygulama

Panelde **Satış ekranı → ÖKC ve satış belgeleri** (`/panel/satis-ekrani/mali`), terminalde satış, önceki adisyon ve pakette **ÖKC ve belge**. Masa planı ve adisyon aynı kilit verisini okur. Panel uçları `/pos/fiscal/:branch`, terminal uçları `/pos/terminal/fiscal` altında. Kod `apps/api/src/pos/edocument` dizininde.

| Çizelge | Davranış ve görünür ek | Kanıt |
| --- | --- | --- |
| E·P-15, A·P-97, D·A1, Y-1, KP-79/125 | Cihaz adı, marka, model, seri, sicil, IP ve port, Ethernet, USB ve bulut. Terminal eşlemesi, köprüde seri doğrulaması, bağlantı sınaması, sürüm, son işlem, son fiş ve son Z aynı kartta. PIN, hesap ve cihaz kimliğine bağlı AES-256-GCM ile saklanır, yanıtta yoktur. | `device`, `check`, `heartbeat`, `PosFiscalPage`, `pos-device-health`, `FiscalTools.test` |
| E·P-16, E·S-03, KP-90 | TSM işyeri ayarı, son eşitleme, bekleyen ve gönderilen sayısı, hata yardımı, fiş kontrolü, geri çekme. TSM kesintisinde paket onayı korunur, açık adisyondan tekrar gönderilir. | `tsm`, `FiscalOrders.act`, `Tsm`, `pos-fiscal-fake`, `FiscalTools.test` |
| E·P-18, A·P-169/58F | Hazır %10, %20, %1, %0 ve özel grup, ad, oran, departman, düzenleme, silme ve ürün eşleme. Tarihli geçmiş, kullanımda silme engeli ve eksik departman uyarısı. Satırdaki satış oranı korunur. | `group`, `link`, `fiscalLines`, `Taxes`, `pos-fiscal-fake`, `fiscal.spec` |
| E·S-07, C·P3-11, KP-11/40, Y-4/11/12 | Otomatik gönder, gönderme veya sor. İşlem sürerken 423, gönderimde cihaz sahibi ve numara, iptal onayıyla düzenleme, Beko sorgusu, fiş iptali, son fiş, X, Z bağlantısı, yazdırma ve canlı komut bildirimi. Gerekçeli kesinti, eşik uyarısı ve sonradan eşleme. | `FiscalTickets`, `FiscalService.action`, `FiscalTools`, `FiscalBadge`, `pos-fiscal-fake` |
| E·P-17, KP-41/107 | Her markada VKN ve TCKN sağlama, cari bulma, şehir ve sürümlü vergi dairesi, deneme mükellef sorgusu. e-Adisyon, e-Arşiv, e-Fatura, numara ve ETTN, hata çözümü. Anlık ve saatlik muhasebe aktarımı, eksik eşlemeyi düzeltip tekrar deneme. | `SalesDocuments`, `FiscalPrintQueue`, `BuyerForm`, `pos-edocument-fake`, `FiscalTools.test` |

Kardo'da masa üzerinde de kilit simgesi var (çizelge §6, K kod/B:133). Fazla olarak kilidin sahibini ve numarasını, kesinti gerekçesini, eşleme durumunu ve alıcı sağlama uyarısını sayıyoruz. Deneme sürücüsüyle işlev karşılaştırmasında bunlar görülebilir. Gerçek cihaz ve entegratör karşılaştırması ile veritabanı doğrulaması açık olduğundan sayfaların tamamı için kazanıldı kararı verilmedi.

## Önceki aşamalara bağlantılar

- POS-4 ve POS-4b fiyatı `priceOf` ile hesaplanır. Kupon, indirim ve ikram sonrası tutara oran bazında servis ücreti dağılır. POS-5'in başarılı ödeme tutarı alınır. Bahşiş ve para üstü fiş tutarına eklenmez. Kısmi fişte satır tutarı ve KDV kalan kuruşlardan dağıtılır. Tek fişte kapanış beklenir. Tek fiş ve müşteri nüshası adisyondan değişir.
- POS-5'in banka, cari ve iade işlemleri kullanılır. TSM'de elle girilen ödeme kaynağı TSM olur. Kart, QR ve paket kayıtlarının kaynağı geri alma ve raporlama için korunur. Kesin ret alan deneme kart iadesinde bir ek deneme yapılır. Belirsiz yanıtta ikinci çekim veya iade yoktur. Cihazda iptal bekleyen ödeme varken mali iptal ve Z durur. Mali fiş iptali parayı geri ödemez.
- POS-6'nın mutfak kancası aynı işlemde devam eder. Yazıcı kuyruğuna giden hesap ve fiş belgelerine numara ve ETTN eklenir. Ek nüsha varsayılan yazıcıya gider. Çekmeceyi POS-6 ödeme kuralı yönetir, ek nüsha çekmeceyi tekrar açmaz. Komutlar `PosDeviceCommand` içinde tipli kayıt, işlem kesinleşince `pos_device_command` olayı üretir.
- POS-7 onayı ve teslim tahsilatı, kurye nakdi ve platform KDV önerileriyle aynı adisyona bağlıdır. Grup değişikliği yetkiliye aittir. POS-10c uzaktan onayında talep açılırken ve karar uygulanırken kilit tekrar denetlenir. Kilit gelmişse uygulama sonucu `receipt_locked` olur.
- POS-8 kapanışı `FiscalEnd.close` ile cihaz başına `FiscalService.zReport(tx, actor, deviceId, from, to, expected)` çağırır. Başlangıç dahil, bitiş hariçtir. POS raporunun satış ve iade satırları adisyonun cihazına göre ayrılır. Cihaz kaydı olmayan satırda terminalin eşlemesi, yoksa günün tek etkin fiş cihazı kullanılır. Ciro, nakit sayımı, bahşiş ve cari tahsilat Z'nin beklenen tutarı yerine kullanılmaz.
- Her cihazın belge kimliği, numarası, ÖKC ve POS tutarı ve kuruş farkı `PosDayClose.fiscalZ` içinde saklanır. Tümü tamamlanınca `zNo` cihazların belge numaralarını içerir. Farklı tutarda da alınmış Z korunur. Kardo'daki komuta ek olarak terminalde ve kasa panelinde sonuç, fark ve hata nedeni görülür. `UNMATCHED` adisyonlar kapanış öncesinde numara ve gerekçeyle görünür.
- **Varsayım** — Cihaz kesintisi kapanışı engellemez. `ERROR` ve `PENDING` için “Z bekliyor” gösterilir. Cihaz meşgulse veya eşleme yoksa Z bekler. ÖKC komutunun `POS_MANAGE` yetkisi korunur. Kasiyer sayımı bitirebilir, yetki eksikse Z'yi yönetici tamamlar.
- `POST /pos-admin/drawers/:id/sessions/:sessionId/z` şube için hem `POS_REPORTS_VIEW` hem `POS_MANAGE` ister. Kapanan oturumu ve gün sonunu hesap ve şubeden doğrular. Şube kilidi altında yalnız eksik cihazları dener. Aynı cihaz ve zaman aralığı aynı belgeyi döndürür. İstemci tutar, gün veya cihaz seçemez.

## Kurulum ve sınırlar

Göçler `20270301001400_pos_9_mali_belge` ve `20270301001410_pos_9_gun_sonu`. İkincisi mevcut gün sonu tablosuna isteğe bağlı `fiscal_z` alanını ekler. Altı yeni tabloda zorunlu RLS ve uygulama hesap süzgeci var. Zamanlayıcı yalnız muhasebesi açık hesap kimliklerini alır, her hesabın şubelerini kendi bağlamında işler. Göçten sonra uygulama rolü yetkileri de uygulanmalı. Şube yönetimi için `POS_MANAGE`, ürün ve grup için işletme kapsamı, terminal belgesi için `POS_TAKE_PAYMENT` denetlenir.

Deneme ortamında `FISCAL_DRIVER=fake`, `EINVOICE_DRIVER=fake`, `CARD_TERMINAL_DRIVER=fake`, `PRINT_DRIVER=fake` kullanılır. Gerçek sır veya kimlik girilmez. Yeni deneme sürücüleri üretim kipinde çalışmaz. Muhasebe sürücüsü için Paraşüt, WEGS ve WeFact aynı bellek sözleşmesinde seçilebilir. Ödeme tipleri, kasa ve banka adları şube ayarıdır. Aktarımda ayrıca fatura kesilmez. Başarılı aktarım aynı adisyon için tekrarlanmaz. Saatlik tarama son 48 saatte kapananları kapsar. Testte zamanlayıcı kapalıdır.

## Varsayımlar

- Deneme sağlayıcısı sağlama geçen 10 haneli numarayı mükellef kabul eder. Bu, gerçek mükellefiyet veya mali mevzuat hakkında bir karar vermez. Gerçek sınıflandırmayı yetkili entegratör vermeli. Deneme e-Adisyonu açık, e-Arşiv ve e-Fatura ödenmiş adisyonda düzenlenir. Cari varsa alıcı eşleşmelidir. Mevcut e-belge ayarından sağlayıcı okunur. Ayar yoksa yalnız deneme ortamında bellek sağlayıcısı kullanılır.
- TSM'nin görülmeyen alanları için işyeri kodu ve cihaz protokolü kullanıldı. Marka ve komutlar deneme içindir. Pay.nl sadece seçim olarak bulunur. Hazır KDV oranları çizelgedeki örneklerdir. Departman numarasını işletme girer. Paket satırında seçilen oran mali fişe uygulanır, geçmiş satış kartı değiştirilmez.
- Yeni şube cihazsız kalabilir. İlk cihazda önceden ayar yoksa terminal eşlemesi açılır. Kaydetmede varsayılan gönderme kapalıdır, kapanışta mali fiş kesilir. Otomatik paket onayında kasiyer kararı yoksa “sor” tercihi gönderimi bekletir. Deneme sağlığı terminalin üç saniyelik yoklamasıyla ölçülür. Altı saniyede yanıt yoksa bağlantı düşer.
- Kesintide her ödeme yönteminde izin, şube yöneticisi ve adisyon sürümüne bağlı neden gerekir. Uyarı eşiği şubede halen eşlenmemiş adisyon sayısıdır. Onaysız geçiş alanı kabul edilmez.

## Yapılmayanlar

- Fiziksel ÖKC, TSM, banka, yazıcı ve dış muhasebe hizmetiyle işlem yapılmadı. Gerçek sürücüler için üretici protokolü, yetkili test cihazı, sertifikalar, sözleşme ve entegratör deneme hesabı gerekiyor. Resmi belge, kontör, imza ve gerçek mükellef sorgusu yok. Vergi daireleri için sürümlü kayıt girişi var. Yetkili tam liste sağlanmadığından ülke listesi yüklenmedi.
- Veritabanı, port ve çalışan site gerektiren denetimler yöneticiye bırakıldı. Gerçek göç, hesap yalıtımı, zamanlayıcı ve baskı sonuçları bu koşudan sonra doğrulanmalı. Birleşik dalın tam test kapısı, görsel denetim, commit, PR ve dağıtım yapılmadı.

## Birleşimde değişen dosyalar

- Çakışmalar `apps/api/prisma/schema.prisma`, `apps/api/src/pos/pos.parts.ts`, `apps/web/src/pages/pos/posApi.ts` ve `docs/pos-devir.md` içinde çözüldü. Hesap süzgeci, iki yönlendirme, menü ve menü testi iki tarafın kayıtlarını içeriyor.
- `apps/api/prisma/migrations/20270301001410_pos_9_gun_sonu/migration.sql`
- `apps/api/src/pos/drawer/` altında `drawer.controller.ts`, `drawer.service.ts`, `finance.ts`, `fiscal.ts`, `fiscal.spec.ts`, `report.ts`, `report.spec.ts`, `rules.spec.ts`
- `apps/api/src/pos/edocument/` altında `drivers.ts`, `fiscal.service.ts`
- `apps/api/test/` altında `pos-day-end.e2e-spec.ts`, `pos-fiscal-fake.e2e-spec.ts`
- `apps/web/src/pages/pos/drawer/` altında `Drawer.tsx`, `Panel.tsx`, `Report.tsx`, `types.ts`, `Drawer.test.tsx`
- `docs/` altında `pos-8.md`, `pos-9.md`, `pos-kardo-cizelge.md`

## Birleşim doğrulaması

`prisma validate`, `prisma generate`, `npm run typecheck` (API ve web), `git diff HEAD --check` ve `git diff MERGE_HEAD --check` geçti. Birim ve web koşuları için [POS-8 belgesindeki](pos-8.md) Jest ve Vitest komutları çevrimdışı çalıştırıldı.

POS, finans ve genel bakış birim testlerinde 52 dosya ve 472 test geçti. POS ve finans web koşusunda 36 dosya ve 514 test geçti. Bazı mevcut testlerde React `act` uyarıları var. Kasa, mali belge ve hesap sınırı senaryolarını yönetici, geçici PostgreSQL ve `TEST_ADMIN_URL` tanımlı ortamda şu komutla çalıştırır.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath \
  test/pos-day-end.e2e-spec.ts test/pos-drawer-session.e2e-spec.ts \
  test/pos-fiscal-fake.e2e-spec.ts test/pos-device-health.e2e-spec.ts \
  test/pos-edocument-fake.e2e-spec.ts test/finance.e2e-spec.ts test/rls-coverage.e2e-spec.ts)
```

## POS-9 ilk doğrulaması

- `apps/api` içinde `npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath $(rg --files src/pos -g '*.spec.ts')` ile 42 dosya, 370 test ve 11 anlık görüntü geçti.
- `apps/web` içinde `npm_config_offline=true npx vitest run src/pages/pos src/pages/panel/pos` ile 34 dosya ve 487 test geçti. Bazı mevcut bileşen senaryolarında React `act` uyarıları görüldü.
- `prisma validate` ve `git diff --check` geçti. Kökte `npm run typecheck` hem API hem web için geçti.

Yönetici, geçici PostgreSQL için `TEST_ADMIN_URL` tanımlı ortamda, `apps/api` içinden çalıştırır. Üç yeni dosyada 19 senaryo var. Dördüncü dosya ortak RLS kapsam denetimidir.

```sh
npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath \
  test/pos-fiscal-fake.e2e-spec.ts test/pos-device-health.e2e-spec.ts \
  test/pos-edocument-fake.e2e-spec.ts test/rls-coverage.e2e-spec.ts
```

## Test sitesinde deneme

1. Deneme sürücülerini açın. Şubeye POS-6 varsayılan yazıcısı tanımlayın. Panelde bir Beko cihazını şube varsayılanı, bulut, TSM ve hazır olarak kaydedin. TSM kodu girin ve bağlantıyı sınayın.
2. KDV gruplarından bir hazır grup ekleyin. Satış ürününü bağlayıp departman boşken göndermeyi deneyin. Hata üzerine gruba sıra verin. Kayda geçerken otomatik gönderimi seçin.
3. Masaya ürün ekleyip kaydedin. İkinci terminalde rozet, cihaz adı ve numarayı görün. Kalem değişikliği engellenmeli. Beko fişini sorgulayın. TSM'den geri çekip kalemi değiştirin. Cihaz işlemdeyken tekrar deneyin, hazır duruma alınca sorgulayın.
4. Tek mali fiş ve müşteri nüshasını seçin. Üç parçayla ödeyin. Son tahsilatta tek fiş ve yazdırma kuyruğu kaydını kontrol edin. Önceki adisyonlardan **ÖKC ve belge** ekranını açın.
5. Önce geçersiz numara, ardından deneme carisine kayıtlı geçerli VKN girin. Ad, şehir ve daireyi denetleyin. e-Fatura oluşturup ETTN'yi ekranda ve kuyruktaki fişte karşılaştırın. Ayrı bir satışta e-Arşiv, açık adisyonda e-Adisyon deneyin.
6. Gönderme kapalıyken cihazı “Yanıt yok” yapın. Bayraksız yöntemde kapanmamalı. Bayraklı yöntemi seçin, yöneticiyle gerekçe kaydedip ödeyin. Eşleme listesinde satırı bulun. Cihazı hazır yapıp bir kez eşleyin.
7. Muhasebede WEGS seçip eşleme olmadan satış kapatın. Hata satırında belirtilen kasa veya bankayı tanımlayıp tekrar deneyin. Son 48 saati iki kez aktarın ve çift kayıt oluşmadığını kontrol edin.
8. TSM kesintisinde otomatik gönderimli paket onaylayın. Cihazı düzeltip yeniden gönderin ve teslim tahsilatını tamamlayın. Paket, fiş ve muhasebe tutarlarını karşılaştırın.
9. Tahsilat sonrası cihazı “Yanıt yok” yapın. Gün sonunda kasayı kapatın. PIN ekranına dönüp kasayı açmayı deneyin. İş günü kapalı kalmalı ve “Z bekliyor” görünmeli. Cihazı hazır yapıp panelde **Kasa ve gün sonu → Z raporunu yeniden dene** seçin. Cihaz kartı ve gün sonu numaralarını karşılaştırın.
