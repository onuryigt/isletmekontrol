# E12 · Misafir, QR siparişi ve kiosk

## Uygulama planı

Kıyas raporu §2 ve §3, iş sırası §7/12. Dış bağlantı gerektirmeyen P0 bulunmadı.

1. P1 · C·P3-18/05, X-08/10, E·S-14/02–04, E·P-05. Eşlenmiş kiosk, şube izni, ayrı misafir oturumu, sipariş numarası ve mutfak durumları.
2. P1 · E·P-10/18,22,23. Seçenekli sepet, sunucuda promosyon hesabı, tek karar, isteğe bağlı doğrudan gönderim ve takip.
3. P1 · E·P-11/17–20. Yıldız, ifade, evet/hayır, yazı ve yetkili paneli.
4. P1 · E·P-10/08,09,11,15,16. Logo, kapak, beş tema, ürün etiketi ve elle katalog aktarımı.
5. P1 · E·P-09/20–22, E·S-03/33–36, X-13/07–11. Adres adı, irtibat, arama, teslim tercihleri, kurye seçimi, ileri tarih ve iptal.
6. P2 · E·P-08/08,12, E·S-14/05, E·P-11/10–12,16. Kiosk slaytları, üç bağlantı ve tekil kod.
7. P2 · E·P-04/16,17,24–26,30–32. Numaratör bağlantısı, ad uyarısı, koyu tema ve sıralama. Aynı seçimde P3 /27–29 tema renkleri.
8. Hesap sınırı, yineleme, bileşen ve uçtan uca testleri. Yalnız 2200 göçü.

## Sonuç ve kapsam

Kıyas raporunda paket, QR menü, kiosk ve numaratör blokları ile ilgili anahtar sözcükleri taradım. YOK veya KISMEN işaretli 29 P1, 15 P2 ve 3 P3 satırını kodla karşılaştırdım. 42 satıra ekleme yaptım, beşi zaten vardı. Gerçek platform isteyen P0 kayıtları SAHTE grubunda. Veritabanı üzerinde doğrulama yöneticiye ait.

### Kapatılan satırlar

API yolları `apps/api/src/pos/`, web yolları `apps/web/src/pages/` altında. Web menüsü ve paket ekranları `pos/delivery/`, numaratör ve arka ekran yönetimi `panel/pos/receipts/` altında. Test sütununda G `Guest.test.tsx`, P `pos6.test.tsx`, B `cart.spec.ts`, U `pos-misafir.e2e-spec.ts` anlamına gelir.

