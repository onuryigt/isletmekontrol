# POS kalan işler · G3

## Uygulama planı

1. A07 · B·S8/11 marşsız grubu öne al. B·S8/12 masa açılınca yalnız o masanın hazır bildirimini temizle. E·S-02/08 eşlenmiş müşteri ekranını seçtir. X-06/15 kart görünür olunca iki saniye vurgula. X-19/05 kesintide kaçan bildirimleri yeniden sorguyla karşılaştır.
2. A08 · X-23/01 tek işletme kodundan yayındaki şubeye geç. X-08/15 şube alt sınırını yeni sepette sunucuda denetle.
3. A09 · D·P14/26 panelden kapatmayı onaylat. D·S5/12 gün sonu beyanını ve iş günü seçimini doğrula. D·S6/02 satışsız açılışları ayrıntılandır. D·S1/18 kapanış sırasını seçtir. D·S1/19 iki dakikalık tur ekle.
4. A10 · X-05/03 ad, /04 soyad, /05 unvan, /06 ikinci ad, /07 telefon maskesi, /08 kayıt seçimini kaldırma, /17 telefon, /18 e-posta, /19 ilçe, /20 ayrı zorunlu ad ve soyad, /21 işletme şehri, /22 daire kodu, /25 ülke, /26 açık adres, /27 e-posta denetimi ve /28 bağımsız kayıt. X-26/02 köprü ve mali cihaz sinyallerini ayrı izle.

## Satır sonuçları

A07–A10 için 29 satır incelendi. 28 satırda eksik davranış tamamlandı veya genişletildi. D·S5/12'de otomatik dolum zaten vardı. O satırda iş gününe geçiş ve test kapsamı genişletildi. Aşağıdaki dosya adlarının tam yolları son bölümde. E2E senaryoları yazıldı, çalıştırılması yöneticiye ait.

### A07 · Mutfak ve ekran

| Kimlik | Yapılan işlem | Dosya | Test |
| --- | --- | --- | --- |
| B·S8/11 | Marşsızlar önce, ardından marş numarası ve grup içinde ürün sırası uygulanıyor. Grup başlıkları gösteriliyor. | kds.service.ts, TerminalKitchen.tsx | pos6.test.tsx, pos-kitchen-courses |
| B·S8/12 | Hazır rozeti masa bazında tutuluyor. Masa açıldığında o masanın rozeti kalkıyor. Mutfak durumu, garson çağrısı ve diğer masalar korunuyor. | TerminalKitchen.tsx | pos6.test.tsx |
| E·S-02/08 | Kaynak kasanın eşlenmiş ekranlarından biri ya da tümü seçilebiliyor. Tek hedef seçilince diğer ekranlardaki sepet temizleniyor. Eşleme yoksa kurulum bilgisi var. | TerminalKitchen.tsx, customer-display.controller.ts, customer-display.service.ts | pos6.test.tsx, pos-display |
| X-06/15 | Hedef kart ekrana kaydırıldıktan sonra iki saniye vurgulanıyor. Yeniden seçim süreyi başa alıyor. | KdsPage.tsx | pos6.test.tsx |
| X-19/05 | Kesintide yapılan sorgularda ve bağlantı döndüğünde son görüntü ile karşılaştırılan yeni kartlar ve değişiklikler sayılıyor. Aynı olay ikinci kez uyarı üretmiyor. | useKitchen.ts | pos6.test.tsx |

### A08 · QR menü

| Kimlik | Yapılan işlem | Dosya | Test |
| --- | --- | --- | --- |
| X-23/01 | Hesap ve işletmeye imzalı tek kod bağlantı listesine ve QR çıktısına eklendi. Sadece yayındaki etkin şubeler seçilebiliyor. Şube değişiminde sepet oturumu yenileniyor. Masa yetkisi verilmiyor. | menu.ts, qr.service.ts, MobileMenu.tsx | menu.spec.ts, Guest.test.tsx, pos-qr-order |
| X-08/15 | Şubenin asgari tutarı yeni sepetin mevcut fiyat teklifine uygulanıyor. Önizleme, sipariş, kiosk ve personel onayında doğrulanıyor. Fiyat gizliyken denetim devam ediyor. | cart.ts, qr.service.ts, MobileMenu.tsx | cart.spec.ts, Guest.test.tsx, pos-qr-order, pos-misafir |