| Öncelik | Kıyas kimliği | Eklenen davranış | Dosya | Test |
| --- | --- | --- | --- | --- |
| P1 | C·P3-18/05, X-08/10 | Şubede etkinleştirme, eşlenmiş terminalde PIN öncesi kiosk, eski personel oturumunu kapatma | pos/PosScreenPage.tsx, pos/posApi.ts, Settings.tsx, qr/qr.controller.ts, qr/qr.service.ts | G, B, U |
| P1 | E·S-14/02, E·S-14/03 | Self servis seçim, seçenekler, adet, tek oturumda tek sipariş ve numara | SalesKiosk.tsx, MobileMenu.tsx, qr/cart.ts, qr/qr.service.ts | G, B, U |
| P1 | E·S-14/04 | Siparişe ait kalemlerin durumu, KDS ve TV’de aynı numara, ayrı Kiosk kanal süzgeci | GuestActions.tsx, qr/qr.service.ts, kitchen/board.ts, kitchen/boards.service.ts, kitchen/kitchen.dto.ts, PosBoardsPage.tsx | G, B, U |
| P1 | E·P-10/18 | Seçenek ve promosyonları sunucuda hesaplayan sepet, kalem payları ve indirim | qr/cart.ts, qr/qr.service.ts, MobileMenu.tsx | G, B, U |
| P1 | E·P-10/22 | Farklı ürünlere tek karar, tek kalemli eski kayıt desteği, tüm kalemleri sayan dönüşüm raporu | MobileMenu.tsx, DeliveryScreen.tsx, delivery/delivery.dto.ts, delivery/reports.ts, qr/cart.ts | G, B, U |
| P1 | E·P-10/23 | Varsayılan garson onayı yanında şube tercihiyle doğrudan gönderim | Settings.tsx, qr/qr.service.ts | G, U |
| P1 | E·P-11/17, E·P-11/18, E·P-11/19, E·P-11/20 | 1–5 yıldız, üç ifade, tavsiye yanıtı, 500 karakter görüş. QR raporunda son 100 kayıt | GuestActions.tsx, DeliveryPanel.tsx, qr/qr.service.ts, delivery/reports.ts | G, B, U |
| P1 | E·P-10/08, E·P-10/09 | Ürün görselinden seçmeye ek olarak logo ve kapak yükleme, hesap kontrolü | Settings.tsx, DeliveryPanel.tsx, delivery/delivery.controller.ts, delivery/settings.ts | G, U |
| P1 | E·P-10/11, E·P-10/15, E·P-10/16 | Açık, Koyu, Zeytin, Deniz, Baharat temaları, serbest etiket, mevcut tercihleri koruyarak katalogdan eksikleri ekleme | Settings.tsx, MobileMenu.tsx, delivery.css, delivery/delivery.dto.ts | G, U |
| P1 | E·P-09/20, E·P-09/21 | Adres adı, adrese özel şifreli cep telefonu, arama bağlantısı, eski altı sütunlu XLSX dosyalarıyla uyum | AddressBook.tsx, shared.tsx, delivery/customers.ts, delivery/reports.ts | G, U |
| P1 | X-13/07, X-13/08, X-13/09 | Sipariş ayrıntısında kurye seçerken aktif ve günlük paket sayısı | DeliveryScreen.tsx | G |
| P1 | X-13/10, X-13/11 | İleri tarih ve iptal için farklı renk ve metin taşıyan şeritler | shared.tsx, delivery.css | G |
| P2 | E·P-08/08, E·S-14/05 | Arka ekrandan kiosk yönetimine geçiş, görsel yükleme, sıralama, çıkarma ve boşta oynatma | PosDisplaysPage.tsx, Settings.tsx, SalesKiosk.tsx | P, G, U |
| P2 | E·P-08/12 | Dosya veya ürün kartı eksikliği için açık uyarı | PosDisplaysPage.tsx | P |
| P2 | E·P-11/10, E·P-11/11, E·P-11/12 | Instagram, Facebook ve web sitesi için ayrı HTTPS bağlantıları | Settings.tsx, MobileMenu.tsx, delivery/delivery.dto.ts | G, U |
| P2 | E·P-11/16 | Toplu PDF yanında tek masa veya şube kodunu indirme | Settings.tsx, DeliveryPanel.tsx, delivery/delivery.controller.ts | G, U |
| P2 | E·P-04/16, E·P-04/17, E·P-04/25 | Yetkiyle kayıtlı TV adresini açma, QR, kopyalama ve yeni sekme | PosBoardsPage.tsx, kitchen/boards.service.ts, kitchen/kitchen.controller.ts | P, U |
| P2 | E·P-04/24, E·P-04/26, E·P-04/30, E·P-04/31, E·P-04/32 | Boş ad uyarısı, Koyu tema adı ve örneği, ad, tema ve aktifliğe göre iki yönlü sıralama | PosBoardsPage.tsx | P |
| P3 | E·P-04/27, E·P-04/28, E·P-04/29 | Mavi ve turuncu, Sıcak, gerçek arka plan ve hazır rengi örnekleri | PosBoardsPage.tsx, kitchen/kitchen.dto.ts, apps/web/src/design/tokens.ts | P, U |

### Zaten var

- E·P-09/22 zaten var (`apps/web/src/pages/pos/delivery/AddressBook.tsx:23–27`). Altıncı karakterden itibaren 200 ms bekleyerek arıyor. G testiyle doğrulandı.
- E·S-03/33, E·S-03/34, E·S-03/35, E·S-03/36 zaten var (`apps/web/src/pages/pos/delivery/OrderForm.tsx:77`). Kapı no, zili çalma, çatal-kaşık istemiyor ve kapıya as kısayolları nota ekleniyor. G testi dördünü birlikte deniyor.
- X-13/07–09 için vardiyaya atama ve sayaç hesabı zaten var (`apps/api/src/pos/delivery/orders.service.ts:112–114`, `apps/api/src/pos/delivery/reports.ts:60–62`, `apps/web/src/pages/pos/delivery/DeliveryScreen.tsx:172`). Aynı verileri seçim anında da gösterdim.
- A·S-04/06 ve E·S-14/01 terminal türü zaten var (`apps/api/src/pos/settings.ts:12,20`, `apps/web/src/lib/posFloor.ts:10,18`). Kiosk açıklaması ve çalışma akışı eklendi. Kasa yetkileri değişmedi.
- E·P-05/01–05 TV akışı, ses ve bağlantı hatası zaten var (`apps/web/src/pages/pos/board/BoardPage.tsx:22–52`). E·P-04/26 koyu renk paleti zaten var (`apps/web/src/design/tokens.ts:118`). TV aynı veri akışını ve renk tablosunu kullanıyor.
- E·P-12 ve E·P-14 için raporda hedef durumda satır yok. Paket listesi ve QR raporu `apps/web/src/pages/pos/delivery/DeliveryPanel.tsx` içinde.

### Kardo'ya göre fazlamız

Seçeneksiz ürün bir dokunuşta sepete giriyor. Misafir garson kararını ve kendi kalemlerinin mutfak durumunu aynı ekrandan izliyor. Diğer misafirlerin adisyon içeriği gösterilmiyor. Kioskta yinelenen gönderim aynı numarayı döndürüyor. Kurye seçimi sırasında iş yükü görünüyor. Numaratörün kanal ve istasyon süzgeçleri birlikte çalışıyor.

### Varsayımlar ve sonraki aşamalar

- Tek göç `apps/api/prisma/migrations/20270301002200_pos_misafir/migration.sql`. Bant `docs/pos-devir.md` içinde. `apps/api/prisma/schema.prisma` ve `apps/api/src/db/tenant-filter.ts` eklemeleriyle görüşler hesap, şube ve oturum özetine bağlı. Şube dış anahtarı ve zorunlu RLS var. Adres irtibatı ile TV anahtarı kayıt kimliğine bağlı şifreli saklanıyor.
- Kiosk şube izni QR yayınından bağımsız. Kiosk cihaz anahtarı ve rolü doğrulanıyor. Sipariş imzası hesap, şube, terminal ve rastgele oturuma bağlı. İmza 15 dakika geçerli. 90 saniye hareketsizlikte, başarıdan 20 saniye sonra veya yeni siparişte oturum temizleniyor. En fazla 12 görsel 6 saniyede bir değişiyor.
- Misafir sepeti en fazla 40 kalem. Şube saatleri, gizli ve tükenmiş ürünler, miktarlar, seçenekler ve QR kanal fiyatı denetleniyor. Masada açık adisyon ve ayarlanmışsa konum gerekir. İlk ayarda garson kararı zorunlu. Doğrudan sipariş personel kilidini aşmaz. Aynı kimlikle değişen sepet 409 döner.
- Masa ön izlemesi yalnız yeni ürünlerin payını içerir. Ortak masa servis ücreti hariçtir. Fiyat ve promosyon kayıt sırasında tekrar hesaplanır. Kiosk mevcut `orderLines` üzerinden `TAKEAWAY` türü ve `QR_ORDER` kanalıyla açık adisyon oluşturur. Ödeme kasaya aittir. POS-6 kancasına yalnız yeni kalemler verilir. Kioskta mutfak kaydı çıkmazsa işlem geri alınır.
- TV adresi toplu listede dönmez. Yeni ve yenilenen adresleri yalnız ilgili şubede `POS_MANAGE` yetkisi olan kişi tekrar okuyabilir. Eski kayıtların yalnız özeti var. Mevcut TV çalışır. Adresi panelden tekrar okuyabilmek için bir kez yenileyip TV’ye yeni adresi vermek gerekir.