### A09 · Kasa ve fiş

| Kimlik | Yapılan işlem | Dosya | Test |
| --- | --- | --- | --- |
| D·P14/26 | Panelde adisyon ve tutar gösterilerek ikinci onay isteniyor. Vazgeçince istek gitmiyor. Mevcut engeller ve yetkiler korunuyor. | PosReceiptActions.tsx | receipts.test.tsx |
| D·S5/12 | Z kaydından kendi iş gününün otomatik dolan finans formuna doğrudan geçiş eklendi. | Panel.tsx, drawer/types.ts | Drawer.test.tsx, pos-day-end |
| D·S6/02 | Panel ve terminalde satışsız çekmece istekleri süzülebiliyor. Personel, saat, terminal, gerekçe, sonuç ve hata bilgisi var. Başarılı açılış ve istek sayıları ayrı. Fişsiz vardiya işaretleniyor. | drawer.service.ts, DrawerHistory.tsx, Drawer.tsx, Panel.tsx, drawer/types.ts | Drawer.test.tsx, pos-drawer-session |
| D·S1/18 | Açılış ve kapanış ayrı sıralanabiliyor. Dar ekranda da kapanış seçilebiliyor. Seçim sorguya ve adrese yansıyor. | ReceiptsPage.tsx | receipts.test.tsx |
| D·S1/19 | Dört adımlı tur her adımda 30 saniye kalıyor. Duraklatma, devam, ileri, geri ve erken çıkış var. | ReceiptsPage.tsx | ReceiptTour.test.tsx |

### A10 · Fatura formu ve cihaz durumu

Panel ve terminal aynı alıcı formunu kullanıyor. Aşağıdaki tüm satırlar `FiscalTools.test.tsx` içinde sınanıyor. Kişi, şirket, iletişim, adres, hesap sınırı ve sinyal süresi için `recipient.spec.ts`, kalıcılık ve belge için `pos-edocument-fake.e2e-spec.ts` de var.

| Kimlik | Yapılan işlem | Dosya |
| --- | --- | --- |
| X-05/03 | TCKN için ad ayrı alınıyor. | FiscalTools.tsx, fiscal.dto.ts, documents.ts |
| X-05/04 | Soyad ayrı saklanıyor. | FiscalTools.tsx, fiscal.dto.ts, documents.ts |
| X-05/05 | VKN için unvan gösteriliyor. Cari eşleşmesi varsa kayıtlı unvan korunuyor. | FiscalTools.tsx, documents.ts |
| X-05/06 | İkinci ad isteğe bağlı ve tam adın içinde yer alıyor. | FiscalTools.tsx, fiscal.dto.ts, documents.ts |
| X-05/07 | Telefon yazarken 0xxx xxx xx xx biçiminde gösteriliyor. | FiscalTools.tsx |
| X-05/08 | Kayıtlı alıcı seçimi kaldırılınca kimlik ve form alanları temizleniyor. | FiscalTools.tsx |
| X-05/17 | Telefon rakam olarak doğrulanıp saklanıyor. | FiscalTools.tsx, fiscal.dto.ts, documents.ts |
| X-05/18 | E-posta alıcı ve belge bilgisine ekleniyor. | FiscalTools.tsx, fiscal.dto.ts, documents.ts |
| X-05/19 | İlçe şehirden ayrı saklanıyor. | FiscalTools.tsx, fiscal.dto.ts, documents.ts |
| X-05/20 | Kişide hem ad hem soyad zorunlu. Boşluk veya tek birleşik ad kabul edilmiyor. | FiscalTools.tsx, documents.ts |
| X-05/21 | Alıcıda ve caride şehir yoksa işletmenin şehri öneriliyor. | FiscalTools.tsx, documents.ts |
| X-05/22 | Vergi dairesi kodu tanımlanabiliyor, baştaki sıfırlar korunuyor. Seçimde kod, ad ve sürüm gösteriliyor. | PosFiscalPage.tsx, FiscalTools.tsx, fiscal.dto.ts, fiscal.controller.ts, documents.ts |
| X-05/25 | Ülke başlangıçta Türkiye, değiştirilebilir. | FiscalTools.tsx, fiscal.dto.ts, documents.ts |
| X-05/26 | Çok satırlı açık adres eklenebiliyor. | FiscalTools.tsx, fiscal.dto.ts, documents.ts |
| X-05/27 | Geçersiz e-posta hem formda hem sunucuda engelleniyor. | FiscalTools.tsx, fiscal.dto.ts |
| X-05/28 | Alıcı belge düzenlemeden kaydedilip kimlik numarasıyla tekrar getirilebiliyor. | FiscalTools.tsx, documents.ts, fiscal.controller.ts, fiscal.dto.ts, schema.prisma, tenant-filter.ts, migration.sql |
| X-26/02 | Köprü servisi ve ödeme cihazı ayrı izleniyor. Yeni cihaz yanıtı köprünün altı saniyesini uzatmıyor. | bridge-registry.ts, fiscal.service.ts, fiscal.controller.ts, FiscalTools.tsx |