## Doğrulama

Bu çalışma klasöründe bağımlılıklar yoktu. Aynı kilit dosyasına sahip yerel kurulumun kök ve API bağımlılıklarını buraya kopyaladım. Ağ kullanmadım ve bağımlılık eklemedim. Prisma istemcisi üretildi. Aşağıdaki komutlarda API ve web tip denetimleri geçti. Jest 4 dosyada 43, Vitest 4 dosyada 60 testi geçti. Mevcut `PosScreen.test.tsx` seçenek dağıtımı testinde React `act` uyarısı verdi.

```sh
PRISMA_GENERATE_SKIP_AUTOINSTALL=true CHECKPOINT_DISABLE=1 npm run prisma:generate -w apps/api
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/qr/cart.spec.ts src/pos/qr/menu.spec.ts src/pos/delivery/workflow.spec.ts src/pos/kitchen/board.spec.ts)
(cd apps/web && npm_config_offline=true npx vitest run src/pages/pos/delivery src/pages/panel/pos/pos6.test.tsx src/pages/pos/PosScreen.test.tsx)
npm run typecheck
git diff --check
```

### Yöneticinin koşacağı e2e dosyaları

Yalnız test veritabanı için `TEST_ADMIN_URL` tanımlı ortamda, depo kökünden çalıştırın. Jest projesinin adı `db`. Yeni dosya `pos-misafir.e2e-spec.ts` iki hesap, oturum ve şube sınırları, görsel yükleme, tekil PDF, görüş, promosyonlu sepet, garson kararı, doğrudan gönderim, kapalı mutfak, eşzamanlı tekrar, KDS, numaratör ve bağlantı yenilemeyi kapsar.

```sh
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-misafir.e2e-spec.ts test/pos-qr-order.e2e-spec.ts test/pos-board.e2e-spec.ts test/pos-delivery.e2e-spec.ts test/pos-channel-price.e2e-spec.ts test/rls-coverage.e2e-spec.ts)
```

### Test sitesinde deneme

1. Test şubesinde iki ürün, otomatik indirim, açık masa adisyonu, varsayılan istasyon ve KDS ekranı hazırlayın. Hızlı satışta mutfak gönderimini açın. Numaratörde Kiosk kanalını seçin. TV bağlantısını açın.
2. `/panel/satis-ekrani/paket/menu` sayfasında logo, kapak, iki slayt ve bağlantıları ekleyin. Tema, etiket ve görünürlük seçin. Katalogdan içe aktarın. Önceki tercihlerin korunduğunu kontrol edin. Yayın, masadan sipariş ve kiosku açın.
3. Tek masa PDF’sini indirin. Masa bağlantısında iki farklı ürün ve bir seçenek ekleyin. Adedi değiştirin. Promosyonu ve toplamı kontrol edin. Bir kez reddedin, yeniden gönderip tek kararla onaylayın. Gönderim öncesinde KDS kaydı oluşmamalı.
4. Garsonun masadaki düzenlemeyi bitirmesinin ardından doğrudan gönderimi etkinleştirin. Masa menüsünü yeniden açın. Yeni kalemleri KDS’de ve durumu telefonda izleyin. Yıldız, ifade, Hayır ve yazı gönderin. Aynı şubenin QR raporunda tek kaydı doğrulayın.
5. Kiosk profilli terminalde `/satis` açın. Slaytların değiştiğini ve PIN sorulmadığını görün. İki ürünü gönderin. Numarayı TV ile karşılaştırın. KDS’de hazırlayıp hazır yapın. Yeni oturumda eski sepet ve numara görünmemeli. Ayrı denemede 90 saniye bekleyin.
6. Adres defterinde altı karakterle arayın, adrese özel telefon kaydedin. Paket siparişinde teslim notu kısayollarını ve kurye yüklerini kontrol edin. İleri tarih ve iptal şeritlerini karşılaştırın.
7. Numaratör listesinde üç sıralamayı ve tema noktalarını deneyin. Düzenlemeden TV bağlantısını okuyun, kopyalayın ve açın. Yenilemeden sonra eski adres geçersiz olmalı. İkinci hesapta ilk şubenin adres, görüş, kod ve TV yönetim verileri görünmemeli.

## Yapılmayanlar

- PostgreSQL, port ve çalışan test sitesi gerektiği için göçü uygulamadım, e2e ve tarayıcı denemesini çalıştırmadım. Bu nedenle uçtan uca sonuç henüz doğrulanmadı.
- **Dış bağımlılık** olan E·P-13/01–09,16, E·S-03/16,39–42,50–54 ve X-13/12–16 için platform, santral ve dış kurye erişimi gerekir. Gerçek cihaz, banka, entegratör, SMS ve push bağlantısı kurulmadı. Mevcut sahte sağlayıcılara dokunulmadı.
- **Kapsam dışı** olan ayrı müşteri uygulaması, mobil yönetici ekranları F·M-01/37 ve F·M-02/28–29, bakiye yükleme ve mobil bahşiş X-08/11–12, PIN ve terminal gezinmesi A·S-01/16 ve A·S-02/13, raporlar X-R01/17–20,30 ve donanım C·P3-18/07,12 ilgili paketlere ait. Ödeme, iade, çevrimdışı kuyruk ve mutfak motorunda değişiklik yapılmadı.
- E·P-19/01 ve X-23/01–03 raporda BİLİNMİYOR. Bunlara yeni ekran veya ödeme davranışı atfedilmedi. Kardo’nun birebir renk kodları doğrulanamadı. Tema örneklerinde ürünün kendi renkleri kullanıldı.

## Değişen dosyalar

- `apps/api/prisma/migrations/20270301002200_pos_misafir/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/db/tenant-filter.ts`
- `apps/api/src/pos/delivery/customers.ts`
- `apps/api/src/pos/delivery/delivery.controller.ts`
- `apps/api/src/pos/delivery/delivery.dto.ts`
- `apps/api/src/pos/delivery/reports.ts`
- `apps/api/src/pos/delivery/settings.ts`
- `apps/api/src/pos/kitchen/board.ts`
- `apps/api/src/pos/kitchen/boards.service.ts`
- `apps/api/src/pos/kitchen/kitchen.controller.ts`
- `apps/api/src/pos/kitchen/kitchen.dto.ts`
- `apps/api/src/pos/qr/cart.spec.ts`
- `apps/api/src/pos/qr/cart.ts`
- `apps/api/src/pos/qr/qr.controller.ts`
- `apps/api/src/pos/qr/qr.service.ts`
- `apps/api/test/pos-misafir.e2e-spec.ts`
- `apps/web/src/design/tokens.ts`
- `apps/web/src/lib/posFloor.ts`
- `apps/web/src/pages/panel/pos/pos6.test.tsx`
- `apps/web/src/pages/panel/pos/receipts/PosBoardsPage.tsx`
- `apps/web/src/pages/panel/pos/receipts/PosDisplaysPage.tsx`
- `apps/web/src/pages/pos/PosScreenPage.tsx`
- `apps/web/src/pages/pos/delivery/AddressBook.tsx`
- `apps/web/src/pages/pos/delivery/DeliveryPanel.tsx`
- `apps/web/src/pages/pos/delivery/DeliveryScreen.tsx`
- `apps/web/src/pages/pos/delivery/Guest.test.tsx`
- `apps/web/src/pages/pos/delivery/GuestActions.tsx`
- `apps/web/src/pages/pos/delivery/MobileMenu.tsx`
- `apps/web/src/pages/pos/delivery/SalesKiosk.tsx`
- `apps/web/src/pages/pos/delivery/Settings.tsx`
- `apps/web/src/pages/pos/delivery/delivery.css`
- `apps/web/src/pages/pos/delivery/shared.tsx`
- `apps/web/src/pages/pos/delivery/types.ts`
- `apps/web/src/pages/pos/posApi.ts`
- `docs/pos-devir.md`
- `docs/pos-eksik-e12.md`