## Zaten var

- D·S5/12 otomatik beyan zaten var (`apps/api/src/pos/drawer/finance.ts:58–65`, `apps/web/src/pages/panel/finance/ClosingFormDialog.tsx:98–103`). Açılış, sayım, kupür, devir ve ödeme satırlarını mevcut kapanıştan okuyor. Şube ve günü adresten açma zaten var (`apps/web/src/pages/panel/finance/CashClosingPage.tsx:102–104`). Yeni bağlantıda doğrudan Z kaydının iş günü kullanıldı.
- D·S1/18 sıralama anahtarı ve sunucu desteği zaten var (`apps/web/src/lib/receipts.ts:75`, `apps/api/src/sales/sales-reports.service.ts:711`). Eksik olan başlık seçimi eklendi.
- X-08/15 paket siparişinde asgari tutar zaten var (`apps/api/src/pos/delivery/orders.service.ts:58`). QR ve kiosk aynı şube ayarını kullanıyor.

## Varsayımlar ve sonraki aşamalar

- Marş rozetini görmek mutfak işinin durumunu değiştirmiyor. Hedef ekran seçimi satış oturumuna ait. Hedef belirtilmezse tüm eşlenmiş ekranlara gönderim korunuyor. Ekran listesini ve hedef doğrulamasını mevcut yerel ekran ve gönderim uçlarına eklemek için A07 kapsamında iki müşteri ekranı API dosyasına dokunuldu.
- QR kodu şubeler arasında aynı işletme için sabit. Menüde şube seçmek sipariş yetkisi sağlamıyor. Asgari tutar sıfırsa sınırlama yok. Eşit tutar geçiyor. Karşılaştırmada yalnız yeni sepetin sunucuda hesaplanan tutarı kullanılıyor. Fiyat, vergi, para ve rapor toplamlarının hesabı değişmedi.
- Kayıtlı alıcıyı kaldırma, formdaki seçimi temizler. Alıcı ve cari kaydı silinmez. İkinci ad, telefon, e-posta ve adres isteğe bağlı. Telefon için Türkiye biçimi varsayıldı. Kodsuz eski vergi dairelerine kod üretilmedi. Yönetici kodu yeni sürümle tanımlayabilir.
- `POST /pos/fiscal/:branch/buyer/save` ve `POST /pos/terminal/fiscal/buyer/save` mevcut panel ve terminal belge yetkilerini kullanıyor. Kayıt anahtarı hesap, işletme ve VKN/TCKN. Aynı işletmenin şubeleri alıcıyı paylaşır. Cari hesap açılmaz. Göç bandı `2700` devir tablosuna işlendi. Hesap filtresi, birleşik yabancı anahtar ve zorunlu satır güvenliği eklendi.
- Açık olay akışı köprü bağlantısı sayılıyor. Sinyal kesildiğinde terminal göstergesi altı saniyeyi kullanıyor. Baskı yönlendirmesinin 45 saniyelik süresi korundu.

## Kardo'ya göre görünür fazlamız

- A07'de hedef değiştirince diğer ekranlarda eski sepet kalmıyor. Kesintide sonradan bulunan mutfak bildirimlerinin sayısı görülüyor.
- A08'de tek kodla yalnız yayındaki şubeler seçilebiliyor. Fiyat gizliyken bile personel onayında güncel sınır yeniden denetleniyor.
- A09'da satışsız açılış sayısı ile sonuçsuz istekler ayrılıyor. Z kaydından doğru iş gününe doğrudan geçiliyor. Tur duraklatılabiliyor.
- A10'da belge düzenlemeden alıcı saklanabiliyor. Köprü ve cihaz uyarıları ayrı izlenebiliyor.

## Doğrulama

Node 22 ile aşağıdaki ilgili testler ve tür denetimleri geçti.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern='src/pos/(qr|printing|kitchen|edocument|drawer)/|src/db/tenant-filter')
(cd apps/web && npx vitest run src/pages/pos/{kds/pos6,delivery/Guest,drawer/Drawer,FiscalTools}.test.tsx src/pages/panel/{receipts,ReceiptTour,finance/finance}.test.tsx)
npm run typecheck
npm run typecheck -w apps/api
npm run build -w apps/web
git diff --check
```

- API birim testlerinde 22 dosya, 170 test ve 11 anlık görüntü geçti. Web tarafında 7 dosya ve 109 test geçti. Web koşusunda React `act` uyarısı görüldü. Web derlemesi geçti. Vite, küçültülmüş bazı parçaların 500 kB sınırını aştığını bildirdi. API ve web tür denetimleri geçti. QR e2e hazırlığını tek başına da çalışabilecek hale getirdikten sonra API tür denetimi tekrar geçti.
- İlk hedeflemede Jest'in bu sürümünün tanımadığı çoğul yol seçeneğiyle tüm birim testleri çalıştı. 142 dosyada başarı, toplam 1229 geçen test ve 3 hata var. Üçü de `src/observability/error-reporter.spec.ts` içinde yerel dinleyici açarken `listen EPERM 127.0.0.1` aldı.
- Bu çalışma klasöründe ilk çalıştırmada yerel Vitest bulunamadı. İlk `npx vitest` çağrısı kayıt sunucusunun adını çözmeye çalıştı ve `ENOTFOUND` aldı. Bağlantı kurulmadı. Kilitteki bağımlılıklar `npm ci --offline --ignore-scripts --no-audit --no-fund --no-update-notifier` ile yerel önbellekten kuruldu. `npm run prisma:generate -w apps/api` ile istemci üretildi. Sonraki npm komutlarında çevrimdışı kip kullanıldı. Bağımlılık listesi ve kilit dosyası değişmedi.

### Yöneticinin koşacağı e2e dosyaları

Yalnız test veritabanına ait `TEST_ADMIN_URL` ortam değişkeni tanımlı olmalı. Birleştirmeden sonra istemciyi yeniden üretin. Aşağıdaki komut yedi güncellenen dosyaya mevcut cihaz, mutfak yalıtımı ve panel adisyonu kontrollerini de ekler.

```sh
npm run prisma:generate -w apps/api
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --testPathPattern='test/pos-(day-end|display|drawer-session|edocument-fake|kitchen-courses|misafir|qr-order|device-health|kitchen-isolation|panel-tickets)\.e2e-spec\.ts$')
```

| Paket | apps/api/test altında |
| --- | --- |
| A07 | `pos-kitchen-courses.e2e-spec.ts`, `pos-display.e2e-spec.ts`, `pos-kitchen-isolation.e2e-spec.ts` |
| A08 | `pos-qr-order.e2e-spec.ts`, `pos-misafir.e2e-spec.ts` |
| A09 | `pos-day-end.e2e-spec.ts`, `pos-drawer-session.e2e-spec.ts`, `pos-panel-tickets.e2e-spec.ts` |
| A10 | `pos-edocument-fake.e2e-spec.ts`, `pos-device-health.e2e-spec.ts` |

## Test sitesinde denenecek adımlar

İki deneme hesabı, ilk hesapta aynı işletmenin iki şubesi, bir kasa ve eşlenmiş iki deneme ekranı kullanın. Gerçek müşteri bilgisi girmeyin.

1. İki masaya marşlı ve marşsız ürün ekleyin. Marşsız grubun başta olduğunu kontrol edin. İki masanın marşlarını hazır yapın. Birini açıp plana dönün. Diğer masanın rozeti kalmalı.
2. Müşteri ekranı seçiminde önce tüm ekranlara, sonra yalnız ikinci ekrana gönderin. İlk ekran beklemeye dönmeli. Diğer hesaptaki ekran listelenmemeli. İkinci pencereyi de açın.
3. KDS bildiriminden karta iki kez gidin. Vurgu son seçimden iki saniye sonra bitmeli. KDS bağlantısını kesip diğer terminalden bir ürün değiştirin ve yeni sipariş girin. Bağlantı döndüğünde bulunan olay sayısını ve sonraki sorguda tekrar uyarı gelmediğini kontrol edin.
4. İki şubenin menülerini yayımlayın. Paneldeki İşletme menüsü koduyla iki şubeye ayrı ayrı girin. Birinin yayınını kaldırınca listeden düşmeli. İşletme koduyla masaya sipariş verilememeli.
5. Örnek ürün 100 TL ise şube alt sınırını önce 100,01 TL sonra 100 TL yapın. Açık masada önceki satırlar olsa da tek yeni ürün ilk durumda reddedilmeli ve ikincide geçmeli. Onaydan önce sınırı yükseltip tekrar deneyin. Kioskta fiyatı gizleyip tekrarlayın.
6. Panelde fişleri kapanışa göre iki yönde sıralayın. Sayfayı yenileyin. 2 dakikalık turu duraklatın ve sürdürün. Kapatmaya uygun bir adisyonda önce vazgeçin, sonra onaylayın.
7. Boş vardiyayı sıfır sayımla kapatın. Fişsiz kaydı ve Z satırındaki Gün sonu beyanını aç bağlantısını kontrol edin. Satışlı başka bir vardiyada kart ve sayım satırlarını karşılaştırın. Satışsız çekmece filtresinde başarısız isteğin açılış sayısına katılmadığını doğrulayın.
8. Kodlu vergi dairesi tanımlayın. ÖKC ve belge ekranında deneme TCKN'siyle ad, ikinci ad, soyad, telefon, e-posta ve adres girin. Şehir önerisini, kodu ve hatalı e-posta engelini kontrol edin. Alıcıyı ayrıca kaydedin. Seçimi kaldırıp tekrar bulun. VKN ile unvanı deneyin. İkinci hesaptan aynı kimlikte ilk hesabın bilgileri gelmemeli.
9. Deneme köprüsünün akışını ve sinyalini kesin. Ödeme cihazı yanıtı sürse de altıncı saniyede servis uyarısı çıkmalı. Yeniden bağlanın ve baskı yönlendirmesinin değişmediğini kontrol edin.

## Dış bağımlılık

Resmi belge teslimi, gerçek cihaz ve yazıcı bağlantısı, resmi vergi dairesi dizini ve gerçek bulut iletim kayıtları dış bağımlılık. Sağlayıcılara dokunulmadı. Deneme akışları ve mevcut yerel durum verileri kullanıldı.

## Yapılmayanlar

- Veritabanı ve port gerektiren göç uygulaması, e2e testleri ve test sitesinde elle deneme çalıştırılmadı. Yönetici için komut ve adımlar yukarıda. Tüm depo için birleştirme sonrası test kapısı ayrıca çalıştırılmalı.
- Yerel HTTP dinleyicisine izin verilmediği için hata raporlayıcısının üç testi doğrulanamadı. Port açılabilen ortamda `(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern=observability/error-reporter.spec.ts)` ile tekrar çalıştırılabilir.
- X-19/05 sayacı ekranda karşılaştırılabilen sipariş ve değişiklikleri kapsıyor. Mevcut sunucu son 30 dakikadan en çok 50 değişiklik döndürüyor. Bu pencere dışında kalan veya iki sorgu arasında görünümden çıkan her mesajın teslimi doğrulanamadı. Uçtan uca teslim kaydı için dış sağlayıcı verisi gerekir.
- Gerçek belge kesme ve teslimi, fiziksel baskı, ödeme ve cihaz sınaması yapılmadı. Gerçek bağlantı ve yetkili test ortamı gerekir. Vergi dairesi kodlarının toplu doğrulaması için resmi veri gerekir.

## Değişen dosyalar

Paket sınırlarında gerekli eklemeler yapıldı. QR bağlantısı ve şube seçimi için menü üreticisi ile misafir görünümü, satışsız açılışlar için geçmiş sorgusu ile ortak görünüm, alıcı kaydı için belge uçları ve veri katmanı, daire kodu girişi için panel formu kullanıldı.

- `apps/api/prisma/migrations/20270301002700_pos_fatura_alicilari/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/db/tenant-filter.ts`
- `apps/api/src/pos/drawer/drawer.service.ts`
- `apps/api/src/pos/edocument/documents.ts`
- `apps/api/src/pos/edocument/fiscal.controller.ts`
- `apps/api/src/pos/edocument/fiscal.dto.ts`
- `apps/api/src/pos/edocument/fiscal.service.ts`
- `apps/api/src/pos/edocument/recipient.spec.ts`
- `apps/api/src/pos/kitchen/kds.service.ts`
- `apps/api/src/pos/printing/bridge-registry.ts`
- `apps/api/src/pos/printing/customer-display.controller.ts`
- `apps/api/src/pos/printing/customer-display.service.ts`
- `apps/api/src/pos/qr/cart.spec.ts`
- `apps/api/src/pos/qr/cart.ts`
- `apps/api/src/pos/qr/menu.spec.ts`
- `apps/api/src/pos/qr/menu.ts`
- `apps/api/src/pos/qr/qr.service.ts`
- `apps/api/test/pos-day-end.e2e-spec.ts`
- `apps/api/test/pos-display.e2e-spec.ts`
- `apps/api/test/pos-drawer-session.e2e-spec.ts`
- `apps/api/test/pos-edocument-fake.e2e-spec.ts`
- `apps/api/test/pos-kitchen-courses.e2e-spec.ts`
- `apps/api/test/pos-misafir.e2e-spec.ts`
- `apps/api/test/pos-qr-order.e2e-spec.ts`
- `apps/web/src/pages/panel/PosReceiptActions.tsx`
- `apps/web/src/pages/panel/ReceiptTour.test.tsx`
- `apps/web/src/pages/panel/ReceiptsPage.tsx`
- `apps/web/src/pages/panel/pos/PosFiscalPage.tsx`
- `apps/web/src/pages/panel/receipts.test.tsx`
- `apps/web/src/pages/pos/FiscalTools.test.tsx`
- `apps/web/src/pages/pos/FiscalTools.tsx`
- `apps/web/src/pages/pos/delivery/Guest.test.tsx`
- `apps/web/src/pages/pos/delivery/MobileMenu.tsx`
- `apps/web/src/pages/pos/drawer/Drawer.test.tsx`
- `apps/web/src/pages/pos/drawer/Drawer.tsx`
- `apps/web/src/pages/pos/drawer/DrawerHistory.tsx`
- `apps/web/src/pages/pos/drawer/Panel.tsx`
- `apps/web/src/pages/pos/drawer/types.ts`
- `apps/web/src/pages/pos/kds/KdsPage.tsx`
- `apps/web/src/pages/pos/kds/TerminalKitchen.tsx`
- `apps/web/src/pages/pos/kds/pos6.test.tsx`
- `apps/web/src/pages/pos/kds/useKitchen.ts`
- `docs/pos-devir.md`
- `docs/pos-eksik-g3.md`
